import { contributions } from './evidence.js';

// Atlassian maintains this traversal. The alias keeps the UI independent
// of the field name, and the issue ARI is always passed as a variable.
export const query = `
  query Radar_LinkedPullRequests($id: ID!) {
    requests: jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
      edges {
        node {
          ... on ExternalPullRequest {
            title
            url
            author {
              ... on AtlassianUser { name }
              ... on ThirdPartyUser { name }
            }
            reviewers {
              approvalStatus
              user {
                ... on AtlassianUser { name }
                ... on ThirdPartyUser { name }
              }
            }
          }
        }
      }
      pageInfo { hasNextPage }
    }
  }
`;

// Only reuse rows already returned to this viewer by this project's resolver.
// The resolver can provide a canonical Bitbucket link and a verified author.
export async function lookupPullRequests(request, item, records) {
  const scanned = records.find(record => record.issue?.key === item.key);
  const visible = scanned?.pullRequests || [];
  const existing = contributions({ data: { requests: { edges: visible.map(node => ({ node })) } } });
  if (!scanned?.partial && existing.length && !visible.some(pr => !pr.url)) {
    return { rows: existing, message: 'Linked pull requests from the current project scan.' };
  }
  let result;
  let rows;
  try {
    result = await request(query, { id: item.value });
    rows = contributions(result);
  } catch (error) {
    if (!existing.length) {
      const detail = result?.errors?.map(e => e.message).join(' ') || error?.message || '';
      if (/rate limit|throttl|429/i.test(detail)) return { rows: [], message: 'Graph is rate limited. Retry in a minute.' };
      // An optional person field can null out an entire PR. Request just the
      // source links once for field errors, never for permission or rate errors.
      if (/non.null|null value|undefined field|cannot query field/i.test(detail)) {
        const links = await request(linksQuery, { id: item.value });
        const basic = contributions(links);
        return { rows: basic, message: 'Graph could not provide author or review details. Check Development on the Jira issue.' };
      }
      throw error;
    }
    return { rows: existing, message: 'Live lookup failed. Showing results from this project scan.' };
  }

  const connection = result.data.requests;
  const partial = result.errors?.length || connection.edges.some(edge => !/^https:\/\/[^/\s]+\//i.test(edge?.node?.url || ''));
  const messages = [];
  if (connection.pageInfo?.hasNextPage) messages.push('The live lookup covers the first 25 pull requests.');
  if (partial) messages.push('Some details are unavailable. Check Development on the linked work item.');
  const byUrl = new Map(existing.map(row => [row.url, row]));
  rows = rows.map(row => {
    const previous = byUrl.get(row.url);
    byUrl.delete(row.url);
    if (previous && row.author === 'Author unavailable') return { ...row, author: previous.author };
    return row;
  });
  if (partial && byUrl.size) {
    rows.push(...byUrl.values());
    messages.push('Includes results from this project scan.');
  }
  if (!rows.length && !partial) messages.push('No visible linked pull requests.');
  return { rows, message: messages.join(' ') };
}

// The Development field can be a serialized Jira wrapper around cached JSON.
// Ignore the wrapper rather than evaluating it, and only display verified counts.
export function developmentSummary(value) {
  try {
    const marker = typeof value === 'string' ? value.indexOf('json=') : -1;
    const data = typeof value !== 'string' ? value : JSON.parse(
      marker < 0 ? value : value.slice(marker + 5, value.lastIndexOf('}'))
    );
    const overall = data?.cachedValue?.summary?.pullrequest?.overall;
    if (!Number.isSafeInteger(overall?.count) || overall.count < 1) return '';
    const state = ['OPEN', 'MERGED', 'DECLINED'].includes(overall.state) &&
      overall.stateCount === overall.count ? overall.state.toLowerCase() + ' ' : '';
    return 'Jira cached summary: ' + overall.count + ' ' + state +
      (overall.count === 1 ? 'pull request.' : 'pull requests.');
  } catch {
    return '';
  }
}

const linksQuery = `query Radar_PullRequestLinks($id: ID!) {
  requests: jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges { node { ... on ExternalPullRequest { title url } } }
  }
}`;
