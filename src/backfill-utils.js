export function hasReusablePullRequestEnrichment(stored) {
  return Boolean(
    stored?.diffstatStatus === 'complete' &&
    stored.canonicalUrl &&
    stored.authorProfileUrl &&
    stored.authorDisplayName &&
    stored.authorProfileLookupComplete === true
  );
}
