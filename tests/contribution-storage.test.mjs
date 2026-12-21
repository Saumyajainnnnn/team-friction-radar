import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kvs } from '@forge/kvs';
import {
  formatDiffstat,
  getBitbucketPullRequestCoordinates,
  getPullRequestData,
  getPullRequestStorageKey,
  savePullRequestData,
  savePullRequestIssueLink
} from '../src/contribution-storage.js';

test('extracts Bitbucket coordinates and rejects mismatched pull request IDs', () => {
  const pullRequest = {
    url: 'https://bitbucket.org/Acme/Service/pull-requests/42'
  };

  assert.deepEqual(getBitbucketPullRequestCoordinates(pullRequest), {
    workspace: 'acme',
    repoSlug: 'service',
    pullRequestId: '42'
  });
  assert.throws(
    () => getBitbucketPullRequestCoordinates({ ...pullRequest, pullRequestId: '43' }),
    /does not match the URL/
  );
  assert.equal(
    getBitbucketPullRequestCoordinates({
      url: 'https://example.com/acme/service/pull-requests/42'
    }),
    null
  );
});

test('parses Teamwork Graph pull requests with URL-encoded workspace and repository UUIDs', () => {
  const workspaceUuid = '{624e9a7e-aabc-4e02-ad65-67572729a871}';
  const repositoryUuid = '{4dd210ed-bfeb-4419-ad34-abfaadf9ad21}';
  const pullRequest = {
    id: 'ari:cloud:graph::pull-request/activation/example/pull-request',
    pullRequestId: '9',
    repositoryId: Buffer.from(repositoryUuid).toString('hex'),
    url: `https://bitbucket.org/${encodeURIComponent(workspaceUuid)}/${encodeURIComponent(repositoryUuid)}/pull-requests/9`
  };

  assert.deepEqual(getBitbucketPullRequestCoordinates(pullRequest), {
    workspace: workspaceUuid,
    repoSlug: repositoryUuid,
    pullRequestId: '9'
  });
  assert.match(
    getPullRequestStorageKey({
      workspace: workspaceUuid,
      repoSlug: repositoryUuid,
      pullRequestId: '9'
    }),
    /^pr#uuid:[a-f0-9-]+#uuid:[a-f0-9-]+#9$/
  );
});

test('rejects a Bitbucket pull request URL that omits its repository segment', () => {
  assert.throws(
    () => getBitbucketPullRequestCoordinates({
      url: 'https://bitbucket.org/workspace/pull-requests/9'
    }),
    /Incomplete Bitbucket pull request URL/
  );
});

test('uses repository coordinates to keep pull request keys unique', () => {
  assert.notEqual(
    getPullRequestStorageKey({
      workspace: 'acme',
      repoSlug: 'service',
      pullRequestId: '42'
    }),
    getPullRequestStorageKey({
      workspace: 'acme',
      repoSlug: 'web',
      pullRequestId: '42'
    })
  );
});

test('migrates matching legacy records without deleting the old value', async t => {
  const store = new Map([[
    'pr-42',
    {
      workspace: 'Acme',
      repoSlug: 'Service',
      pullRequestId: '42',
      changedFiles: [{ status: 'modified' }]
    }
  ]]);
  const originalGet = kvs.get;
  const originalSet = kvs.set;
  kvs.get = async key => store.get(key) || null;
  kvs.set = async (key, value) => store.set(key, value);
  t.after(() => {
    kvs.get = originalGet;
    kvs.set = originalSet;
  });

  const result = await getPullRequestData({
    workspace: 'acme',
    repoSlug: 'service',
    pullRequestId: '42'
  });
  const canonicalKey = getPullRequestStorageKey({
    workspace: 'acme',
    repoSlug: 'service',
    pullRequestId: '42'
  });

  assert.deepEqual(result.changedFiles, [{ status: 'modified' }]);
  assert.equal(store.has(canonicalKey), true);
  assert.equal(store.has('pr-42'), true);
});

test('preserves and migrates a legacy PR 9 record by repository UUID', async t => {
  const workspaceUuid = '{624e9a7e-aabc-4e02-ad65-67572729a871}';
  const repositoryUuid = '{4dd210ed-bfeb-4419-ad34-abfaadf9ad21}';
  const legacyRecord = {
    workspace: 'legacy-workspace-slug',
    repoSlug: 'legacy-repository-slug',
    repositoryUuid,
    pullRequestId: '9',
    changedFiles: [{ path: 'src/legacy.js', status: 'modified' }]
  };
  const store = new Map([['pr-9', legacyRecord]]);
  const originalGet = kvs.get;
  const originalSet = kvs.set;
  kvs.get = async key => store.get(key) || null;
  kvs.set = async (key, value) => store.set(key, value);
  t.after(() => {
    kvs.get = originalGet;
    kvs.set = originalSet;
  });

  const result = await getPullRequestData({
    workspace: workspaceUuid,
    repoSlug: repositoryUuid,
    repositoryUuid,
    pullRequestId: '9'
  });
  const graphKey = getPullRequestStorageKey({
    workspace: workspaceUuid,
    repoSlug: repositoryUuid,
    pullRequestId: '9'
  });

  assert.deepEqual(result.changedFiles, legacyRecord.changedFiles);
  assert.equal(result.workspace, workspaceUuid);
  assert.equal(result.repoSlug, repositoryUuid);
  assert.equal(store.has(graphKey), true);
  assert.equal(store.get('pr-9'), legacyRecord);
});

test('returns no diffstat when a valid Teamwork Graph PR has no KVS record', async t => {
  const originalGet = kvs.get;
  kvs.get = async () => null;
  t.after(() => {
    kvs.get = originalGet;
  });

  assert.equal(await getPullRequestData({
    workspace: '{624e9a7e-aabc-4e02-ad65-67572729a871}',
    repoSlug: '{4dd210ed-bfeb-4419-ad34-abfaadf9ad21}',
    pullRequestId: '9'
  }), null);
});

test('stores canonical PR and author profile URLs alongside its diffstat', async t => {
  const store = new Map();
  const originalGet = kvs.get;
  const originalSet = kvs.set;
  kvs.get = async key => store.get(key) || null;
  kvs.set = async (key, value) => store.set(key, value);
  t.after(() => {
    kvs.get = originalGet;
    kvs.set = originalSet;
  });

  const canonicalUrl = 'https://bitbucket.org/acme/service/pull-requests/42';
  const authorProfileUrl = 'https://bitbucket.org/sejal/';
  const saved = await savePullRequestData({
    workspace: 'acme',
    repoSlug: 'service',
    pullRequestId: '42',
    canonicalUrl,
    authorProfileUrl,
    authorProfileLookupComplete: true,
    changedFiles: []
  });

  assert.equal(saved.canonicalUrl, canonicalUrl);
  assert.equal(saved.authorProfileUrl, authorProfileUrl);
  assert.equal(saved.authorProfileLookupComplete, true);
  assert.equal(saved.diffstatStatus, 'complete');
});

test('does not migrate a legacy record belonging to another repository', async t => {
  const store = new Map([[
    'pr-42',
    {
      workspace: 'acme',
      repoSlug: 'service',
      pullRequestId: '42',
      changedFiles: []
    }
  ]]);
  const originalGet = kvs.get;
  const originalSet = kvs.set;
  kvs.get = async key => store.get(key) || null;
  kvs.set = async (key, value) => store.set(key, value);
  t.after(() => {
    kvs.get = originalGet;
    kvs.set = originalSet;
  });

  const result = await getPullRequestData({
    workspace: 'acme',
    repoSlug: 'web',
    pullRequestId: '42'
  });

  assert.equal(result, null);
  assert.equal(store.size, 1);
});

test('keeps Jira issue links idempotent', async t => {
  const store = new Map();
  const originalGet = kvs.get;
  const originalSet = kvs.set;
  kvs.get = async key => store.get(key) || null;
  kvs.set = async (key, value, options = {}) => {
    if (options.keyPolicy === 'FAIL_IF_EXISTS' && store.has(key)) {
      throw new Error('Key already exists.');
    }
    store.set(key, value);
  };
  t.after(() => {
    kvs.get = originalGet;
    kvs.set = originalSet;
  });

  const pullRequest = {
    workspace: 'acme',
    repoSlug: 'service',
    pullRequestId: '42'
  };
  await savePullRequestIssueLink(pullRequest, 'APP-1');
  await savePullRequestIssueLink(pullRequest, 'APP-1');
  await savePullRequestIssueLink(pullRequest, 'APP-2');

  assert.equal(store.size, 2);
});

test('creates KVS-safe issue-link keys for UUID-based repository identities', async t => {
  const store = new Map();
  const originalGet = kvs.get;
  const originalSet = kvs.set;
  kvs.get = async key => store.get(key) || null;
  kvs.set = async (key, value, options = {}) => {
    assert.match(key, /^[a-zA-Z0-9:._\s-#]+$/);
    if (options.keyPolicy === 'FAIL_IF_EXISTS' && store.has(key)) {
      throw new Error('Key already exists.');
    }
    store.set(key, value);
  };
  t.after(() => {
    kvs.get = originalGet;
    kvs.set = originalSet;
  });

  await savePullRequestIssueLink({
    workspace: '{624e9a7e-aabc-4e02-ad65-67572729a871}',
    repoSlug: '{4dd210ed-bfeb-4419-ad34-abfaadf9ad21}',
    pullRequestId: '9'
  }, 'APP-9');

  assert.equal(store.size, 1);
});

test('formats file-level changes and totals added and removed lines', () => {
  assert.deepEqual(formatDiffstat([
    {
      new: { path: 'src/app.js' },
      status: 'added',
      lines_added: 8,
      lines_removed: 0
    },
    {
      old: { path: 'src/old.js' },
      status: 'removed',
      lines_added: 0,
      lines_removed: 3
    }
  ]), {
    changedFiles: [
      {
        path: 'src/app.js',
        status: 'added',
        linesAdded: 8,
        linesRemoved: 0
      },
      {
        path: 'src/old.js',
        status: 'removed',
        linesAdded: 0,
        linesRemoved: 3
      }
    ],
    linesAdded: 8,
    linesRemoved: 3
  });
});
