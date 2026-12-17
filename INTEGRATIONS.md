# Team Friction Radar

This local Forge UI Kit implementation adds source discovery to Team Friction Radar.
It does not infer outcomes, persist content or rank people. All requests use
the signed-in viewer through Forge Bridge.

## Confluence

Jira is required. Confluence is optional and must be connected on the same site
for search. Once a site admin has approved the updated installation, check
Connected apps in Atlassian Administration and connect Confluence to this app.
Give the test viewer access to a sample page. In Jira, open Apps → Team Friction
Radar or open Seen before on an issue. Edit the suggested terms and search.
All displayed words must match. Results show up to eight pages by last update.
They may include recent or unrelated pages. Verify conclusions in the linked page.
Repeat with a viewer who cannot access the sample. It should disappear.

## Teamwork Graph setup

1. Use a test organization with a connected code provider that syncs pull
   requests to Teamwork Graph. Choose a pull request whose description
   explicitly links to a Jira issue. Verify the viewer can open both sources.
   A commit referencing the issue key alone may not produce this relationship.
2. As an app contributor, open [Query Builder](https://teamwork-graph.atlassian.com/query-builder).
   Select the test site and validate this traversal. Set the parameter named
   `id` to `ari:cloud:jira:<cloudId>:issue/<numericIssueId>`. Use the site's
   cloud ID and the issue's numeric REST ID, not its display key.

   ```cypher
   MATCH (pr:ExternalPullRequest)-[:content_entity_links_entity]->(issue:JiraWorkItem {ari: $id})
   RETURN collect(distinct pr) AS requests
   ```

3. Confirm the expected PR appears. Check the connector, link direction,
   viewer access and both graph scopes if results are empty. This traversal
   only covers links indexed from a PR to an issue. It is not a repository inventory.
4. Register the query against Forge app `e754a280-98a5-474d-bb8c-6d41f6e760c8`.
   Copy the saved queryKey into the empty string in
   `src/frontend/main-ui-kit/graph.js`. Never put API tokens there.
   Allow a minute for propagation. Validate the GraphQL selection in graph.js
   against your site's GraphiQL schema, especially User.displayName.
5. After an authorized development deployment and installation upgrade,
   open the Jira project → Code contributions → Load project work. Search by
   Jira component or key. Select the issue and compare author and review
   decisions with the linked PR. Pending reviewers are intentionally omitted.
   Test an unlinked issue and a restricted viewer as well.

## Validation and release

Use Node 24. Run `node --test evidence.test.mjs` and `forge lint` from this folder.
The tests use synthetic responses. No live query has been registered or tested.
The new permissions require a major version approval. Multi-app compatibility
cannot be reverted to single-app while installations exist. Review this before
any deployment. The previous Jira installation does not include these changes.

[Graph registration guide](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)
and [Forge multi-app migration](https://developer.atlassian.com/platform/forge/migrating-a-forge-app-to-support-multiple-atlassian-apps/).
