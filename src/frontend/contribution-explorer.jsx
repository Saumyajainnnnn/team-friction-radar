import React, { useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  Select,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  Textfield
} from '@forge/react';
import { invoke } from '@forge/bridge';

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const textValue = value => (
  typeof value === 'string' ? value : value?.target?.value || ''
);
const displayName = user => user?.name || user?.id || 'Unknown';
const contributorKey = user => String(user?.id || displayName(user));
const fileArea = path => path?.split('/')[0] || '(unknown area)';
const uuidIdentifier = value => /^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i.test(
  String(value || '')
);
const hasBackfillJob = job => Boolean(
  job &&
  typeof job.jobId === 'string' &&
  typeof job.status === 'string'
);

function repositoryLabel(pullRequest) {
  const { workspace, repoSlug } = pullRequest;
  if (!workspace || !repoSlug) return 'Repository details unavailable';
  if (uuidIdentifier(workspace) && uuidIdentifier(repoSlug)) return 'Bitbucket repository';
  return `${workspace}/${repoSlug}`;
}

function getPullRequestUrl(pullRequest) {
  if (typeof pullRequest.url !== 'string') return null;

  let url;
  try {
    url = new URL(pullRequest.url);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }

  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'bitbucket.org') {
    return null;
  }

  const pathParts = url.pathname.split('/').filter(Boolean);
  if (
    pathParts.length < 4 ||
    pathParts[2] !== 'pull-requests' ||
    !/^\d+$/.test(pathParts[3])
  ) {
    return null;
  }

  let workspace;
  let repoSlug;
  try {
    workspace = decodeURIComponent(pathParts[0]);
    repoSlug = decodeURIComponent(pathParts[1]);
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }

  if (uuidIdentifier(workspace) && uuidIdentifier(repoSlug)) return null;
  return url.href;
}

function pullRequestStatusAppearance(status) {
  switch (String(status || '').toUpperCase()) {
    case 'OPEN':
    case 'IN_PROGRESS':
      return 'inprogress';
    case 'MERGED':
    case 'APPROVED':
      return 'success';
    case 'DECLINED':
    case 'REJECTED':
    case 'CLOSED':
      return 'removed';
    default:
      return 'neutral';
  }
}

function displayStatus(status) {
  if (!status) return 'Unknown';
  return String(status)
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b[a-z]/g, character => character.toUpperCase());
}

function formatUpdatedAt(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

function readBackfillStatus(response) {
  if (!response || !Object.prototype.hasOwnProperty.call(response, 'job')) {
    throw new Error('Backfill status response did not contain a job field.');
  }
  if (response.job == null) return null;
  if (!hasBackfillJob(response.job)) {
    throw new Error('Backfill status response contained an incomplete job record.');
  }
  return response.job;
}
const pullRequestKey = pullRequest => [
  pullRequest.workspace || '',
  pullRequest.repoSlug || '',
  pullRequest.pullRequestId || pullRequest.id || ''
].join('/');

function collectPullRequests(contributions) {
  const grouped = new Map();

  for (const contribution of contributions) {
    for (const pullRequest of contribution.pullRequests || []) {
      const key = pullRequestKey(pullRequest);
      if (!grouped.has(key)) {
        grouped.set(key, { pullRequest, issues: new Map() });
      }
      grouped.get(key).issues.set(contribution.issue.key, contribution.issue);
    }
  }

  return [...grouped.values()].map(item => ({
    ...item,
    issues: [...item.issues.values()]
  }));
}

function makeContributorSummary(pullRequests) {
  const contributors = new Map();

  const getContributor = user => {
    const name = displayName(user);
    const key = contributorKey(user);
    if (!contributors.has(key)) {
      contributors.set(key, {
        key,
        name,
        authored: 0,
        assignedReviews: 0,
        approvals: 0,
        areas: new Set()
      });
    }
    return contributors.get(key);
  };

  for (const { pullRequest } of pullRequests) {
    const paths = (pullRequest.changedFiles || []).map(file => file.path);
    if (pullRequest.author) {
      const author = getContributor(pullRequest.author);
      author.authored += 1;
      paths.forEach(path => author.areas.add(fileArea(path)));
    }
    for (const reviewer of pullRequest.reviewers || []) {
      if (!reviewer.user) continue;
      const summary = getContributor(reviewer.user);
      summary.assignedReviews += 1;
      if (reviewer.approvalStatus === 'APPROVED') summary.approvals += 1;
    }
  }

  return [...contributors.values()]
    .map(person => ({ ...person, areas: [...person.areas].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function makeAreaSummary(pullRequests) {
  const areas = new Map();

  for (const { pullRequest } of pullRequests) {
    for (const file of pullRequest.changedFiles || []) {
      const area = fileArea(file.path);
      if (!areas.has(area)) {
        areas.set(area, {
          name: area,
          files: new Set(),
          pullRequests: new Map(),
          contributors: new Set(),
          linesAdded: 0,
          linesRemoved: 0
        });
      }
      const summary = areas.get(area);
      summary.files.add(file.path || '(unknown file)');
      summary.pullRequests.set(pullRequestKey(pullRequest), pullRequest);
      summary.linesAdded += Number(file.linesAdded) || 0;
      summary.linesRemoved += Number(file.linesRemoved) || 0;
      if (pullRequest.author) summary.contributors.add(displayName(pullRequest.author));
    }
  }

  return [...areas.values()].map(area => ({
    name: area.name,
    fileCount: area.files.size,
    pullRequestCount: area.pullRequests.size,
    contributorNames: [...area.contributors].sort(),
    linesAdded: area.linesAdded,
    linesRemoved: area.linesRemoved
  })).sort((a, b) => a.name.localeCompare(b.name));
}

function MetricCard({ label, value }) {
  return (
    <Box
      backgroundColor="color.background.neutral"
      padding="space.200"
    >
      <Stack space="space.050">
        <Text>{label}</Text>
        <Heading size="medium">{value}</Heading>
      </Stack>
    </Box>
  );
}

function PullRequestDetails({ pullRequest, issues, urlAvailable }) {
  const reviewers = pullRequest.reviewers || [];
  const changedFiles = pullRequest.changedFiles || [];

  return (
    <Box
      backgroundColor="color.background.neutral"
      padding="space.200"
    >
      <Stack space="space.200">
        {!urlAvailable && (
          <SectionMessage title="Bitbucket link unavailable" appearance="information">
            <Text>
              The available URL uses repository UUIDs instead of canonical slugs, so it cannot be opened safely.
            </Text>
          </SectionMessage>
        )}

        <Inline space="space.200">
          <Stack space="space.100">
            <Heading size="small">Review activity</Heading>
            {reviewers.length === 0
              ? <Text>No reviewers are listed for this pull request.</Text>
              : reviewers.map((reviewer, index) => {
                const status = reviewer.approvalStatus;
                const appearance = String(status || '').toUpperCase() === 'APPROVED'
                  ? 'success'
                  : 'neutral';

                return (
                  <Inline
                    key={`${reviewer.user?.id || 'reviewer'}-${index}`}
                    space="space.100"
                    alignBlock="center"
                  >
                    <Text>{displayName(reviewer.user)}</Text>
                    <Lozenge appearance={appearance}>
                      {status ? displayStatus(status) : 'Status unavailable'}
                    </Lozenge>
                  </Inline>
                );
              })}
          </Stack>

          <Stack space="space.100">
            <Heading size="small">Changed files</Heading>
            {changedFiles.length === 0 ? (
              <Text>
                {pullRequest.diffstatAvailable
                  ? 'Diffstat was collected, but no changed files were returned.'
                  : 'Changed-file details have not been collected for this pull request.'}
              </Text>
            ) : changedFiles.map((file, index) => (
              <Stack key={`${file.path || 'file'}-${index}`} space="space.050">
                <Text><Strong>{file.path || 'File path unavailable'}</Strong></Text>
                <Inline space="space.100" alignBlock="center">
                  <Lozenge>{displayStatus(file.status || 'changed')}</Lozenge>
                  <Lozenge appearance="success">{`+${file.linesAdded || 0}`}</Lozenge>
                  <Lozenge appearance="removed">{`-${file.linesRemoved || 0}`}</Lozenge>
                </Inline>
              </Stack>
            ))}
          </Stack>

          <Stack space="space.100">
            <Heading size="small">Linked Jira work items</Heading>
            {issues.length === 0
              ? <Text>No linked Jira work items are available.</Text>
              : issues.map(issue => (
                <Stack key={issue.key} space="space.050">
                  <Link href={`/browse/${issue.key}`} openNewTab>{issue.key}</Link>
                  <Text>{issue.summary}</Text>
                </Stack>
              ))}
          </Stack>
        </Inline>
      </Stack>
    </Box>
  );
}

function App() {
  const [contributions, setContributions] = useState([]);
  const [loadingIssues, setLoadingIssues] = useState(false);
  const [issueDataLoaded, setIssueDataLoaded] = useState(false);
  const [issueError, setIssueError] = useState('');
  const [pageLoading, setPageLoading] = useState(true);
  const [backfillJob, setBackfillJob] = useState(null);
  const [backfillBusy, setBackfillBusy] = useState(false);
  const [backfillError, setBackfillError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [contributorFilter, setContributorFilter] = useState('');
  const [areaFilter, setAreaFilter] = useState('');
  const [expandedPullRequestKey, setExpandedPullRequestKey] = useState('');

  const pullRequests = useMemo(
    () => collectPullRequests(contributions),
    [contributions]
  );
  const contributors = useMemo(
    () => makeContributorSummary(pullRequests),
    [pullRequests]
  );
  const areas = useMemo(() => makeAreaSummary(pullRequests), [pullRequests]);

  useEffect(() => {
    let cancelled = false;

    async function initializePage() {
      try {
        let job = null;
        let statusLoaded = false;
        try {
          job = readBackfillStatus(await invoke('getContributionBackfillStatus'));
          statusLoaded = true;
          setBackfillJob(job);
        } catch (error) {
          setBackfillError(error.message);
        }

        if (
          statusLoaded &&
          (
            !job ||
            ['discovering', 'processing', 'completed_with_failures'].includes(job.status)
          )
        ) {
          await runBackfill(
            job?.status === 'completed_with_failures',
            job
          );
        } else {
          await loadAllIssues();
        }
      } catch (error) {
        setIssueError(error.message);
      } finally {
        if (!cancelled) setPageLoading(false);
      }
    }

    initializePage();
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadAllIssues() {
    setLoadingIssues(true);
    setIssueError('');
    const allContributions = [];
    let cursor = null;
    try {
      do {
        const result = await invoke('getContributionExplorerStatus', { cursor });
        if (!result || !Array.isArray(result.contributions)) {
          throw new Error('Contribution data response was incomplete.');
        }
        allContributions.push(...result.contributions);
        cursor = result.nextCursor || null;
      } while (cursor);
      setContributions(allContributions);
    } catch (error) {
      setIssueError(error.message);
      setContributions(allContributions);
    } finally {
      setLoadingIssues(false);
      setIssueDataLoaded(true);
    }
  }

  async function runBackfill(retryFailed, initialJob = backfillJob) {
    setBackfillBusy(true);
    setBackfillError('');

    try {
      let job = hasBackfillJob(initialJob) ? initialJob : null;
      if (!job || ['complete', 'dismissed'].includes(job.status)) {
        job = await invoke('startContributionBackfill');
        if (!hasBackfillJob(job)) {
          throw new Error('Backfill start returned an incomplete job record.');
        }
        setBackfillJob(job);
      }

      if (!job.discoveryComplete) {
        let cursor = null;
        let done = false;
        while (!done) {
          const result = await invoke('discoverContributionBackfillBatch', {
            jobId: job.jobId,
            cursor
          });
          if (result.busy) {
            await delay(500);
            continue;
          }
          job = result.job;
          if (!hasBackfillJob(job)) {
            throw new Error('Backfill discovery returned an incomplete job record.');
          }
          setBackfillJob(job);
          cursor = result.nextCursor || null;
          done = result.done;
        }
      }

      let cursor = null;
      let consistencyPasses = 0;
      while (true) {
        const result = await invoke('processContributionBackfillBatch', {
          jobId: job.jobId,
          cursor,
          includeFailed: retryFailed
        });
        if (result.busy) {
          await delay(500);
          continue;
        }

        job = result.job;
        if (!hasBackfillJob(job)) {
          throw new Error('Backfill processing returned an incomplete job record.');
        }
        setBackfillJob(job);
        if (result.waitingForDiscovery) break;
        if (result.nextCursor) {
          cursor = result.nextCursor;
          continue;
        }
        if (result.needsAnotherPass && consistencyPasses < 3) {
          consistencyPasses += 1;
          cursor = null;
          await delay(1000);
          continue;
        }
        break;
      }
    } catch (error) {
      setBackfillError(error.message);
      try {
        setBackfillJob(readBackfillStatus(
          await invoke('getContributionBackfillStatus')
        ));
      } catch (statusError) {
        setBackfillError(`${error.message} (${statusError.message})`);
      }
    } finally {
      setBackfillBusy(false);
    }
    await loadAllIssues();
  }

  async function dismissBackfill() {
    if (!hasBackfillJob(backfillJob)) return;
    setBackfillBusy(true);
    setBackfillError('');
    try {
      const job = await invoke('dismissContributionBackfill', {
        jobId: backfillJob.jobId
      });
      setBackfillJob(job);
    } catch (error) {
      setBackfillError(error.message);
    } finally {
      setBackfillBusy(false);
    }
  }

  const normalizedSearch = search.trim().toLowerCase();
  const filtersActive = Boolean(
    normalizedSearch || statusFilter || contributorFilter || areaFilter
  );
  const filteredPullRequests = pullRequests.filter(({ pullRequest, issues }) => {
    const people = [
      pullRequest.author,
      ...(pullRequest.reviewers || []).map(reviewer => reviewer.user)
    ].filter(Boolean);
    const personNames = people.map(displayName);
    const paths = (pullRequest.changedFiles || []).map(file => file.path || '');
    const issueKeys = issues.map(issue => issue.key);
    const areasForPullRequest = paths.map(fileArea);
    const statusMatches = !statusFilter ||
      String(pullRequest.status || '').toLowerCase() === statusFilter.toLowerCase();

    const contributorMatches = !contributorFilter ||
      people.some(person => contributorKey(person) === contributorFilter);
    const areaMatches = !areaFilter ||
      areasForPullRequest.some(area => area.toLowerCase() === areaFilter.toLowerCase());
    const searchMatches = !normalizedSearch || [
      pullRequest.title,
      pullRequest.displayId,
      pullRequest.pullRequestId,
      ...personNames,
      ...paths,
      ...issueKeys
    ].some(value => String(value || '').toLowerCase().includes(normalizedSearch));

    return statusMatches && contributorMatches && areaMatches && searchMatches;
  });

  const statusOptions = [...new Set(
    pullRequests.map(({ pullRequest }) => pullRequest.status).filter(Boolean)
  )].sort().map(status => ({ label: displayStatus(status), value: status }));
  const contributorOptions = contributors.map(person => ({
    label: person.name,
    value: person.key
  }));
  const selectedContributor = contributors.find(
    person => person.key === contributorFilter
  );
  const areaOptions = areas.map(area => ({ label: area.name, value: area.name }));
  const maxAreaPullRequests = Math.max(1, ...areas.map(area => area.pullRequestCount));
  const backfillIsComplete = backfillJob?.status === 'complete';
  const backfillHasFailures = backfillJob?.status === 'completed_with_failures';
  const backfillIsActive = backfillBusy ||
    ['discovering', 'processing'].includes(backfillJob?.status);
  const backfillIsFinished = backfillIsComplete || backfillHasFailures;
  const backfillStatus = hasBackfillJob(backfillJob)
    ? displayStatus(backfillJob.status)
    : backfillError
      ? 'Needs attention'
      : 'Not started';
  const progressTotal = Number(backfillJob?.discoveredCount) || 0;
  const progressDone = (Number(backfillJob?.processedCount) || 0) +
    (Number(backfillJob?.failedCount) || 0);
  const backfillProgress = backfillIsFinished
    ? 1
    : progressTotal > 0
      ? Math.min(progressDone / progressTotal, 1)
      : 0;
  const backfillUpdatedAt = formatUpdatedAt(
    backfillJob?.updatedAt || backfillJob?.completedAt || backfillJob?.createdAt
  );
  const metricValue = value => issueError ? `${value} partial` : value;
  const tableHead = {
    cells: [
      { key: 'pull-request', content: 'Pull request' },
      { key: 'status', content: 'Status' },
      { key: 'author', content: 'Author' },
      { key: 'files', content: 'Changed files' },
      { key: 'lines', content: 'Lines + / -' },
      { key: 'jira', content: 'Jira work item' }
    ]
  };
  const tableRows = [];

  for (const { pullRequest, issues } of filteredPullRequests) {
    const key = pullRequestKey(pullRequest);
    const number = pullRequest.displayId || pullRequest.pullRequestId;
    const title = pullRequest.title || `Pull request ${number || ''}`.trim();
    const url = getPullRequestUrl(pullRequest);
    const files = pullRequest.changedFiles || [];
    const expanded = expandedPullRequestKey === key;
    const visibleUrl = url ? (
      <Link href={url} openNewTab>{title}</Link>
    ) : (
      <Text><Strong>{title}</Strong></Text>
    );

    tableRows.push({
      key: `pr-${key}`,
      cells: [
        {
          key: 'pull-request',
          content: (
            <Stack space="space.050">
              <Inline space="space.100" alignBlock="center">
                {visibleUrl}
                <Button
                  onClick={() => setExpandedPullRequestKey(current => (
                    current === key ? '' : key
                  ))}
                >
                  {expanded ? 'Hide details' : 'Details'}
                </Button>
              </Inline>
              <Text>
                {url
                  ? `PR ${number || 'ID unavailable'} - ${repositoryLabel(pullRequest)}`
                  : `PR ${number || 'ID unavailable'}`}
              </Text>
            </Stack>
          )
        },
        {
          key: 'status',
          content: (
            <Lozenge appearance={pullRequestStatusAppearance(pullRequest.status)}>
              {displayStatus(pullRequest.status)}
            </Lozenge>
          )
        },
        {
          key: 'author',
          content: pullRequest.author
            ? displayName(pullRequest.author)
            : 'Not available'
        },
        {
          key: 'files',
          content: pullRequest.diffstatAvailable
            ? `${files.length} ${files.length === 1 ? 'file' : 'files'}`
            : 'Not collected'
        },
        {
          key: 'lines',
          content: pullRequest.diffstatAvailable
            ? `+${pullRequest.linesAdded ?? 0} / -${pullRequest.linesRemoved ?? 0}`
            : 'Not collected'
        },
        {
          key: 'jira',
          content: issues.length > 0
            ? (
              <Inline space="space.100">
                {issues.map(issue => (
                  <Link key={issue.key} href={`/browse/${issue.key}`} openNewTab>
                    {issue.key}
                  </Link>
                ))}
              </Inline>
            )
            : 'None'
        }
      ]
    });

    if (expanded) {
      tableRows.push({
        key: `details-${key}`,
        cells: [{
          key: 'details',
          colSpan: 6,
          content: (
            <PullRequestDetails
              pullRequest={pullRequest}
              issues={issues}
              urlAvailable={Boolean(url)}
            />
          )
        }]
      });
    }
  }

  if (pageLoading) {
    return (
      <Box padding="space.300">
        <Stack space="space.200">
          <Heading size="large">Contribution Explorer</Heading>
          <Inline space="space.100">
            <Spinner />
            <Text>
              {backfillBusy && hasBackfillJob(backfillJob)
                ? `Collecting historical pull requests: ${backfillJob.processedCount || 0} of ${backfillJob.discoveredCount || 0} processed...`
                : 'Loading project work items and historical pull-request details...'}
            </Text>
          </Inline>
        </Stack>
      </Box>
    );
  }

  return (
    <Box padding="space.300">
      <Stack space="space.300">
        <Stack space="space.100">
          <Text>
            Understand who contributes to this project, what areas they work on, and which pull requests connect their work.
          </Text>
        </Stack>

        <Inline space="space.100">
          {[
            { label: 'Pull requests', value: pullRequests.length },
            { label: 'Jira work items', value: contributions.length },
            { label: 'Contributors', value: contributors.length },
            { label: 'Code areas', value: areas.length }
          ].map(metric => (
            <MetricCard
              key={metric.label}
              label={metric.label}
              value={issueDataLoaded ? metricValue(metric.value) : '...'}
            />
          ))}
        </Inline>

        <SectionMessage title="How to read these insights" appearance="information">
          <Text>
            Historical contributions do not necessarily indicate current ownership. Assigned reviewers are not necessarily approvers.
          </Text>
        </SectionMessage>

        <Box
          backgroundColor="color.background.neutral"
          padding="space.200"
        >
          <Stack space="space.100">
            <Inline space="space.200" alignBlock="center">
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center">
                  <Heading size="small">Historical data</Heading>
                  <Lozenge
                    appearance={
                      backfillIsComplete
                        ? 'success'
                        : backfillHasFailures || backfillError
                          ? 'warning'
                          : backfillIsActive
                            ? 'inprogress'
                            : 'neutral'
                    }
                  >
                    {backfillStatus}
                  </Lozenge>
                </Inline>
                {hasBackfillJob(backfillJob) && (
                  <Text>
                    {backfillJob.processedCount || 0} processed / {backfillJob.discoveredCount || 0} discovered / {backfillJob.failedCount || 0} failed
                  </Text>
                )}
              </Stack>

              <Inline space="space.100">
                {(!hasBackfillJob(backfillJob) || backfillJob.status === 'dismissed') && (
                  <Button
                    onClick={() => runBackfill(false, backfillJob)}
                    isDisabled={backfillBusy}
                  >
                    {backfillBusy ? 'Starting...' : 'Start backfill'}
                  </Button>
                )}
                {backfillIsActive && !backfillBusy && (
                  <Button onClick={() => runBackfill(false, backfillJob)}>
                    Resume backfill
                  </Button>
                )}
                {backfillHasFailures && (
                  <Button
                    onClick={() => runBackfill(true, backfillJob)}
                    isDisabled={backfillBusy}
                  >
                    {backfillBusy ? 'Retrying...' : 'Retry failed items'}
                  </Button>
                )}
                {hasBackfillJob(backfillJob) && backfillIsFinished && (
                  <Button onClick={dismissBackfill} isDisabled={backfillBusy}>
                    Dismiss finished job
                  </Button>
                )}
              </Inline>
            </Inline>

            {hasBackfillJob(backfillJob) && (
              <ProgressBar
                ariaLabel="Historical pull-request collection progress"
                isIndeterminate={backfillIsActive && !backfillJob.discoveryComplete}
                value={backfillProgress}
              />
            )}
            {backfillUpdatedAt && <Text>Last updated {backfillUpdatedAt}</Text>}
            {(backfillError || backfillJob?.lastError) && (
              <SectionMessage title="Backfill needs attention" appearance="error">
                <Text>{backfillError || backfillJob.lastError}</Text>
              </SectionMessage>
            )}
          </Stack>
        </Box>

        <Inline space="space.200">
          <Box
            backgroundColor="color.background.neutral"
            padding="space.200"
          >
            <Stack space="space.200">
              <Heading size="medium">Contributors</Heading>
              {contributors.length === 0 ? (
                <Text>
                  {issueDataLoaded
                    ? 'No contributor information is available in the linked pull requests.'
                    : 'Contributor data is loading.'}
                </Text>
              ) : (
                <Stack space="space.200">
                  <Text>Select a contributor to explore their activity.</Text>
                  <Select
                    name="contributor-filter"
                    isClearable
                    isDisabled={contributors.length === 0}
                    options={contributorOptions}
                    placeholder="Choose a contributor"
                    value={contributorOptions.find(
                      option => option.value === contributorFilter
                    ) || null}
                    onChange={option => setContributorFilter(option?.value || '')}
                  />
                </Stack>
              )}
              {selectedContributor && (
                <SectionMessage
                  title={selectedContributor.name}
                  appearance="information"
                >
                  <Stack space="space.100">
                    <Inline space="space.100">
                      <Lozenge>{`${selectedContributor.authored} authored PRs`}</Lozenge>
                      <Lozenge>{`${selectedContributor.assignedReviews} assigned reviews`}</Lozenge>
                      <Lozenge appearance={selectedContributor.approvals > 0 ? 'success' : 'neutral'}>
                        {`${selectedContributor.approvals} approvals`}
                      </Lozenge>
                    </Inline>
                    {selectedContributor.areas.length > 0 ? (
                      <Text>Areas in authored PRs: {selectedContributor.areas.join(', ')}</Text>
                    ) : (
                      <Text>No changed-file areas are available for this contributor yet.</Text>
                    )}
                    <Text>The pull-request list below is filtered to this contributor.</Text>
                  </Stack>
                </SectionMessage>
              )}
            </Stack>
          </Box>

          <Box
            backgroundColor="color.background.neutral"
            padding="space.200"
          >
            <Stack space="space.200">
              <Heading size="medium">Code areas</Heading>
              <Text>Activity reflects PR authorship and diffstat, not file ownership.</Text>
              {areas.length === 0 ? (
                <Text>
                  {issueDataLoaded
                    ? 'No changed-file information is available for this project.'
                    : 'Code-area data is not available yet.'}
                </Text>
              ) : areas.map(area => (
                <Stack key={area.name} space="space.050">
                  <Inline space="space.100" alignBlock="center">
                    <Button onClick={() => setAreaFilter(
                      current => current === area.name ? '' : area.name
                    )}>
                      {area.name}
                    </Button>
                    <Text>
                      {area.pullRequestCount} {area.pullRequestCount === 1 ? 'PR' : 'PRs'} / {area.fileCount} {area.fileCount === 1 ? 'file' : 'files'}
                    </Text>
                  </Inline>
                  <ProgressBar
                    ariaLabel={`${area.name} pull-request activity`}
                    value={area.pullRequestCount / maxAreaPullRequests}
                  />
                  <Text>
                    PR authors: {area.contributorNames.length > 0
                      ? area.contributorNames.join(', ')
                      : 'Not available'}
                  </Text>
                  <Text>Diffstat totals: +{area.linesAdded} / -{area.linesRemoved} lines</Text>
                </Stack>
              ))}
            </Stack>
          </Box>
        </Inline>

        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Heading size="medium">Find contributions</Heading>
            <Text>
              Showing {filteredPullRequests.length} of {pullRequests.length} pull requests
            </Text>
            {filtersActive && (
              <Button
                onClick={() => {
                  setSearch('');
                  setStatusFilter('');
                  setContributorFilter('');
                  setAreaFilter('');
                }}
              >
                Clear filters
              </Button>
            )}
          </Inline>
          <Textfield
            placeholder="Search PR title, PR ID, Jira key, or contributor"
            value={search}
            onChange={value => setSearch(textValue(value))}
          />
          <Inline space="space.100">
            <Stack space="space.050">
              <Text>PR status</Text>
              <Select
                name="status-filter"
                isClearable
                options={statusOptions}
                placeholder="All statuses"
                value={statusOptions.find(option => option.value === statusFilter) || null}
                onChange={option => setStatusFilter(option?.value || '')}
              />
            </Stack>
            <Stack space="space.050">
              <Text>Code area</Text>
              <Select
                name="area-filter"
                isClearable
                options={areaOptions}
                placeholder="All code areas"
                value={areaOptions.find(option => option.value === areaFilter) || null}
                onChange={option => setAreaFilter(option?.value || '')}
              />
            </Stack>
          </Inline>
        </Stack>

        <Stack space="space.200">
          <Heading size="medium">Pull requests and related work</Heading>
          {loadingIssues && (
            <Inline space="space.100">
              <Spinner />
              <Text>Refreshing contribution details...</Text>
            </Inline>
          )}
          {issueError && (
            <SectionMessage title="Could not load project contributions" appearance="error">
              <Text>{issueError}. Some displayed results may be incomplete.</Text>
            </SectionMessage>
          )}
          {!loadingIssues && issueDataLoaded && filteredPullRequests.length === 0 && (
            <SectionMessage title="No pull requests found" appearance="information">
              <Text>
                {filtersActive
                  ? 'No pull requests match these filters. Adjust the filters or clear them to see more results.'
                  : issueError && contributions.length === 0
                    ? 'The project data could not be loaded, so linked pull requests cannot be determined.'
                    : 'No linked pull requests were found in the accessible project work items.'}
              </Text>
            </SectionMessage>
          )}
          {filteredPullRequests.length > 0 && (
            <DynamicTable
              caption="Pull requests linked to this Jira project"
              head={tableHead}
              rows={tableRows}
              rowsPerPage={10}
              label="Project pull requests"
              isLoading={loadingIssues}
            />
          )}
        </Stack>

      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<App />);
