/*
 * trend.js
 *
 * "Friction trend & cost" for the Radar page:
 *   - Trend: are we getting better or worse? (last 8 weeks)
 *   - Cost:  how many team-days is friction costing right now, and which
 *            cause is the most expensive?
 *
 * Instead of saving snapshots every week, we REBUILD the past from Jira's
 * own change history (the changelog). That means:
 *   - the chart has real data the first time anyone opens the page,
 *   - no storage and no new permissions are needed,
 *   - every call runs .asUser(), so people only count items they can see.
 *
 * The math lives in trendMath.js (unit tested); helpers for label and link
 * dates are shared with the Blocker forecast (forecastMath.js).
 */
import api, { route } from '@forge/api';
import { labelWait, linkAddedAt } from './forecastMath';
import { currentCost, trendSummary, weeklyTrend } from './trendMath';

// Same waiting labels the Radar already understands.
const WAIT_LABELS = {
  'api-approval': 'Waiting for API approval',
  'needs-approval': 'Waiting for an approval',
  'needs-decision': 'Waiting for a decision',
  'needs-info': 'Waiting for information',
};

async function jira(path, options) {
  const res = await api.asUser().requestJira(path, options);
  if (!res.ok) throw new Error(`Jira returned ${res.status}`);
  return res.json();
}

const search = (jql, fields, expand) => jira(route`/rest/api/3/search/jql`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jql, fields, ...(expand ? { expand } : {}), maxResults: 100 }),
}).then((r) => r.issues || []);

const projectOf = (key) => key.split('-')[0];
const byDate = (a, b) => Date.parse(a.created) - Date.parse(b.created);

/*
 * Turn Jira items into episodes (see trendMath.js):
 *   - waiting labels:  label added -> label removed / item resolved / still open
 *   - blocked by another project: link added -> blocker resolved / still open
 *   - reopened: moved out of Done -> back in Done / still open
 */
async function collectEpisodes() {
  const statuses = await jira(route`/rest/api/3/status`);
  const doneIds = new Set(statuses.filter((s) => s.statusCategory.key === 'done').map((s) => s.id));

  // Same window as the Radar scan: items touched in the last 90 days.
  const issues = await search('updated >= -90d ORDER BY updated DESC',
    ['labels', 'issuelinks', 'created', 'resolutiondate'], 'changelog');

  const episodes = [];
  const blockedPairs = [];

  for (const issue of issues) {
    const f = issue.fields;
    const histories = [...(issue.changelog?.histories || [])].sort(byDate);

    // 1. Waiting labels.
    for (const [label, cause] of Object.entries(WAIT_LABELS)) {
      const touched = f.labels?.includes(label) || histories.some((h) => h.items.some(
        (i) => i.field === 'labels' && `${i.fromString} ${i.toString}`.includes(label)));
      if (!touched) continue;
      const wait = labelWait(histories, label, f.created, f.resolutiondate || null);
      // Without an end date the label must still be there, else we cannot tell.
      if (!wait.end && !f.labels?.includes(label)) continue;
      episodes.push({ key: issue.key, cause, start: wait.start, end: wait.end });
    }

    // 2. Blocked by an item in another project (end date fetched below).
    for (const link of f.issuelinks || []) {
      const blocker = link.inwardIssue;
      if (!blocker || link.type?.inward !== 'is blocked by') continue;
      if (projectOf(blocker.key) === projectOf(issue.key)) continue;
      blockedPairs.push({ issue, blocker: blocker.key, start: linkAddedAt(histories, blocker.key, f.created) });
    }

    // 3. Reopened: each move out of Done starts an episode that ends at the
    //    next move back into Done.
    let reopenedAt = null;
    for (const h of histories) {
      for (const i of h.items) {
        if (i.field !== 'status') continue;
        if (doneIds.has(i.from) && !doneIds.has(i.to) && !reopenedAt) reopenedAt = h.created;
        else if (!doneIds.has(i.from) && doneIds.has(i.to) && reopenedAt) {
          episodes.push({ key: issue.key, cause: 'Reopened work', start: reopenedAt, end: h.created });
          reopenedAt = null;
        }
      }
    }
    if (reopenedAt) episodes.push({ key: issue.key, cause: 'Reopened work', start: reopenedAt, end: null });
  }

  // When were the blockers resolved? One extra search for all of them.
  const keys = [...new Set(blockedPairs.map((p) => p.blocker))].slice(0, 100);
  const resolvedAt = {};
  if (keys.length) {
    for (const b of await search(`key in (${keys.join(',')})`, ['resolutiondate'])) {
      resolvedAt[b.key] = b.fields.resolutiondate || null;
    }
  }
  for (const { issue, blocker, start } of blockedPairs) {
    // The wait ends when the blocker is resolved, or when the blocked item
    // itself was resolved, whichever came first.
    const ends = [resolvedAt[blocker], issue.fields.resolutiondate].filter(Boolean).sort();
    episodes.push({ key: issue.key, cause: `Blocked by ${blocker}`, start, end: ends[0] || null });
  }
  return episodes;
}

/*
 * Resolver entry point used by the Radar page.
 * Returns { weeks, summary, total, causes }.
 */
export async function getTrendCost() {
  const now = new Date().toISOString();
  const episodes = await collectEpisodes();
  const weeks = weeklyTrend(episodes, now, 8);
  const { total, causes } = currentCost(episodes, now);
  return { weeks, summary: trendSummary(weeks), total, causes: causes.slice(0, 5) };
}
