import { recoverLinkedPage } from './linked-page.js';
import api, { route } from '@forge/api';

const PULL_REQUEST_FIELDS = `
  ... on ExternalPullRequest {
    id
    pullRequestId
    repositoryId
    title
    status
    displayId
    url
    createdAt
    author {
      ... on AtlassianUser {
        id
        name
      }
      ... on ThirdPartyUser {
        id
        name
      }
    }
    reviewers {
      approvalStatus
      user {
        ... on AtlassianUser {
          id
          name
        }
        ... on ThirdPartyUser {
          id
          name
        }
      }
    }
  }
`;

async function requestTeamworkGraph(query, variables, label) {
  const response = await api.asUser().requestTeamworkGraph(query, variables);

  if (!response.ok) {
    throw new Error(`Teamwork Graph returned ${response.status} while ${label}.`);
  }

  const result = await response.json();
  const linked = recoverLinkedPage(result);
  if (linked) return { jiraWorkItemLinkedExternalPullRequests: linked };
  if (result.errors?.length) {
    throw new Error(
      `Teamwork Graph failed while ${label}: ` +
      result.errors.map(error => error.message).join(', ')
    );
  }

  return result.data;
}

export async function fetchProjectIssuePage(context, after = null, first = 10) {
  // Use Jira's development index to avoid one Graph call per unrelated ticket.
  // Both transports enforce the current viewer's permissions.
  const projectId = String(context.extension.project.id);
  if (!/^\d+$/.test(projectId)) throw new Error('Missing Jira project ID.');
  const body = {
    jql: 'project = ' + projectId + ' AND development[pullrequests].all > 0 ORDER BY updated DESC',
    fields: ['summary'], maxResults: first
  };
  if (after) body.nextPageToken = after;
  const response = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  if (!response.ok) throw new Error('Jira development search returned ' + response.status);
  const { issues, nextPageToken } = await response.json();
  return {
    edges: issues.map(issue => ({ node: {
      id: 'ari:cloud:jira:' + context.cloudId + ':issue/' + issue.id,
      key: issue.key, summary: issue.fields.summary
    } })),
    pageInfo: { hasNextPage: Boolean(nextPageToken), endCursor: nextPageToken || null }
  };
}

export async function fetchIssueArtifactsPage(issueId, after = null, first = 25) {
  const query = `
    query contribution_issue_artifacts(
      $id: ID!
      $first: Int!
      $after: String
    ) {
      jiraWorkItemLinkedExternalPullRequests(
        id: $id
        first: $first
        after: $after
      ) {
        edges {
          node {
            __typename
            ${PULL_REQUEST_FIELDS}
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  `;

  const data = await requestTeamworkGraph(
    query,
    { id: issueId, first, after },
    'fetching linked pull requests'
  );

  return data.jiraWorkItemLinkedExternalPullRequests;
}
