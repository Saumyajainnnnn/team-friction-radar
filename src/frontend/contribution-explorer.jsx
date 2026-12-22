import React, { useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Icon,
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
  Textfield,
  xcss
} from '@forge/react';
import { invoke } from '@forge/bridge';
import CodeContributionsPanel from './main-ui-kit/contributions';

const surfaceStyle = xcss({
  borderColor: 'color.border',
  borderRadius: 'radius.large',
  borderStyle: 'solid',
  borderWidth: 'border.width'
});
// Fixed 300px width keeps cards uniform across rows while maxWidth lets them shrink on narrow viewports.
const cardSurfaceStyle = xcss({
  borderColor: 'color.border',
  borderRadius: 'radius.large',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  width: '300px',
  maxWidth: '100%',
  overflow: 'hidden'
});
const tableScrollStyle = xcss({
  maxWidth: '100%',
  overflowX: 'auto'
});
const markSurfaceStyle = xcss({
  borderColor: 'color.border',
  borderRadius: 'radius.large',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  boxShadow: 'elevation.shadow.raised'
});
const iconTileStyle = xcss({ borderRadius: 'radius.small' });

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const textValue = value => (
  typeof value === 'string' ? value : value?.target?.value || ''
);
// Keep card labels bounded so long ARIs or lists do not stretch or clip awkwardly.
const truncateText = (value, maxLength = 32) => {
  const text = String(value || '');
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
};
const displayName =  user => user?.displayName || user?.name || user?.id || 'Unknown';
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
  if (uuidIdentifier(workspace) || uuidIdentifier(repoSlug)) return 'Bitbucket repository';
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

  if (uuidIdentifier(workspace) || uuidIdentifier(repoSlug)) return null;
  return url.href;
}

function getBitbucketProfileUrl(value) {
  if (typeof value !== 'string') return null;

  let url;
  try {
    url = new URL(value);
  } catch (error) {
    if (error instanceof TypeError) return null;
    throw error;
  }

  const pathParts = url.pathname.split('/').filter(Boolean);
  let accountPath;
  try {
    accountPath = decodeURIComponent(pathParts[0] || '');
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }

  if (
    url.protocol !== 'https:' ||
    url.hostname.toLowerCase() !== 'bitbucket.org' ||
    pathParts.length !== 1 ||
    !(/^[a-z0-9._-]+$/i.test(accountPath) || uuidIdentifier(accountPath))
  ) {
    return null;
  }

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

  const getContributor = (user, preferredName = null) => {
    const name = preferredName || displayName(user);
    const key = contributorKey(user);
    if (!contributors.has(key)) {
      contributors.set(key, {
        key,
        name,
        authored: 0,
        assignedReviews: 0,
        approvals: 0,
        areas: new Set(),
        profileUrl: null
      });
    }
    return contributors.get(key);
  };

  for (const { pullRequest } of pullRequests) {
    const paths = (pullRequest.changedFiles || []).map(file => file.path);
    if (pullRequest.author) {
      const author = getContributor(
        pullRequest.author,
        pullRequest.authorDisplayName
      );
      author.authored += 1;
      author.profileUrl = author.profileUrl ||
        getBitbucketProfileUrl(pullRequest.authorProfileUrl);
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
      if (pullRequest.author) {
        summary.contributors.add(
          pullRequest.authorDisplayName || displayName(pullRequest.author)
        );
      }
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

function ContributionMark() {
  const tileColors = [
    'color.background.neutral',
    'color.background.accent.purple.subtler',
    'color.background.accent.purple.subtle',
    'color.background.accent.purple.bolder',
    'color.background.accent.purple.subtlest',
    'color.background.accent.blue.subtler',
    'color.background.accent.blue.bolder',
    'color.background.accent.purple.subtle',
    'color.background.neutral',
    'color.background.accent.purple.subtle',
    'color.background.accent.purple.bolder',
    'color.background.accent.blue.subtle',
    'color.background.accent.purple.subtler',
    'color.background.accent.blue.subtler',
    'color.background.accent.purple.bolder',
    'color.background.accent.purple.subtle'
  ];

  return (
    <Box
      backgroundColor="color.background.discovery"
      padding="space.200"
      xcss={markSurfaceStyle}
    >
      <Stack space="space.050">
        {[0, 1, 2, 3].map(row => (
          <Inline key={row} space="space.050">
            {tileColors.slice(row * 4, row * 4 + 4).map((color, column) => (
              <Box
                key={`${row}-${column}`}
                backgroundColor={color}
                padding="space.100"
                xcss={iconTileStyle}
              />
            ))}
          </Inline>
        ))}
      </Stack>
    </Box>
  );
}

function ContributorAvatar({ name }) {
  const initials = String(name || 'Unknown')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0] || '')
    .join('')
    .toUpperCase();

  return (
    <Box
      backgroundColor="color.background.discovery"
      padding="space.100"
      xcss={iconTileStyle}
    >
      <Heading size="small">{initials}</Heading>
    </Box>
  );
}

function MetricCard({ label, value, glyph }) {
  return (
    <Inline space="space.150" alignBlock="center">
      <Icon glyph={glyph} label="" color="color.icon.accent.purple" />
      <Stack space="space.050">
        <Heading size="medium">{value}</Heading>
        <Text>{label}</Text>
      </Stack>
    </Inline>
  );
}

function PullRequestDetails({ pullRequest, issues, urlAvailable }) {
  const reviewers = pullRequest.reviewers || [];
  const changedFiles = pullRequest.changedFiles || [];

  return (
    <Box
      backgroundColor="color.background.neutral"
      padding="space.200"
      xcss={surfaceStyle}
    >
      <Stack space="space.200">
        {!urlAvailable && (
          <SectionMessage title="Bitbucket link unavailable" appearance="information">
            <Text>
              The available URL uses repository UUIDs instead of canonical slugs, so it cannot be opened safely.
            </Text>
          </SectionMessage>
        )}

        <Inline space="space.200" rowSpace="space.200" shouldWrap>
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
                    shouldWrap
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
                <Inline space="space.100" alignBlock="center" shouldWrap>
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
  const [pullRequestExplorerOpen, setPullRequestExplorerOpen] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);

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
    let incomplete = 0;
    let cursor = null;
    try {
      do {
        const result = await invoke('getContributionExplorerStatus', { cursor });
        if (!result || !Array.isArray(result.contributions)) {
          throw new Error('Contribution data response was incomplete.');
        }
        incomplete += result.incomplete || 0;
        allContributions.push(...result.contributions);
        cursor = result.nextCursor || null;
      } while (cursor);
      if (incomplete) setIssueError('Could not read pull requests for ' + incomplete + ' work item(s). Totals are partial.');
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
    let activeStep = 'starting contribution refresh';

    try {
      let job = hasBackfillJob(initialJob) ? initialJob : null;
      if (!job || ['complete', 'dismissed'].includes(job.status)) {
        activeStep = 'starting the refresh job';
        job = await invoke('startContributionBackfill');
        if (!hasBackfillJob(job)) {
          throw new Error('Backfill start returned an incomplete job record.');
        }
        setBackfillJob(job);
      }

      if (!job.discoveryComplete) {
        activeStep = 'loading linked pull requests';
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
      activeStep = 'refreshing contribution details';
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
      console.error('Contribution refresh failed.', {
        step: activeStep,
        error: error.message
      });
      const failureMessage = `${activeStep}: ${error.message}`;
      setBackfillError(failureMessage);
      try {
        setBackfillJob(readBackfillStatus(
          await invoke('getContributionBackfillStatus')
        ));
      } catch (statusError) {
        console.error('Could not read contribution refresh status.', {
          error: statusError.message
        });
        setBackfillError(`${failureMessage} (status lookup: ${statusError.message})`);
      }
    } finally {
      setBackfillBusy(false);
    }
    await loadAllIssues();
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
  const backfillHasFailures = backfillJob?.status === 'completed_with_failures';
  const backfillIsActive = backfillBusy ||
    ['discovering', 'processing'].includes(backfillJob?.status);
  const backfillAppearance = backfillHasFailures
    ? 'removed'
    : backfillIsActive
      ? 'inprogress'
      : 'default';
  const backfillStatusLabel = backfillJob?.status === 'complete'
    ? (backfillJob.incompleteDiscovery ? 'Partial scan' : 'Up to date')
    : backfillJob?.status
      ? displayStatus(backfillJob.status)
      : 'Not started';
  const metricValue = value => issueError && !value ? 'Unavailable' : issueError ? `${value} partial` : value;
  const backfillTotal = Number(backfillJob?.discoveredCount) || 0;
  const backfillProcessed = Number(backfillJob?.processedCount) || 0;
  const backfillFailed = Number(backfillJob?.failedCount) || 0;
  const backfillProgress = backfillTotal > 0
    ? Math.min((backfillProcessed + backfillFailed) / backfillTotal, 1)
    : 0;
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
            ? (pullRequest.authorDisplayName || displayName(pullRequest.author))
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
      <Box padding="space.500">
        <Stack space="space.200" alignBlock="center">
          <Spinner />
          <Text>Discovering project contributions...</Text>
        </Stack>
      </Box>
    );
  }

  return (
    <Box padding="space.400">
      <Stack space="space.400">
        <Box
          backgroundColor="color.background.neutral"
          padding="space.500"
          xcss={surfaceStyle}
        >
          <Stack
            space="space.200"
            alignBlock="center"
            alignInline="center"
          >
            <ContributionMark />
            <Heading size="large">DevTrace</Heading>
            <Text>
              Discover the people, code and work behind your project.
            </Text>
            <Inline space="space.100" alignBlock="center">
              <Icon
                glyph={
                  backfillHasFailures
                    ? 'warning'
                    : backfillIsActive
                      ? 'refresh'
                      : 'activity'
                }
                label=""
              />
              <Lozenge
                appearance={backfillAppearance}
              >
                {backfillStatusLabel}
              </Lozenge>
            </Inline>
          </Stack>
        </Box>

        <CodeContributionsPanel records={contributions} />

        <Box
          backgroundColor="color.background.neutral"
          padding="space.300"
          xcss={surfaceStyle}
        >
          <Inline space="space.400" rowSpace="space.200" shouldWrap spread="space-between">
            {[
              {
                label: 'Pull requests',
                value: pullRequests.length,
                glyph: 'bitbucket-pullrequests'
              },
              {
                label: 'Work items with PRs',
                value: contributions.length,
                glyph: 'issue'
              },
              {
                label: 'Contributors',
                value: contributors.length,
                glyph: 'people-group'
              },
              {
                label: 'Code areas',
                value: areas.length,
                glyph: 'code'
              }
            ].map(metric => (
              <MetricCard
                key={metric.label}
                label={metric.label}
                value={issueDataLoaded
                  ? (metric.glyph === 'issue' && contributions.length ? contributions.length : metricValue(metric.value))
                  : '...'}
                glyph={metric.glyph}
              />
            ))}
          </Inline>
        </Box>

        <Box
          backgroundColor="color.background.neutral"
          padding="space.300"
          xcss={surfaceStyle}
        >
          <Stack space="space.200">
            <Inline space="space.200" rowSpace="space.150" alignBlock="center" spread="space-between" shouldWrap>
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center">
                  <Icon
                    glyph={backfillHasFailures ? 'warning' : 'refresh'}
                    label=""
                    color="color.icon.accent.purple"
                  />
                  <Heading size="medium">Contribution synchronization</Heading>
                </Inline>
                <Text>
                  Pull requests linked to Jira work items in this project.
                </Text>
              </Stack>
              <Button
                appearance="primary"
                onClick={() => runBackfill(
                  backfillHasFailures,
                  backfillJob
                )}
                isDisabled={backfillBusy || loadingIssues}
              >
                {backfillBusy
                  ? 'Refreshing...'
                  : backfillHasFailures
                    ? 'Retry failed items'
                    : backfillIsActive
                      ? 'Resume collection'
                      : 'Refresh contributions'}
              </Button>
            </Inline>

            <Inline space="space.150" rowSpace="space.100" alignBlock="center" shouldWrap>
              <Lozenge
                appearance={backfillAppearance}
              >
                {backfillStatusLabel}
              </Lozenge>
              <Text>
                {backfillTotal > 0
                  ? `${backfillProcessed} of ${backfillTotal} processed`
                  : backfillJob
                    ? (backfillJob.incompleteDiscovery ? 'Graph could not return all linked records.' :
                      backfillJob.discoveryComplete ? 'No readable Bitbucket records' : 'Waiting for linked pull requests')
                    : 'No refresh run yet'}
              </Text>
              {backfillFailed > 0 && (
                <Lozenge appearance="removed">
                  {`${backfillFailed} failed`}
                </Lozenge>
              )}
            </Inline>
            <ProgressBar
              ariaLabel="Contribution synchronization progress"
              value={backfillProgress}
            />
            {backfillJob?.incompleteDiscovery && (
              <Text>Some Graph records were missing. Refresh contributions to check again.</Text>
            )}
            {backfillError && (
              <SectionMessage
                title="Synchronization needs attention"
                appearance="error"
              >
                <Text>{backfillError}</Text>
              </SectionMessage>
            )}
          </Stack>
        </Box>

        <SectionMessage
          appearance="information"
          title="Reading contribution history"
        >
          <Text>
            Contributions describe recorded activity, not current ownership.
            Assigned reviewers are not necessarily approvers.
          </Text>
        </SectionMessage>

        <Stack space="space.200">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="code" label="" color="color.icon.accent.purple" />
            <Heading size="large">Contribution landscape</Heading>
          </Inline>
          <Text>
            Explore code areas touched by pull requests and filter the list below.
          </Text>
          {areas.length === 0 ? (
            <Text>No code activity is available yet.</Text>
          ) : (
            <Inline space="space.200" rowSpace="space.200" shouldWrap alignBlock="stretch">
              {areas.map(area => (
                <Box
                  key={area.name}
                  backgroundColor="color.background.neutral"
                  padding="space.300"
                  xcss={cardSurfaceStyle}
                >
                  <Stack space="space.200">
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Icon glyph="folder" label="" />
                      <Heading size="medium">{area.name}</Heading>
                      <Lozenge appearance="inprogress">
                        {`${area.pullRequestCount} PRs`}
                      </Lozenge>
                    </Inline>
                    <Text>
                      {`${area.fileCount} ${area.fileCount === 1 ? 'file' : 'files'} touched`}
                    </Text>
                    <ProgressBar
                      ariaLabel={`${area.name} activity`}
                      value={area.pullRequestCount / maxAreaPullRequests}
                    />
                    <Text>
                      Contributors in linked PRs: {truncateText(area.contributorNames.join(', ') || 'Unknown', 24)}
                    </Text>
                    <Inline space="space.100">
                      <Lozenge appearance="success">
                        +{area.linesAdded}
                      </Lozenge>
                      <Lozenge appearance="removed">
                        -{area.linesRemoved}
                      </Lozenge>
                    </Inline>
                    <Button
                      appearance={areaFilter === area.name ? 'primary' : 'default'}
                      onClick={() => setAreaFilter(
                        current => current === area.name ? '' : area.name
                      )}
                    >
                      {areaFilter === area.name
                        ? 'Showing in explorer'
                        : 'Filter by area'}
                    </Button>
                  </Stack>
                </Box>
              ))}
            </Inline>
          )}
        </Stack>

        <Stack space="space.200">
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="people-group" label="" color="color.icon.accent.purple" />
            <Heading size="large">Contributor spotlight</Heading>
            <Lozenge>{contributors.length}</Lozenge>
          </Inline>
          <Text>
            Explore authoring and review activity. These summaries do not imply ownership.
          </Text>
          {contributors.length === 0 ? (
            <Text>No contributor information is available yet.</Text>
          ) : (
            <Inline space="space.200" rowSpace="space.200" shouldWrap alignBlock="stretch">
              {contributors.map(person => (
                <Box
                  key={person.key}
                  backgroundColor="color.background.neutral"
                  padding="space.250"
                  xcss={cardSurfaceStyle}
                >
                  <Stack space="space.200">
                    <Inline space="space.150" rowSpace="space.100" alignBlock="center" shouldWrap>
                      {person.profileUrl
                        ? (
                          <Link href={person.profileUrl} openNewTab>
                            <ContributorAvatar name={person.name} />
                          </Link>
                        )
                        : <ContributorAvatar name={person.name} />}
                      <Stack space="space.050">
                        <Heading size="medium">
                          {person.profileUrl
                            ? (
                              <Link href={person.profileUrl} openNewTab>
                                {truncateText(person.name, 22)}
                              </Link>
                            )
                            : truncateText(person.name, 22)}
                        </Heading>
                        <Text>{`${person.authored} authored PRs`}</Text>
                      </Stack>
                    </Inline>
                    <Inline space="space.100" shouldWrap>
                      <Lozenge appearance="inprogress">
                        {`${person.assignedReviews} reviews`}
                      </Lozenge>
                      <Lozenge appearance="success">
                        {`${person.approvals} approvals`}
                      </Lozenge>
                    </Inline>
                    <Text>
                      Areas: {person.areas.length
                        ? truncateText(person.areas.join(', '), 32)
                        : 'Not available'}
                    </Text>
                    <Button
                      appearance={
                        contributorFilter === person.key
                          ? 'primary'
                          : 'default'
                      }
                      onClick={() => setContributorFilter(
                        current => current === person.key ? '' : person.key
                      )}
                    >
                      {contributorFilter === person.key
                        ? 'Showing in explorer'
                        : 'Filter by contributor'}
                    </Button>
                  </Stack>
                </Box>
              ))}
            </Inline>
          )}
        </Stack>

        <Box
          backgroundColor="color.background.neutral"
          padding="space.300"
          xcss={surfaceStyle}
        >
          <Stack space="space.200">
            <Inline space="space.200" rowSpace="space.150" alignBlock="center" spread="space-between" shouldWrap>
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Icon glyph="bitbucket-pullrequests" label="" color="color.icon.accent.purple" />
                <Heading size="large">Pull request explorer</Heading>
                <Lozenge appearance="inprogress">
                  {`${filteredPullRequests.length} / ${pullRequests.length}`}
                </Lozenge>
              </Inline>
              <Button
                onClick={() => setPullRequestExplorerOpen(open => !open)}
              >
                {pullRequestExplorerOpen ? 'Collapse section' : 'Expand section'}
              </Button>
            </Inline>
            {pullRequestExplorerOpen && (
              <Stack space="space.200">
                <Text>
                  Search, filter and expand pull requests linked to this project.
                </Text>
                <Textfield
                  placeholder="Search PRs, Jira issues, files or contributors..."
                  value={search}
                  onChange={value => setSearch(textValue(value))}
                />
                <Inline space="space.200" rowSpace="space.150" shouldWrap alignBlock="end">
                  <Stack space="space.050">
                    <Text>PR status</Text>
                    <Select
                      name="status-filter"
                      isClearable
                      options={statusOptions}
                      placeholder="All statuses"
                      value={statusOptions.find(
                        option => option.value === statusFilter
                      ) || null}
                      onChange={option => setStatusFilter(option?.value || '')}
                    />
                  </Stack>
                  <Stack space="space.050">
                    <Text>Contributor</Text>
                    <Select
                      name="contributor-filter"
                      isClearable
                      options={contributorOptions}
                      placeholder="All contributors"
                      value={contributorOptions.find(
                        option => option.value === contributorFilter
                      ) || null}
                      onChange={option => setContributorFilter(option?.value || '')}
                    />
                  </Stack>
                  <Stack space="space.050">
                    <Text>Code area</Text>
                    <Select
                      name="area-filter"
                      isClearable
                      options={areaOptions}
                      placeholder="All areas"
                      value={areaOptions.find(
                        option => option.value === areaFilter
                      ) || null}
                      onChange={option => setAreaFilter(option?.value || '')}
                    />
                  </Stack>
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

                {selectedContributor && (
                  <SectionMessage
                    title={`Contributions by ${selectedContributor.name}`}
                    appearance="discovery"
                  >
                    <Text>
                      Showing pull requests authored or reviewed by this contributor.
                    </Text>
                  </SectionMessage>
                )}
              </Stack>
            )}
            {issueError && (
              <SectionMessage
                title="Some project data could not be loaded"
                appearance="error"
              >
                <Text>{issueError}</Text>
              </SectionMessage>
            )}
            {pullRequestExplorerOpen && (
              <Stack space="space.200">
                {loadingIssues && <Spinner />}
                {!loadingIssues && filteredPullRequests.length === 0 && (
                  <SectionMessage
                    title="No matching pull requests"
                    appearance="information"
                  >
                    <Text>
                      Try changing your filters or clearing your search.
                    </Text>
                  </SectionMessage>
                )}
                {filteredPullRequests.length > 0 && (
                  <Box xcss={tableScrollStyle}>
                    <DynamicTable
                      caption="Pull requests linked to this Jira project"
                      head={tableHead}
                      rows={tableRows}
                      rowsPerPage={10}
                      label="Project pull requests"
                      isLoading={loadingIssues}
                    />
                  </Box>
                )}
              </Stack>
            )}
          </Stack>
        </Box>

        <Box
          backgroundColor="color.background.neutral"
          padding="space.300"
          xcss={surfaceStyle}
        >
          <Stack space="space.200">
            <Inline space="space.200" rowSpace="space.150" alignBlock="center" spread="space-between" shouldWrap>
              <Inline space="space.100" alignBlock="center" shouldWrap>
                <Icon glyph="info" label="" color="color.icon.accent.purple" />
                <Heading size="medium">Help &amp; Getting Started</Heading>
              </Inline>
              <Button onClick={() => setHelpOpen(open => !open)}>
                {helpOpen ? 'Hide help' : 'Show help'}
              </Button>
            </Inline>
            {helpOpen && (
              <Stack space="space.200">
                <Heading size="small">What users need to know</Heading>
                <Text>
                  Contribution Explorer helps you explore project contributions,
                  pull requests, changed files, and their connections to Jira work items.
                </Text>

                <Heading size="small">1. Connect Jira and Bitbucket</Heading>
                <Text>
                  Open your Bitbucket workspace, then go to
                  <Strong> Workspace settings → Atlassian integrations</Strong>.
                  Connect your Jira site if it is not already connected. This
                  lets Jira discover linked development activity through
                  Teamwork Graph.
                </Text>

                <Heading size="small">2. Configure our custom Bitbucket connector</Heading>
                <Text>
                  Install the Contribution Explorer Bitbucket Forge connector
                  in the workspace that contains your repositories. It needs
                  read:pullrequest:bitbucket and read:repository:bitbucket
                  permissions to fetch pull request information and changed
                  files.
                </Text>
                <Text>
                  A Forge app admin must configure the connector's backfill
                  webtrigger URL, the Jira app's receiver URL, and the same
                  shared secret in both app environments. The connector's
                  pull-request-created trigger receives events for repositories
                  in its installed workspace; no separate repository webhook
                  endpoint is used by this app.
                </Text>

                <Heading size="small">3. Link development activity to Jira</Heading>
                <Text>
                  Include Jira issue keys in branch names, commit messages, or
                  pull request titles so Jira can associate development activity
                  with work items.
                </Text>
                <Text>
                  <Strong>Example:</Strong> TFRT-1 Implement Payment API
                </Text>

                <Heading size="small">4. Synchronize project data</Heading>
                <Text>
                  Use <Strong>Load project work</Strong> to load recent Jira
                  issues for the per-issue lookup. Use
                  <Strong> Refresh contributions</Strong> to discover linked
                  project activity and start historical backfill.
                </Text>
                <Text>
                  Historical pull requests are collected through backfill.
                  New pull request creation events are handled by the custom
                  Bitbucket connector, which sends PR details to the Jira app.
                </Text>
                <Text>
                  Use <Strong>Resume collection</Strong> to continue an
                  interrupted synchronization.
                </Text>

                <Heading size="small">5. Understand the results</Heading>
                <Text>
                  <Strong>Contributors:</Strong> PR authors and reviewers.
                </Text>
                <Text>
                  <Strong>Code Areas:</Strong> Files and areas people contribute to.
                </Text>
                <Text>
                  <Strong>Pull Requests:</Strong> PR details and changed files.
                </Text>
                <Text>
                  <Strong>Jira Work Items:</Strong> Related project issues.
                </Text>

                <Heading size="small">Troubleshooting</Heading>
                <Text>
                  <Strong>No PRs?</Strong> Check the Jira–Bitbucket integration,
                  Jira development links, and current user's Teamwork Graph
                  access. For new PRs, check connector event delivery.
                </Text>
                <Text>
                  <Strong>No changed files?</Strong> Check connector repository
                  permissions and access.
                </Text>
                <Text>
                  <Strong>No Jira associations?</Strong> Check issue keys and
                  Jira development links.
                </Text>
                <Text>
                  <Strong>Sync error?</Strong> Review the displayed error, then
                  resume the collection or retry failed items.
                </Text>

                <Text>
                  <Strong>How it fits together:</Strong> Jira's native
                  integration and Teamwork Graph discover linked development
                  activity; the custom connector fetches Bitbucket PR details
                  and changed files; Contribution Explorer brings that data
                  together.
                </Text>
              </Stack>
            )}
          </Stack>
        </Box>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(<App />);
