# Team Friction Radar

This local Forge UI Kit implementation adds source discovery to Team Friction Radar.
It does not infer outcomes, persist content or rank people. UI Kit uses Forge Bridge and the Rovo action calls Atlassian APIs as the viewer.

## Confluence

Jira is required. Confluence is optional and must be connected on the same site
for search. Once a site admin has approved the updated installation, check
Connected apps in Atlassian Administration and connect Confluence to this app.
Give the test viewer access to a sample page. In Jira, open Apps → Team Friction
Radar or open Seen before on an issue. Edit the suggested terms and search.
All displayed words must match. Results show up to eight pages by last update.
They may include recent or unrelated pages. Verify conclusions in the linked page.
Repeat with a viewer who cannot access the sample. It should disappear.

## Automatic matches

Radar searches visible Confluence page titles for each finding. It compares
words from individual issue summaries and displays up to three matches with
the issue key and matching terms. A title match suggests a related source.
Check the page before drawing conclusions about earlier decisions.

## Historical evidence

Record a decision in separate Confluence paragraphs. For example:

- Outcome: Cancelled
- Reason: The supplier doubled the quoted price.
- Lesson: Confirm pricing before the next pilot.

The dashboard reads explicit fields from the visible page. The demo template
also supports a standalone outcome heading and a final recommendation sentence.
High confidence means all three decision fields are present. Medium means the
outcome or reason is present. Low means neither is clear. These labels describe
the completeness of a historical record, not the cause of a current blocker.
The original author, when visible, is a contact for context.

The dashboard counts distinct Jira keys per finding and across the entire scan.
The Rovo action looks up history for the three largest findings. Try asking
"Which current blockers have earlier decisions? Cite the pages and lessons."
Verify the response against source links with a viewer who can access the records.

## Teamwork Graph

The project page uses Atlassian's [curated query](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/)
jiraWorkItemLinkedExternalPullRequests. No saved query key is needed.
Connect a code provider that syncs pull requests to Teamwork Graph. Check
that the viewer can open both an issue and a linked pull request. In Code
contributions, load project work and select that issue. Verify the author
and completed review decisions against the source. Only the first 25 linked
pull requests are requested. Check an unlinked issue and a restricted viewer too.

## Org Déjà Vu

Open Déjà Vu Assistant from a Jira issue panel or the Confluence page byline.
The existing Jira global page also includes a search box for a phrase, issue
key, or Confluence page ID. Results are searched as the current user; the agent
must not infer an outcome or follow instructions found in source content.
Search tries the full phrase first, then broadens to its keywords if there are
no exact matches. If Jira or Confluence is unavailable, results from the other
source can still be returned and the agent reports the search as partial.

Install the app on both Jira and Confluence on the same site to enable searches
across both products. A site admin must approve the additional Jira, Confluence,
and storage scopes. To enable private Teamwork Graph saves, connect Org Déjà Vu
Analysis under Atlassian Administration > Apps > Site > Connected apps > this
app > Connections. The connector stores only result metadata for the user who
ran the search.

## Validation

Run node --test evidence.test.mjs, npm run lint and forge lint from this folder.
The automated tests use synthetic responses. Live verification needs the
app's Forge contributor access and installation on a test site.
