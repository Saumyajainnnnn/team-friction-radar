// Allow only the known missing-node response to become an incomplete page.
// Keep permission failures, throttling and invalid queries retryable.
export function recoverLinkedPage(result) {
  const page = result.data?.jiraWorkItemLinkedExternalPullRequests;
  if (!result.errors?.length) return page;
  const missing = result.errors.every(({path, message}) =>
    (/^jiraWorkItemLinkedExternalPullRequests\.edges\.\d+\.node$/.test(path?.join?.('.')) ||
     /\/jiraWorkItemLinkedExternalPullRequests\/edges\[\d+\]\/node'/.test(message)) &&
    /non.null|null value/i.test(message));
  if (!missing && !page?.edges?.some(edge => edge?.node?.id)) return null;
  return {
    edges: (page?.edges || []).filter(edge => edge?.node?.id),
    pageInfo: page?.pageInfo || { hasNextPage: false },
    incomplete: true
  };
}
