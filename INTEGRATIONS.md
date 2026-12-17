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

## Automatic matches

Radar searches visible Confluence page titles for each finding. It compares
words from individual issue summaries and displays up to three matches with
the issue key and matching terms. A title match suggests a related source.
Check the page before drawing conclusions about earlier decisions.

## Teamwork Graph

The project page uses Atlassian's [curated query](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/)
jiraWorkItemLinkedExternalPullRequests. No saved query key is needed.
Connect a code provider that syncs pull requests to Teamwork Graph. Check
that the viewer can open both an issue and a linked pull request. In Code
contributions, load project work and select that issue. Verify the author
and completed review decisions against the source. Only the first 25 linked
pull requests are requested. Check an unlinked issue and a restricted viewer too.

## Validation

Run node --test evidence.test.mjs, npm run lint and forge lint from this folder.
The automated tests use synthetic responses. Live verification needs the
app's Forge contributor access and installation on a test site.
