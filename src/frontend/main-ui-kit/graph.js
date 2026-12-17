// Register the Cypher in INTEGRATIONS.md against this app. A query key identifies
// a saved traversal. It is not an API token or a permission grant.
export const queryKey = '';

export const query = `
  query Radar_LinkedPullRequests($queryKey: String!, $queryParams: CypherRequestParams) {
    customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
      edges {
        node {
          columns {
            key
            value {
              ... on CypherQueryResultListNode {
                nodes {
                  data {
                    ... on ExternalPullRequest {
                      displayName
                      url
                      author { displayName }
                      reviewers { approvalStatus user { displayName } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;
