// Atlassian maintains this traversal. The alias keeps the UI independent
// of the field name, and the issue ARI is always passed as a variable.
export const query = `
  query Radar_LinkedPullRequests($id: ID!) {
    requests: jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
      edges {
        node {
          ... on ExternalPullRequest {
            title
            displayName
            url
            author { displayName }
            reviewers { approvalStatus user { displayName } }
          }
        }
      }
      pageInfo { hasNextPage }
    }
  }
`;
