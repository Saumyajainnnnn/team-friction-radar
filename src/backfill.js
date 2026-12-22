import { randomUUID } from 'node:crypto';
import { kvs, WhereConditions } from '@forge/kvs';
import {
  fetchIssueArtifactsPage,
  fetchProjectIssuePage
} from './teamwork-graph';
import { hasReusablePullRequestEnrichment } from './backfill-utils';
import {
  getBitbucketPullRequestCoordinates,
  getPullRequestData,
  getPullRequestStorageKey,
  savePullRequestData,
  savePullRequestIssueLink
} from './contribution-storage';

const JOB_PREFIX = 'backfill#job#';
const ACTIVE_PREFIX = 'backfill#active#';
const LAST_PREFIX = 'backfill#last#';
const LOCK_PREFIX = 'backfill#lock#';
const JOB_TTL = { unit: 'DAYS', value: 30 };
const LOCK_TTL = { unit: 'MINUTES', value: 3 };
const DISCOVERY_PAGE_SIZE = 10;
// Keep each Bitbucket request within the Forge invocation time limit.
const PROCESSING_BATCH_SIZE = 1;

function assertJobId(jobId) {
  if (typeof jobId !== 'string' || !/^[0-9a-f-]{36}$/i.test(jobId)) {
    throw new Error('Invalid backfill job identifier.');
  }
}

function getJobKey(jobId) {
  assertJobId(jobId);
  return `${JOB_PREFIX}${jobId}`;
}

function getJobPullRequestPrefix(jobId) {
  assertJobId(jobId);
  return `${JOB_PREFIX}${jobId}#pr#`;
}

function getJobPullRequestKey(jobId, coordinates) {
  return `${getJobPullRequestPrefix(jobId)}${getPullRequestStorageKey(coordinates).slice(3)}`;
}

function getProjectKey(prefix, projectId) {
  return `${prefix}${encodeURIComponent(String(projectId))}`;
}

function validateCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return null;
  if (typeof cursor !== 'string' || cursor.length > 8192) {
    throw new Error('Invalid pagination cursor.');
  }
  return cursor;
}

function normalizeError(error) {
  return String(error?.message || 'Unknown error').slice(0, 300);
}

async function saveJob(job) {
  job.updatedAt = new Date().toISOString();
  await kvs.set(getJobKey(job.jobId), job, { ttl: JOB_TTL });
  return job;
}

async function loadJob(jobId) {
  return kvs.get(getJobKey(jobId));
}

async function requireProjectJob(jobId, context) {
  const job = await loadJob(jobId);
  const projectId = String(context.extension.project.id);

  if (
    !job ||
    job.projectId !== projectId ||
    job.cloudId !== context.cloudId
  ) {
    throw new Error('Backfill job was not found for this Jira project.');
  }

  return job;
}

async function acquireJobLock(jobId) {
  const key = `${LOCK_PREFIX}${jobId}`;
  const token = randomUUID();
  try {
    await kvs.set(key, token, {
      keyPolicy: 'FAIL_IF_EXISTS',
      ttl: LOCK_TTL
    });
    return token;
  } catch (error) {
    if (await kvs.get(key)) return null;
    throw error;
  }
}

async function withJobLock(jobId, callback) {
  const token = await acquireJobLock(jobId);
  if (!token) {
    return { busy: true, job: await loadJob(jobId) };
  }

  try {
    return await callback();
  } finally {
    const key = `${LOCK_PREFIX}${jobId}`;
    if (await kvs.get(key) === token) await kvs.delete(key);
  }
}

async function addDiscoveredPullRequest(job, issue, pullRequest) {
  const coordinates = getBitbucketPullRequestCoordinates(pullRequest);
  if (!coordinates) return;

  const key = getJobPullRequestKey(job.jobId, coordinates);
  const existing = await kvs.get(key);
  const next = {
    ...(existing || {}),
    ...coordinates,
    graphId: pullRequest.id,
    graphRepositoryId: pullRequest.repositoryId || null,
    title: pullRequest.title || existing?.title || null,
    url: pullRequest.url || existing?.url || null,
    status: existing?.status || 'pending'
  };
  await savePullRequestIssueLink(coordinates, issue.key);

  if (existing) {
    await kvs.set(key, next, { ttl: JOB_TTL });
  } else {
    let created = false;
    try {
      await kvs.set(key, next, {
        keyPolicy: 'FAIL_IF_EXISTS',
        ttl: JOB_TTL
      });
      created = true;
    } catch (error) {
      const concurrent = await kvs.get(key);
      if (!concurrent) throw error;
      next.status = concurrent.status || 'pending';
      await kvs.set(key, { ...concurrent, ...next }, { ttl: JOB_TTL });
    }

    if (created) {
      job.discoveredCount += 1;
      await saveJob(job);
    }
  }

  const storedPullRequest = await getPullRequestData(coordinates);
  if (storedPullRequest?.diffstatStatus === 'complete') {
    if (next.status !== 'complete') {
      await updatePullRequestStatus(job, coordinates, 'complete');
      await saveJob(job);
    }
  }
}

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

async function discoverPage(job, context, cursor) {
  const page = await fetchProjectIssuePage(context, cursor, DISCOVERY_PAGE_SIZE);
  const issues = (page.edges || []).map(edge => edge?.node).filter(Boolean);

  for (let index = 0; index < issues.length; index += 3) {
    const group = issues.slice(index, index + 3);
    const artifactsByIssue = await Promise.all(
      group.map(async issue => ({
        issue,
        ...await getAllPullRequestArtifacts(issue)
      }))
    );

    for (const { issue, pullRequests, partial } of artifactsByIssue) {
      if (partial) job.incompleteDiscovery = true;
      for (const pullRequest of pullRequests) {
        await addDiscoveredPullRequest(job, issue, pullRequest);
      }
    }
  }

  const nextCursor = page.pageInfo?.hasNextPage
    ? page.pageInfo.endCursor
    : null;

  if (page.pageInfo?.hasNextPage && !nextCursor) {
    throw new Error('Teamwork Graph reported another page without a cursor.');
  }

  job.discoveryComplete = !nextCursor;
  if (job.discoveryComplete) job.status = 'processing';
  await saveJob(job);

  return {
    job,
    nextCursor,
    done: job.discoveryComplete
  };
}

async function updatePullRequestStatus(job, record, status, errorMessage = null) {
  const key = getJobPullRequestKey(job.jobId, record);
  const current = await kvs.get(key);
  if (!current) throw new Error('Discovered pull request record is missing.');

  if (current.status !== status) {
    if (current.status === 'complete') job.processedCount -= 1;
    if (current.status === 'failed') job.failedCount -= 1;
    if (status === 'complete') job.processedCount += 1;
    if (status === 'failed') job.failedCount += 1;
  }

  const updated = {
    ...current,
    status,
    lastError: status === 'failed' ? normalizeError({ message: errorMessage }) : null,
    lastAttemptAt: new Date().toISOString()
  };
  await kvs.set(key, updated, { ttl: JOB_TTL });
  return updated;
}

async function requestBitbucketBackfill(job, records) {
  const url = process.env.BITBUCKET_BACKFILL_WEBTRIGGER_URL;
  const secret = process.env.BITBUCKET_WEBHOOK_SECRET;

  if (!url || !secret) {
    console.error('Bitbucket backfill webtrigger is not configured.', {
      hasUrl: Boolean(url),
      hasSecret: Boolean(secret),
      jobId: job.jobId
    });
    throw new Error(
      'Configure BITBUCKET_BACKFILL_WEBTRIGGER_URL and BITBUCKET_WEBHOOK_SECRET.'
    );
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch (error) {
    throw new Error('BITBUCKET_BACKFILL_WEBTRIGGER_URL is not a valid URL.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('The Bitbucket backfill web trigger URL must use HTTPS.');
  }

  console.info('Calling Bitbucket backfill webtrigger.', {
    host: parsedUrl.hostname,
    jobId: job.jobId,
    batchSize: records.length
  });
  let response;
  try {
    response = await fetch(parsedUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${secret}`
      },
      body: JSON.stringify({
        jobId: job.jobId,
        records: records.map(record => ({
          pullRequestId: record.pullRequestId,
          workspace: record.workspace,
          repoSlug: record.repoSlug,
          graphRepositoryId: record.graphRepositoryId,
          title: record.title,
          url: record.url
        }))
      })
    });
  } catch (error) {
    console.error('Bitbucket backfill webtrigger request failed.', {
      host: parsedUrl.hostname,
      jobId: job.jobId,
      error: error.message
    });
    throw error;
  }

  const responseText = await response.text();
  if (!response.ok) {
    console.error('Bitbucket backfill webtrigger returned an error.', {
      host: parsedUrl.hostname,
      jobId: job.jobId,
      status: response.status
    });
    throw new Error(`Bitbucket backfill returned ${response.status}.`);
  }

  let result;
  try {
    result = JSON.parse(responseText);
  } catch (error) {
    throw new Error('Bitbucket backfill returned invalid JSON.');
  }
  if (!Array.isArray(result.results)) {
    throw new Error('Bitbucket backfill response did not contain results.');
  }

  console.info('Received Bitbucket backfill results.', {
    jobId: job.jobId,
    requested: records.length,
    returned: result.results.length,
    canonicalUrls: result.results.filter(item => (
      typeof item.canonicalUrl === 'string'
    )).length,
    authorProfileUrls: result.results.filter(item => (
      typeof item.authorProfileUrl === 'string'
    )).length
  });
  return result.results;
}

async function processRecords(job, records) {
  const candidates = [];

  for (const record of records) {
    const stored = await getPullRequestData(record);
    if (hasReusablePullRequestEnrichment(stored)) {
      await updatePullRequestStatus(job, record, 'complete');
    } else {
      candidates.push(record);
    }
  }

  if (candidates.length === 0) return;

  let results;
  try {
    results = await requestBitbucketBackfill(job, candidates);
  } catch (error) {
    const message = normalizeError(error);
    for (const candidate of candidates) {
      await updatePullRequestStatus(job, candidate, 'failed', message);
    }
    job.lastError = message;
    return;
  }

  const resultsByKey = new Map();
  for (const result of results) {
    const key = getPullRequestStorageKey(result);
    resultsByKey.set(key, result);
  }

  for (const candidate of candidates) {
    const result = resultsByKey.get(getPullRequestStorageKey(candidate));
    if (
      !result?.success ||
      !Array.isArray(result.changedFiles) ||
      typeof result.canonicalUrl !== 'string' ||
      result.authorProfileLookupComplete !== true
    ) {
      const errorMessage = result?.error ||
        'Bitbucket did not return diffstat and complete pull-request profile metadata.';
      console.error('Contribution backfill could not enrich a pull request.', {
        workspace: candidate.workspace,
        repoSlug: candidate.repoSlug,
        pullRequestId: candidate.pullRequestId,
        error: errorMessage
      });
      await updatePullRequestStatus(
        job,
        candidate,
        'failed',
        errorMessage
      );
      continue;
    }

    await savePullRequestData({
      pullRequestId: candidate.pullRequestId,
      workspace: candidate.workspace,
      repoSlug: candidate.repoSlug,
      graphRepositoryId: candidate.graphRepositoryId,
      title: candidate.title,
      url: candidate.url,
      canonicalUrl: result.canonicalUrl,
      authorProfileUrl: result.authorProfileUrl || null,
      authorDisplayName: result.authorDisplayName || null,
      authorProfileLookupComplete: result.authorProfileLookupComplete,
      changedFiles: result.changedFiles,
      repositoryUuid: result.repositoryUuid || null
    });
    await updatePullRequestStatus(job, candidate, 'complete');
  }
}

async function reconcileJobCounts(job) {
  let cursor = null;
  let discoveredCount = 0;
  let processedCount = 0;
  let failedCount = 0;
  let pendingCount = 0;

  do {
    const query = kvs.query()
      .where('key', WhereConditions.beginsWith(getJobPullRequestPrefix(job.jobId)))
      .limit(100);
    const page = await (cursor ? query.cursor(cursor) : query).getMany();

    for (const result of page.results) {
      discoveredCount += 1;
      if (result.value.status === 'complete') processedCount += 1;
      else if (result.value.status === 'failed') failedCount += 1;
      else pendingCount += 1;
    }

    cursor = page.nextCursor || null;
  } while (cursor);

  job.discoveredCount = discoveredCount;
  job.processedCount = processedCount;
  job.failedCount = failedCount;
  return pendingCount;
}

async function finishJobIfReady(job, nextCursor) {
  if (nextCursor) {
    job.status = 'processing';
    await saveJob(job);
    return { job, finished: false, needsAnotherPass: false };
  }

  const pendingCount = await reconcileJobCounts(job);
  if (pendingCount > 0) {
    job.status = 'processing';
    await saveJob(job);
    return { job, finished: false, needsAnotherPass: true };
  }

  job.status = job.failedCount > 0 ? 'completed_with_failures' : 'complete';
  if (job.status === 'complete') job.lastError = null;
  job.completedAt = new Date().toISOString();
  await saveJob(job);

  if (job.status === 'complete') {
    await kvs.set(getProjectKey(LAST_PREFIX, job.projectId), job.jobId, { ttl: JOB_TTL });
    await kvs.delete(getProjectKey(ACTIVE_PREFIX, job.projectId));
  }

  return { job, finished: true, needsAnotherPass: false };
}

async function startBackfill(context) {
  const project = context.extension.project;
  const projectId = String(project.id);
  const activeKey = getProjectKey(ACTIVE_PREFIX, projectId);
  const activeJobId = await kvs.get(activeKey);

  if (activeJobId) {
    const activeJob = await loadJob(activeJobId);
    if (activeJob) return activeJob;
    await kvs.delete(activeKey);
  }

  const jobId = randomUUID();
  try {
    await kvs.set(activeKey, jobId, { keyPolicy: 'FAIL_IF_EXISTS' });
  } catch (error) {
    const competingJobId = await kvs.get(activeKey);
    if (competingJobId) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const competingJob = await loadJob(competingJobId);
        if (competingJob) return competingJob;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    throw error;
  }

  const job = {
    jobId,
    cloudId: context.cloudId,
    projectId,
    projectKey: project.key || null,
    status: 'discovering',
    discoveryComplete: false,
    discoveredCount: 0,
    processedCount: 0,
    failedCount: 0,
    createdAt: new Date().toISOString()
  };

  try {
    return await saveJob(job);
  } catch (error) {
    await kvs.delete(activeKey);
    throw error;
  }
}

async function getCurrentJob(context) {
  const projectId = String(context.extension.project.id);
  const activeJobId = await kvs.get(getProjectKey(ACTIVE_PREFIX, projectId));
  const jobId = activeJobId || await kvs.get(getProjectKey(LAST_PREFIX, projectId));
  return jobId ? loadJob(jobId) : null;
}

async function discoverBackfillBatch(context, payload = {}) {
  const jobId = payload.jobId;
  assertJobId(jobId);

  return withJobLock(jobId, async () => {
    const job = await requireProjectJob(jobId, context);
    if (job.discoveryComplete) return { job, nextCursor: null, done: true };

    const cursor = validateCursor(payload.cursor);
    return discoverPage(job, context, cursor);
  });
}

async function processBackfillBatch(context, payload = {}) {
  const jobId = payload.jobId;
  assertJobId(jobId);
  const cursor = validateCursor(payload.cursor);
  const includeFailed = payload.includeFailed === true;

  return withJobLock(jobId, async () => {
    const job = await requireProjectJob(jobId, context);
    if (!job.discoveryComplete) {
      return { job, nextCursor: null, finished: false, waitingForDiscovery: true };
    }

    job.status = 'processing';
    const query = kvs.query()
      .where('key', WhereConditions.beginsWith(getJobPullRequestPrefix(jobId)))
      .limit(PROCESSING_BATCH_SIZE);
    const page = await (cursor ? query.cursor(cursor) : query).getMany();
    const records = [];
    for (const result of page.results) {
      const record = result.value;
      if (record.status === 'failed' && !includeFailed) continue;
      if (record.status === 'complete') {
        const stored = await getPullRequestData(record);
        if (hasReusablePullRequestEnrichment(stored)) continue;
      }
      records.push(record);
    }

    console.info('Prepared Bitbucket backfill batch.', {
      jobId,
      pageRecordCount: page.results.length,
      eligibleRecordCount: records.length,
      retryFailed: includeFailed,
      hasNextPage: Boolean(page.nextCursor)
    });
    await processRecords(job, records);
    await saveJob(job);

    const completion = await finishJobIfReady(job, page.nextCursor || null);
    return {
      ...completion,
      nextCursor: page.nextCursor || null,
      waitingForDiscovery: false
    };
  });
}

async function dismissBackfill(context, payload = {}) {
  const jobId = payload.jobId;
  assertJobId(jobId);
  const job = await requireProjectJob(jobId, context);

  if (!['complete', 'completed_with_failures'].includes(job.status)) {
    throw new Error('Only a finished backfill can be dismissed.');
  }

  job.status = 'dismissed';
  await saveJob(job);
  const activeKey = getProjectKey(ACTIVE_PREFIX, job.projectId);
  if (await kvs.get(activeKey) === job.jobId) await kvs.delete(activeKey);
  await kvs.set(getProjectKey(LAST_PREFIX, job.projectId), job.jobId, { ttl: JOB_TTL });
  return job;
}

export async function applyBackfillResults(payload) {
  assertJobId(payload.jobId);
  if (!Array.isArray(payload.records)) {
    throw new Error('Backfill callback must include a records array.');
  }

  let storedCount = 0;
  for (const record of payload.records) {
    if (!record.success) continue;
    if (!Array.isArray(record.changedFiles)) {
      throw new Error('Successful backfill callback is missing changedFiles.');
    }
    const pullRequestData = Object.fromEntries(
      Object.entries(record).filter(([key]) => key !== 'success' && key !== 'error')
    );
    await savePullRequestData(pullRequestData);
    storedCount += 1;
  }

  return { storedCount };
}

export function registerBackfillResolvers(resolver) {
  resolver.define('startContributionBackfill', async ({ context }) => startBackfill(context));
  resolver.define('getContributionBackfillStatus', async ({ context }) => ({
    job: await getCurrentJob(context)
  }));
  resolver.define('discoverContributionBackfillBatch', async ({ context, payload }) => (
    discoverBackfillBatch(context, payload)
  ));
  resolver.define('processContributionBackfillBatch', async ({ context, payload }) => (
    processBackfillBatch(context, payload)
  ));
  resolver.define('dismissContributionBackfill', async ({ context, payload }) => (
    dismissBackfill(context, payload)
  ));
}
