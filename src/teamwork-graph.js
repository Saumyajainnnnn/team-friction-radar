import api from '@forge/api';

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
  if (result.errors?.length) {
    throw new Error(
      `Teamwork Graph failed while ${label}: ` +
      result.errors.map(error => error.message).join(', ')
    );
  }

  return result.data;
}

export async function fetchProjectIssuePage(context, after = null, first = 10) {
  const project = context.extension.project;
  const spaceAri = `ari:cloud:jira:${context.cloudId}:project/${project.id}`;
  const query = `
    query contribution_project_work_items(
      $spaceAri: ID!
      $first: Int!
      $after: String
    ) {
      jiraSpaceWorkItems(
        spaceAri: $spaceAri
        first: $first
        after: $after
      ) {
        edges {
          node {
            ... on JiraWorkItem {
              id
              key
              summary
            }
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
    { spaceAri, first, after },
    'fetching Jira work items'
  );

  return data.jiraSpaceWorkItems;
}

export async function fetchIssueArtifactsPage(issueId, after = null, first = 25) {
  const query = `
    query contribution_issue_artifacts(
      $id: ID!
      $first: Int!
      $after: String
    ) {
      jiraWorkItemDevelopmentArtifacts(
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
    'fetching Jira work item development artifacts'
  );

  return data.jiraWorkItemDevelopmentArtifacts;
}
