import { timingSafeEqual } from 'node:crypto';
import Resolver from '@forge/resolver';
import {
  formatDiffstat,
  getBitbucketPullRequestCoordinates,
  getPullRequestData,
  savePullRequestData
} from './contribution-storage';
import {
  fetchIssueArtifactsPage,
  fetchProjectIssuePage
} from './teamwork-graph';
import {
  applyBackfillResults,
  registerBackfillResolvers
} from './backfill';

const resolver = new Resolver();
const ISSUE_PAGE_SIZE = 5;
const MAX_CALLBACK_RECORDS = 5;

async function getAllPullRequestArtifacts(issue) {
  const pullRequests = [];
  let partial = false;
  let after = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const page = await fetchIssueArtifactsPage(issue.id, after);
    partial ||= Boolean(page.incomplete || page.edges?.some(edge => !edge?.node));
    pullRequests.push(
      ...(page.edges || [])
        .filter(edge => edge?.node?.__typename === 'ExternalPullRequest')
        .map(edge => edge.node)
    );

    hasNextPage = Boolean(page.pageInfo?.hasNextPage);
    after = page.pageInfo?.endCursor || null;

    if (hasNextPage && !after) {
      throw new Error(`Missing artifact cursor while reading ${issue.key}.`);
    }
  }

  return { pullRequests, partial };
}

function getAuthorizationHeader(request) {
  const value = request.headers?.authorization;
  return Array.isArray(value) ? value[0] : value;
}

function isAuthorized(request) {
  const secret = process.env.BITBUCKET_WEBHOOK_SECRET;
  const authorization = getAuthorizationHeader(request);

  if (!secret || typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
    return false;
  }

  const provided = Buffer.from(authorization.slice('Bearer '.length));
  const expected = Buffer.from(secret);

  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function parseCallbackPayload(request) {
  try {
    return JSON.parse(request.body || '{}');
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }
    throw error;
  }
}

resolver.define('getContributionExplorerStatus', async ({ context, payload = {} }) => {
  const page = await fetchProjectIssuePage(context, payload.cursor || null, ISSUE_PAGE_SIZE);
  const issueEdges = page.edges || [];
  const urlDiagnostics = {
    pullRequestCount: 0,
    canonicalUrlCount: 0,
    graphUrlFallbackCount: 0,
    authorsVisible: 0,
    reviewDecisionsVisible: 0
  };
  // Keep a failed issue visible as an incomplete scan without losing its siblings.
  let incomplete = issueEdges.filter(edge => !edge?.node).length;
  const visible = issueEdges.filter(edge => edge?.node);
  const records = await Promise.all(visible.map(async ({ node: issue }) => {
    let pullRequests;
    let partial = false;
    try {
      const result = await getAllPullRequestArtifacts(issue);
      pullRequests = result.pullRequests;
      partial = result.partial || !pullRequests.length;
      if (partial) incomplete++;
    } catch {
      incomplete++;
      return { issue: { key: issue.key, summary: issue.summary }, pullRequests: [], partial: true };
    }
    const enrichedPullRequests = await Promise.all(pullRequests.map(async pullRequest => {
      let coordinates;
      try {
        coordinates = getBitbucketPullRequestCoordinates(pullRequest);
      } catch {
        // Noncanonical links cannot safely be used as storage identities.
        coordinates = null;
      }
      const stored = coordinates ? await getPullRequestData(coordinates) : null;
      const diffstat = stored ? formatDiffstat(stored.changedFiles) : null;
      urlDiagnostics.pullRequestCount += 1;
      if (stored?.canonicalUrl) {
        urlDiagnostics.canonicalUrlCount += 1;
      } else {
        urlDiagnostics.graphUrlFallbackCount += 1;
      }
      if (stored?.authorDisplayName || pullRequest.author?.name) urlDiagnostics.authorsVisible++;
      urlDiagnostics.reviewDecisionsVisible += (pullRequest.reviewers || []).filter(
        review => review?.user?.name && ['APPROVED', 'NEEDSWORK'].includes(review.approvalStatus)
      ).length;

      return {
        id: pullRequest.id,
        pullRequestId: coordinates?.pullRequestId || pullRequest.pullRequestId || null,
        displayId: pullRequest.displayId,
        title: pullRequest.title,
        status: pullRequest.status,
        url: stored?.canonicalUrl || pullRequest.url,
        repositoryId: pullRequest.repositoryId || null,
        workspace: coordinates?.workspace || null,
        repoSlug: coordinates?.repoSlug || null,
        author: pullRequest.author || null,
        authorDisplayName: stored?.authorDisplayName || null,
        authorProfileUrl: stored?.authorProfileUrl || null,
        reviewers: (pullRequest.reviewers || []).filter(Boolean).map(reviewer => ({
          approvalStatus: reviewer.approvalStatus,
          user: reviewer.user || null
        })),
        changedFiles: diffstat?.changedFiles || null,
        linesAdded: diffstat?.linesAdded ?? null,
        linesRemoved: diffstat?.linesRemoved ?? null,
        diffstatAvailable: Boolean(diffstat)
      };
    }));

    return {
      issue: { key: issue.key, summary: issue.summary },
      partial,
      pullRequests: enrichedPullRequests
    };
  }));

  console.info('Contribution Explorer visibility counts', { ...urlDiagnostics, incomplete });
  return {
    contributions: records.filter(Boolean),
    incomplete,
    nextCursor: page.pageInfo?.hasNextPage ? page.pageInfo.endCursor : null
  };
});

export const receiveBitbucketData = async (request) => {
  if (!isAuthorized(request)) {
    return {
      statusCode: 401,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ error: 'Unauthorized' })
    };
  }

  const payload = parseCallbackPayload(request);
  if (!payload) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ error: 'Invalid JSON payload' })
    };
  }

  if (payload.jobId) {
    if (
      !Array.isArray(payload.records) ||
      payload.records.length === 0 ||
      payload.records.length > MAX_CALLBACK_RECORDS
    ) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': ['application/json'] },
        body: JSON.stringify({ error: 'Invalid backfill record count' })
      };
    }

    try {
      const { storedCount } = await applyBackfillResults(payload);
      return {
        statusCode: 200,
        headers: { 'Content-Type': ['application/json'] },
        body: JSON.stringify({ success: true, storedCount })
      };
    } catch (error) {
      console.error('Backfill result storage failed:', error);
      return {
        statusCode: 500,
        headers: { 'Content-Type': ['application/json'] },
        body: JSON.stringify({ error: 'Backfill storage failed' })
      };
    }
  }

  const records = Array.isArray(payload.records) ? payload.records : [payload];
  if (records.length === 0 || records.length > MAX_CALLBACK_RECORDS) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ error: 'Invalid record count' })
    };
  }

  try {
    let storedCount = 0;
    for (const record of records) {
      if (record.success === false) continue;

      const pullRequestData = Object.fromEntries(
        Object.entries(record).filter(([key]) => key !== 'success' && key !== 'error')
      );
      await savePullRequestData(pullRequestData);
      storedCount += 1;
    }

    return {
      statusCode: 200,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ success: true, storedCount })
    };
  } catch (error) {
    console.error('Bitbucket data storage failed:', error);
    return {
      statusCode: 500,
      headers: { 'Content-Type': ['application/json'] },
      body: JSON.stringify({ error: 'Storage failed' })
    };
  }
};

registerBackfillResolvers(resolver);

export const handler = resolver.getDefinitions();
