import { kvs } from '@forge/kvs';

const LEGACY_KEY_PREFIX = 'pr-';
const PR_KEY_PREFIX = 'pr#';
const PR_ISSUE_LINK_PREFIX = 'prlink#';
const BITBUCKET_SLUG_PATTERN = /^[a-z0-9._-]+$/i;
const BITBUCKET_UUID_PATTERN = /^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i;
const BARE_UUID_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const normalizeIdentity = value => String(value || '').trim().toLowerCase();

function normalizeRepositoryUuid(value) {
  const normalized = normalizeIdentity(value);
  if (BITBUCKET_UUID_PATTERN.test(normalized)) return normalized;

  const match = BARE_UUID_PATTERN.exec(normalized);
  return match ? `{${match[1]}}` : null;
}

export function getBitbucketPullRequestCoordinates(pullRequest) {
  const url = String(pullRequest?.url || '');
  if (!URL.canParse(url)) return null;

  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname.toLowerCase() !== 'bitbucket.org') {
    return null;
  }

  const match = /^\/([^/]+)\/([^/]+)\/pull-requests\/(\d+)(?:\/|$)/i
    .exec(parsedUrl.pathname);
  if (!match) {
    throw new Error(
      'Incomplete Bitbucket pull request URL: workspace, repository, and numeric PR ID are required.'
    );
  }

  let workspace;
  let repoSlug;
  try {
    workspace = decodeURIComponent(match[1]);
    repoSlug = decodeURIComponent(match[2]);
  } catch (error) {
    if (error instanceof URIError) {
      throw new Error('Bitbucket pull request URL contains invalid path encoding.');
    }
    throw error;
  }

  const urlPullRequestId = match[3];
  const pullRequestId = String(pullRequest?.pullRequestId || urlPullRequestId);
  if (pullRequestId !== urlPullRequestId) {
    throw new Error('Bitbucket pull request ID does not match the URL.');
  }

  return {
    workspace: normalizeIdentity(workspace),
    repoSlug: normalizeIdentity(repoSlug),
    pullRequestId
  };
}

function normalizeCoordinates(record) {
  const workspace = normalizeIdentity(record?.workspace);
  const repoSlug = normalizeIdentity(record?.repoSlug);
  const pullRequestId = String(record?.pullRequestId || '').trim();

  if (
    !(BITBUCKET_SLUG_PATTERN.test(workspace) || BITBUCKET_UUID_PATTERN.test(workspace)) ||
    !(BITBUCKET_SLUG_PATTERN.test(repoSlug) || BITBUCKET_UUID_PATTERN.test(repoSlug)) ||
    !/^\d+$/.test(pullRequestId)
  ) {
    throw new Error(
      'Invalid Bitbucket repository or pull request identity. Check workspace, repository, and numeric PR ID.'
    );
  }

  return { workspace, repoSlug, pullRequestId };
}

function getStorageIdentityPart(value) {
  const repositoryUuid = normalizeRepositoryUuid(value);
  if (repositoryUuid) return `uuid:${repositoryUuid.slice(1, -1)}`;
  return encodeURIComponent(value);
}

export function getPullRequestStorageKey(record) {
  const { workspace, repoSlug, pullRequestId } = normalizeCoordinates(record);
  return `${PR_KEY_PREFIX}${getStorageIdentityPart(workspace)}#${getStorageIdentityPart(repoSlug)}#${pullRequestId}`;
}

function matchesCoordinates(record, coordinates) {
  return Boolean(
    record &&
    String(record.pullRequestId || '') === coordinates.pullRequestId &&
    normalizeIdentity(record.workspace) === coordinates.workspace &&
    normalizeIdentity(record.repoSlug) === coordinates.repoSlug &&
    Array.isArray(record.changedFiles)
  );
}

function matchesLegacyRepositoryUuid(record, coordinates) {
  const repositoryUuid = normalizeRepositoryUuid(coordinates.repoSlug);
  return Boolean(
    repositoryUuid &&
    record &&
    String(record.pullRequestId || '') === coordinates.pullRequestId &&
    normalizeRepositoryUuid(record.repositoryUuid) === repositoryUuid &&
    Array.isArray(record.changedFiles)
  );
}

function matchesLegacyRecord(record, coordinates) {
  return (
    matchesCoordinates(record, coordinates) ||
    matchesLegacyRepositoryUuid(record, coordinates)
  );
}

function mergeIssueKeys(...values) {
  return [...new Set(values.flatMap(value => (
    Array.isArray(value) ? value : []
  )).filter(value => typeof value === 'string' && value.length > 0))];
}

export async function savePullRequestIssueLink(record, issueKey) {
  const coordinates = normalizeCoordinates(record);
  if (typeof issueKey !== 'string' || issueKey.length === 0) {
    throw new Error('Invalid Jira issue key for pull request link.');
  }

  const key = `${PR_ISSUE_LINK_PREFIX}${getStorageIdentityPart(coordinates.workspace)}#${getStorageIdentityPart(coordinates.repoSlug)}#${coordinates.pullRequestId}#${encodeURIComponent(issueKey)}`;
  try {
    await kvs.set(key, { issueKey }, { keyPolicy: 'FAIL_IF_EXISTS' });
  } catch (error) {
    if (!await kvs.get(key)) throw error;
  }
}

export async function savePullRequestData(record) {
  if (!Array.isArray(record?.changedFiles)) {
    throw new Error('Bitbucket diffstat must include a changedFiles array.');
  }

  const coordinates = normalizeCoordinates(record);
  const key = getPullRequestStorageKey(coordinates);
  const existing = await kvs.get(key);
  let previous = existing;

  if (!previous) {
    const legacy = await kvs.get(`${LEGACY_KEY_PREFIX}${coordinates.pullRequestId}`);
    if (matchesLegacyRecord(legacy, coordinates)) previous = legacy;
  }

  const timestamp = new Date().toISOString();
  const incoming = Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined && value !== null)
  );
  const saved = {
    ...(previous || {}),
    ...incoming,
    ...coordinates,
    issueKeys: mergeIssueKeys(previous?.issueKeys, record.issueKeys),
    diffstatStatus: 'complete',
    firstSeenAt: previous?.firstSeenAt || timestamp,
    updatedAt: timestamp
  };

  await kvs.set(key, saved);
  for (const issueKey of mergeIssueKeys(record.issueKeys)) {
    await savePullRequestIssueLink(coordinates, issueKey);
  }
  return saved;
}

export async function getPullRequestData(record) {
  const coordinates = normalizeCoordinates(record);
  const key = getPullRequestStorageKey(coordinates);
  const current = await kvs.get(key);

  if (matchesCoordinates(current, coordinates)) return current;

  const legacy = await kvs.get(`${LEGACY_KEY_PREFIX}${coordinates.pullRequestId}`);
  if (!matchesLegacyRecord(legacy, coordinates)) return null;

  return savePullRequestData({ ...legacy, ...coordinates });
}

export function formatDiffstat(changedFiles) {
  if (!Array.isArray(changedFiles)) return null;

  const files = changedFiles.map(file => ({
    path: file?.new?.path || file?.old?.path || null,
    status: file?.status || null,
    linesAdded: Number.isFinite(file?.lines_added) ? file.lines_added : 0,
    linesRemoved: Number.isFinite(file?.lines_removed) ? file.lines_removed : 0
  }));

  return {
    changedFiles: files,
    linesAdded: files.reduce((total, file) => total + file.linesAdded, 0),
    linesRemoved: files.reduce((total, file) => total + file.linesRemoved, 0)
  };
}
