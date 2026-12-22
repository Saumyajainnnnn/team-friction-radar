# Team Friction Radar

Team Friction Radar is an Atlassian Forge platform for spotting recurring delivery friction, forecasting blocker delays, exploring Jira-linked Bitbucket activity, and surfacing evidence from earlier work. It pairs a Jira & Confluence Forge app with a lightweight Bitbucket connector to turn scattered Jira, Confluence, and pull request signals into actionable, read-only insights—without claiming to measure individual performance or automatically assign code ownership.

---

## Key Features

### Delivery Friction & Forecasting
- **Team Friction Radar (Jira → Apps → Team Friction Radar)**: Scans up to 100 recent Jira issues (updated in the last 90 days) for recurring patterns—cross-project blockers, waiting-label bottlenecks (`needs-approval`, `needs-decision`, `needs-info`), and reopened items—reporting patterns when at least two distinct issues match.
- **Blocker Forecast**: Compares how long currently waiting items have been blocked against past resolved waits to warn before work misses its deadline.
- **Friction Trend**: Tracks an 8-week weekly trend of held-up work so teams can see whether delivery friction is improving, worsening, or holding steady.
- **User-Triggered Reminders**: Lets viewers post a reminder comment directly on a relevant Jira issue from any finding (never automatic).

### Contribution Visibility
- **Contribution Explorer (Jira Project Page)**: Pages through the project's Jira work items, queries **Atlassian Teamwork Graph** for linked pull requests, and enriches them with Bitbucket diffstats:
  - **Contribution Landscape**: Shows all code areas touched across linked PRs, with file counts, PR activity bars, contributors, and `+`/`-` line counts.
  - **Contributor Spotlight**: Summarizes authored PRs, assigned reviews, approvals, code areas, and Bitbucket profile links (when Bitbucket provides a usable HTTPS `bitbucket.org` profile URL).
  - **Pull Request Explorer**: Searchable, filterable, and expandable PR table with canonical Bitbucket PR links, Jira issue links, reviewer statuses, and per-file diffstats.
  - **Resumable Synchronization**: Tracks backfill progress, processed/total and failed counts, and supports refresh, resume, and retry-failed actions.
- **Code Contributions (Embedded in Contribution Explorer)**: Per-issue quick lookup that loads up to 100 recent project work items and queries the curated Teamwork Graph connection `jiraWorkItemLinkedExternalPullRequests` for up to 25 linked PRs and recorded review decisions.

### Institutional Memory & AI Assistance
- **Seen Before in Confluence (Jira Issue Panel)**: Suggests up to six editable search terms from the Jira issue summary and returns up to eight recently updated Confluence pages matching all terms.
- **Org Déjà Vu (Jira Issue Panel, Confluence Byline & Global Page)**: Searches accessible Jira issues and Confluence pages by topic phrase, issue key, or page ID—broadening to keyword fallback when exact matches are empty—and summarizes up to three related results with source links and evidence via Rovo.
- **Friction Radar Rovo Agent**: Explains Friction Radar findings and surfaces related historical evidence when available.

---

## Tech Stack

### Frontend
- **Atlassian UI Kit (`@forge/react` & `@forge/bridge`)**: Native Jira and Confluence UI components, charts, dynamic tables, and frontend bridge invocations.
- **React 18**: Component state, memoized aggregations, and responsive layouts.

### Backend & Storage
- **Atlassian Forge Runtime (`nodejs26.x` / Forge Functions & Resolvers)**: Server-side Jira, Confluence, Teamwork Graph, and Bitbucket API integrations.
- **Forge Key-Value Storage (`@forge/kvs`)**: Resumable backfill job state, distributed locks, PR diffstat caching, and issue-link indexes.
- **Authenticated Webtriggers**: HMAC/Bearer-authenticated (`timingSafeEqual`) JSON callbacks between the Jira app and Bitbucket connector.

### Graph & AI
- **Atlassian Teamwork Graph (`@forge/teamwork-graph`)**: Relationship and development-artifact discovery linking Jira work items to external pull requests and optional private Org Déjà Vu analysis records.
- **Atlassian Rovo**: Agent actions for Friction Radar explanations and Org Déjà Vu cross-product search.

---

## How the Two Apps Work Together

```text
Jira project
  -> Jira app asks Teamwork Graph for project work items and linked PR artifacts
  -> Jira app sends discovered PR identities to the Bitbucket connector
  -> Connector reads PR metadata and diffstats from Bitbucket REST API
  -> Connector posts results to the Jira app's authenticated receiver
  -> Jira app stores enrichment in Forge KVS and renders Contribution Explorer
```

Teamwork Graph is the relationship/discovery layer (running as the current Jira user); Bitbucket's REST API is the PR-enrichment layer (running under the connector's Bitbucket workspace installation).

---

## Getting Started

### Requirements & Access
- An Atlassian Cloud site and **Forge CLI** access.
- **Jira app** installed on the Jira site; **Bitbucket connector** installed on the Bitbucket workspace containing the linked repositories.
- Jira/Atlassian development links must already associate PRs with Jira work items for the contribution views to discover them.
- Bitbucket connector requires `read:pullrequest:bitbucket` and `read:repository:bitbucket` scopes.
- **Confluence** and **Rovo** are optional, required only for Confluence history searches and Rovo agent features.

### Configure Backfill Callbacks

Create the webtriggers from their respective app roots after deploying/installing into the target environment:

```bash
# From bitbucket-connector/contribution-bitbucket-connector
forge webtrigger create --functionKey backfill-bitbucket-prs --environment development

# From the Jira app root
forge webtrigger create --functionKey receive-bitbucket-data --environment development
```

Set the encrypted Forge variables from each app root using the exact generated webtrigger URLs and the same strong shared secret:

```bash
# From the Jira app root
forge variables set --encrypt --environment development BITBUCKET_BACKFILL_WEBTRIGGER_URL
forge variables set --encrypt --environment development BITBUCKET_WEBHOOK_SECRET

# From bitbucket-connector/contribution-bitbucket-connector
forge variables set --encrypt --environment development JIRA_WEBTRIGGER_URL
forge variables set --encrypt --environment development BITBUCKET_WEBHOOK_SECRET
```

| App | Variable | Description |
| --- | --- | --- |
| Jira | `BITBUCKET_BACKFILL_WEBTRIGGER_URL` | Connector's `backfill-bitbucket-prs` webtrigger URL |
| Jira | `BITBUCKET_WEBHOOK_SECRET` | Shared secret for authenticating callbacks |
| Bitbucket connector | `JIRA_WEBTRIGGER_URL` | Jira app's `receive-bitbucket-data` webtrigger URL |
| Bitbucket connector | `BITBUCKET_WEBHOOK_SECRET` | The same shared secret |

Redeploy both apps after setting or changing these variables.

### Install & Deploy

Run every Forge command from the root of the corresponding app using the same environment:

```bash
# Jira app (repository root)
forge lint
forge deploy --non-interactive -e development
forge install --non-interactive --site <jira-site-url> --product Jira --environment development

# Bitbucket connector (connector app root)
cd bitbucket-connector/contribution-bitbucket-connector
forge lint
forge deploy --non-interactive -e development
forge install --non-interactive --site <bitbucket-workspace-url> --product Bitbucket --environment development
```

> Use `forge install --upgrade` only when scopes or permissions change; code-only changes only require `forge deploy`. For local debugging, run `forge tunnel` separately from whichever app root you are testing.

### Local Checks

From the repository root:

```bash
npm install
npm test
npm run lint
forge lint
```

From `bitbucket-connector/contribution-bitbucket-connector`:

```bash
node --check src/index.js
forge lint
```

---

## Important Limitations

- Results are limited to data visible to the current Jira/Confluence user and repositories accessible to the Bitbucket connector installation.
- Contribution Explorer reflects linked PR activity only—it is not a complete record of all work, a code-ownership report, or an individual performance metric.
- Assigned reviewers do not necessarily indicate a completed review or approval; the UI separates assigned reviews from recorded approvals.
- Suggested Confluence matches may be incomplete or unrelated—always follow source links to verify historical claims.
- Reminder comments and backfill actions are explicit user-triggered actions.

---

## Further Reading

- [Contribution Explorer implementation and operations](IMPLEMENTATION_OVERVIEW.md)
- [Integration and verification notes](INTEGRATIONS.md)
- [Atlassian Forge documentation](https://developer.atlassian.com/platform/forge/)
