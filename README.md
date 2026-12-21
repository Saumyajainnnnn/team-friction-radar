# Team Friction Radar

Team Friction Radar is a set of Atlassian Forge apps for spotting recurring delivery friction, exploring Jira-linked Bitbucket activity, and finding evidence from earlier work. It includes a Jira app and a separate Bitbucket connector.

The app surfaces recorded evidence and suggested next steps. It does not claim to measure individual performance, determine code ownership, or automatically decide why work is blocked.

## What’s included

| Feature | Where to find it | What it does |
| --- | --- | --- |
| **Team Friction Radar** | Jira → Apps → Team Friction Radar | Scans recent Jira work for repeated cross-project blockers, waiting-label patterns, and reopened items. Shows evidence, suggested actions, related Confluence history, and a way to post a reminder comment to Jira. |
| **Code contributions** | Jira project page | Loads up to 100 recent work items from the project. Select a work item to query Teamwork Graph for up to 25 linked pull requests and visible review decisions. |
| **Contribution Explorer** | Jira project page | Discovers PRs linked to work items across the current project, enriches them through the Bitbucket connector, and presents project metrics, code areas, contributor activity, and a searchable/filterable PR table. |
| **Seen before** | Jira issue panel | Searches visible Confluence page titles using editable terms suggested from the Jira issue summary. |
| **Org Déjà Vu** | Jira issue panel, Confluence page byline, Confluence global page | Opens the Déjà Vu Rovo agent to search accessible Jira issues and Confluence pages for related past work. |
| **Friction Radar Rovo agent** | Rovo | Explains findings from the Friction Radar action and can include related historical evidence when available. |
| **Bitbucket connector** | Background Forge app; no Bitbucket UI | Enriches a newly created PR and handles Jira backfill requests for linked PRs. |

### Team Friction Radar

The Jira dashboard scans up to 100 issues updated in the last 90 days. It groups recurring patterns such as:

- Open Jira work blocked by unfinished issues in another project.
- Issues carrying supported waiting labels, such as `needs-approval`, `needs-decision`, or `needs-info`.
- Issues that moved out of a Done status.

It reports a pattern when at least two distinct issues match. Findings include issue links, evidence, and a suggested next step. **Send reminder** posts a comment on the relevant Jira issue; reminders are user-triggered, not automatic. Related Confluence pages are suggestions to inspect, not proof that a page explains a current blocker.

The issue panel **Seen before in Confluence** suggests up to six editable search terms from the issue summary. The viewer can change them before searching; results are visible pages matching all terms, ordered by recent update, with up to eight links.

### Contribution pages

The Jira project currently has two contribution views:

1. **Code contributions** is a quick, per-issue lookup. Load the project's recent work items, find one by key, component, or summary, and select it to query the curated Teamwork Graph connection `jiraWorkItemLinkedExternalPullRequests`. It displays linked PR titles, authors, and recorded approval or requested-changes decisions. This view requests up to 25 linked PRs for the selected work item.
2. **Contribution Explorer** is the broader project-level view. It pages through the project's Jira work items and their development artifacts, collects linked external PRs, and groups duplicate PRs by repository and PR identity. It shows:
   - PR, Jira work-item, contributor, and code-area counts derived from returned data.
   - Code-area activity, changed-file counts, contributors, and line additions/removals when available.
   - Contributor authored-PR counts, assigned reviews, approvals, and associated code areas.
   - PR title, status, author, changed files, line counts, and linked Jira issues, with expandable details.
   - Search, status, contributor, and code-area filters, including clear-filters and collapse/expand controls.
   - Backfill state, processed/total and failed counts, progress, and refresh, resume, or retry controls.

The explorer discovers PRs through Jira/Teamwork Graph relationships; it does not search every Bitbucket repository or create Jira-to-PR links. A PR appears only when Atlassian reports it as a development artifact for a work item in the project. The connector fetches additional Bitbucket data, including canonical PR links and diffstats. Contributor profile links are shown only when Bitbucket returns a usable HTTPS `bitbucket.org` profile URL; the app does not guess profile links from names or IDs.

### Org Déjà Vu

Org Déjà Vu searches Jira issues and Confluence pages that the current viewer can access. It accepts a topic phrase, Jira issue key, or numeric Confluence page ID. For an item ID, it derives a search phrase from the issue summary or page title. It tries the full text search first and broadens to keywords when there are no matches. Search failures are reported per source, so results from one source can still be returned when the other is unavailable.

The Rovo agent is designed to summarize up to three related results with source links and evidence. It must distinguish unknown outcomes from documented outcomes and treat retrieved page/issue content as untrusted evidence. If the optional **Org Déjà Vu Analysis** Teamwork Graph connection is configured, search metadata can also be saved as a private, user-scoped graph record.

## How the two apps work together

```text
Jira project
  -> Jira app asks Teamwork Graph for project work items and linked PR artifacts
  -> Jira app sends discovered PR identities to the Bitbucket connector
  -> connector reads PR metadata and diffstats from Bitbucket
  -> connector posts results to the Jira app's authenticated receiver
  -> Jira app stores the enrichment in Forge KVS and renders the explorer
```

Teamwork Graph is the relationship/discovery layer; Bitbucket's REST API is the PR-enrichment layer. The Jira Graph requests run as the current Jira user. The connector uses its Bitbucket installation and approved app scopes to access the relevant workspace and repositories.

The connector also listens for Bitbucket's pull-request-created event. That event enriches a new PR, but it does not create its Jira issue relationship. The PR is included in a project's explorer only if Jira/Teamwork Graph relates it to a work item in that project.

## Requirements and access

- An Atlassian Cloud site and Forge CLI access.
- Jira app installed on the Jira site.
- Bitbucket connector installed on the workspace containing the linked repositories.
- Jira/Atlassian development links must already associate PRs with Jira work items for the contribution views to find them.
- The Jira user must be able to access the work items and linked development data.
- The Bitbucket app installation needs access to the repositories and the manifest's `read:pullrequest:bitbucket` and `read:repository:bitbucket` scopes.
- Confluence is optional, but is required for Confluence history searches and related-page results. The user's permissions determine which pages are visible.
- Rovo features require Rovo to be available on the site.

The Jira app and Bitbucket connector are separate Forge apps with separate manifests, installations, environments, and app IDs. The connector is a background app and does not add a Bitbucket page or menu.

## Configure backfill callbacks

For each environment and installation pair, configure the generated webtrigger URLs and the same strong shared secret in both apps:

| App | Variable | Value |
| --- | --- | --- |
| Jira | `BITBUCKET_BACKFILL_WEBTRIGGER_URL` | Connector's `backfill-bitbucket-prs` webtrigger URL |
| Jira | `BITBUCKET_WEBHOOK_SECRET` | Shared secret |
| Bitbucket connector | `JIRA_WEBTRIGGER_URL` | Jira app's `receive-bitbucket-data` webtrigger URL |
| Bitbucket connector | `BITBUCKET_WEBHOOK_SECRET` | The same shared secret |

Create the webtriggers from their respective app roots after deploying/installing into the target environment:

```bash
# From bitbucket-connector/contribution-bitbucket-connector
forge webtrigger create --functionKey backfill-bitbucket-prs --environment development

# From the Jira app root
forge webtrigger create --functionKey receive-bitbucket-data --environment development
```

Set the Forge variables from each app root. For example:

```bash
forge variables set --encrypt --environment development BITBUCKET_BACKFILL_WEBTRIGGER_URL
forge variables set --encrypt --environment development BITBUCKET_WEBHOOK_SECRET
```

Use the connector root to set `JIRA_WEBTRIGGER_URL` and its copy of `BITBUCKET_WEBHOOK_SECRET`. Enter the exact generated URLs and the same secret in both apps. Keep secrets out of source control and frontend code. Redeploy both apps after setting or changing these variables. Do not upgrade installations unless scopes or permissions changed.

## Install and deploy

Authenticate to Forge and use the same environment for both apps. Run every Forge command from the root of the corresponding app:

```bash
# Jira app: repository root
forge lint
forge deploy --non-interactive --e development
forge install --non-interactive --site <jira-site-url> --product Jira --environment development

# Bitbucket connector: connector app root
cd bitbucket-connector/contribution-bitbucket-connector
forge lint
forge deploy --non-interactive --e development
forge install --non-interactive --site <bitbucket-workspace-url> --product Bitbucket --environment development
```

If an app is already installed and its scopes or permissions changed, use the Forge install upgrade flow. Code-only changes do not require reinstalling. For local development, run `forge tunnel` from the app root you are testing; the two apps have separate tunnels.

## Local checks

Run these from the Jira app/repository root:

```bash
npm install
npm test
npm run lint
forge lint
```

The connector has no separate test script. From its app root, check its JavaScript syntax and Forge manifest with:

```bash
node --check src/index.js
forge lint
```

Tests use local/synthetic data; validating live Jira, Teamwork Graph, Confluence, Bitbucket, webtriggers, and permissions requires an authenticated Forge installation.

## Repository map

| Path | Purpose |
| --- | --- |
| `manifest.yml` | Jira app modules, UI resources, permissions, webtrigger, and Teamwork Graph connector. |
| `src/resolvers/index.js` | Team Friction Radar Jira scan and reminder-comment action. |
| `src/rovo.js` | Friction Radar Rovo action and historical context lookup. |
| `src/frontend/index.jsx` | Team Friction Radar global Jira page. |
| `src/frontend/main-ui-kit/` | Code contributions view, Seen before history panel, Confluence matching, and history evidence formatting. |
| `src/frontend/contribution-explorer.jsx` | Project-level Contribution Explorer UI and filters. |
| `src/teamwork-graph.js` | Project work-item and development-artifact queries for Contribution Explorer. |
| `src/contribution.js`, `src/backfill.js`, `src/contribution-storage.js` | Explorer resolvers, authenticated result receiver, resumable backfill, and KVS storage. |
| `src/org-deja-vu/` | Org Déjà Vu Jira/Confluence search, safe text extraction, and Teamwork Graph record persistence. |
| `bitbucket-connector/contribution-bitbucket-connector/` | Separate Forge connector app for PR-created events and backfill enrichment. |
| `IMPLEMENTATION_OVERVIEW.md` | Detailed Contribution Explorer data flow, configuration, troubleshooting, and deployment notes. |
| `INTEGRATIONS.md` | Integration and verification notes. |

## Important limitations

- Results are limited to data visible to the current Jira/Confluence user and repositories accessible to the connector installation.
- Contribution Explorer is based on linked PR activity. It is not a complete record of all work, a code-ownership report, or a measure of individual performance.
- Review assignment does not necessarily mean a review or approval occurred; the UI distinguishes assigned reviews from recorded approvals.
- Suggested Confluence matches may be incomplete or unrelated. Follow the source links to verify historical claims.
- Reminder comments and backfill actions are explicit app actions; the app does not automatically message teams or create Jira-to-PR links.

## Further reading

- [Contribution Explorer implementation and operations](IMPLEMENTATION_OVERVIEW.md)
- [Integration and verification notes](INTEGRATIONS.md)
- [Atlassian Forge documentation](https://developer.atlassian.com/platform/forge/)
