import assert from 'node:assert/strict';
import { test } from 'node:test';
import connector from '../bitbucket-connector/contribution-bitbucket-connector/src/index.js';

const {
  getCanonicalBitbucketProfileUrl,
  getCanonicalPullRequestUrl
} = connector;

test('accepts a canonical Bitbucket pull-request HTML URL for the requested ID', () => {
  const pullRequest = {
    links: {
      html: {
        href: 'https://bitbucket.org/acme/service/pull-requests/42'
      }
    }
  };

  assert.equal(
    getCanonicalPullRequestUrl(pullRequest, { pullRequestId: '42' }),
    'https://bitbucket.org/acme/service/pull-requests/42'
  );
});

test('rejects UUID-based, non-Bitbucket, and mismatched pull-request URLs', () => {
  const record = { pullRequestId: '42' };
  const invalidUrls = [
    'https://bitbucket.org/%7B624e9a7e-aabc-4e02-ad65-67572729a871%7D/%7B4dd210ed-bfeb-4419-ad34-abfaadf9ad21%7D/pull-requests/42',
    'https://example.com/acme/service/pull-requests/42',
    'https://bitbucket.org/acme/service/pull-requests/43'
  ];

  for (const href of invalidUrls) {
    assert.throws(
      () => getCanonicalPullRequestUrl({ links: { html: { href } } }, record),
      /non-canonical pull-request URL/
    );
  }
});

test('accepts Bitbucket profile URLs supplied by the API, including UUID paths', () => {
  assert.equal(
    getCanonicalBitbucketProfileUrl({
      links: { html: { href: 'https://bitbucket.org/sejal/' } }
    }),
    'https://bitbucket.org/sejal/'
  );
  assert.equal(
    getCanonicalBitbucketProfileUrl({
      links: {
        html: {
          href: 'https://bitbucket.org/%7B624e9a7e-aabc-4e02-ad65-67572729a871%7D/'
        }
      }
    }),
    'https://bitbucket.org/%7B624e9a7e-aabc-4e02-ad65-67572729a871%7D/'
  );
  assert.equal(
    getCanonicalBitbucketProfileUrl({
      links: {
        html: {
          href: 'https://bitbucket.org/624e9a7e-aabc-4e02-ad65-67572729a871/'
        }
      }
    }),
    'https://bitbucket.org/624e9a7e-aabc-4e02-ad65-67572729a871/'
  );
  assert.equal(
    getCanonicalBitbucketProfileUrl({
      links: { html: { href: 'https://example.com/sejal' } }
    }),
    null
  );
  assert.equal(
    getCanonicalBitbucketProfileUrl({
      links: { html: { href: 'https://bitbucket.org/account/settings' } }
    }),
    null
  );
});
