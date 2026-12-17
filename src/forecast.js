/*
 * forecast.js
 *
 * Blocker forecast: warn BEFORE waiting work slips.
 *
 * Steps:
 *   1. Learn: read items resolved in the last 180 days that once waited for
 *      an approval, a decision, information, or another project. Measure how
 *      long each wait lasted. Keep the lengths per kind of wait.
 *   2. Look: read open items that are waiting right now.
 *   3. Forecast: for each one, compare "days waited so far" and "usual wait"
 *      with the item's sprint end (or due date) and pick a risk level.
 *
 * All calls use .asUser(), so people only see items they are allowed to see,
 * and the read:jira-work scope the app already has is enough.
 * The math lives in forecastMath.js so it can be unit tested.
 */
import api, { route } from '@forge/api';
import {
  assess, daysBetween, explain, labelWait, linkAddedAt, RISK_ORDER,
} from './forecastMath';

// The waiting labels the Radar already understands, with a readable name
// for each kind of wait (used in the explanation sentence).
const WAIT_LABELS = {
  'api-approval': 'API approvals',
  'needs-approval': 'Approvals',
  'needs-decision': 'Decisions',
  'needs-info': 'Requests for information',
};
const LABEL_JQL = Object.keys(WAIT_LABELS).join(', ');

// Call Jira as the current user and return the parsed JSON.
async function jira(path, options) {
  const res = await api.asUser().requestJira(path, options);
  if (!res.ok) throw new Error(`Jira returned ${res.status}`);
  return res.json();
}

// Run a JQL search (the same endpoint the Radar already uses).
const search = (jql, fields, maxResults = 100) => jira(route`/rest/api/3/search/jql`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ jql, fields, expand: 'changelog', maxResults }),
}).then((r) => r.issues || []);

// The project key is the part of an item key before the dash: "PLAT-1" -> "PLAT".
const projectOf = (key) => key.split('-')[0];

// Open "is blocked by" links that point to ANOTHER project.
const crossProjectBlockers = (issue) => (issue.fields.issuelinks || [])
  .filter((l) => l.inwardIssue && l.type?.inward === 'is blocked by' &&
    projectOf(l.inwardIssue.key) !== projectOf(issue.key))
  .map((l) => l.inwardIssue);

/*
 * Find the Sprint field. Its id differs per site (often customfield_10020),
 * so we look it up by its type. Returns null on sites without Jira Software.
 */
async function sprintFieldId() {
  try {
    const fields = await jira(route`/rest/api/3/field`);
    return fields.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint')?.id || null;
  } catch {
    return null;
  }
}

// Step 1: how long did each kind of wait take in the past?
async function learnTypicalWaits() {
  const past = await search(
    `resolved >= -180d AND (labels in (${LABEL_JQL}) OR issueLinkType = "is blocked by") ORDER BY resolved DESC`,
    ['labels', 'issuelinks', 'created', 'resolutiondate'],
  );

  // history["label:api-approval"] = [9, 4, 12, ...] (days)
  // history["project:PLAT"]       = [...]           (days blocked by PLAT)
  const history = {};
  const add = (kind, days) => (history[kind] ||= []).push(days);

  // Label waits: label added -> label removed (or the item was resolved).
  for (const issue of past) {
    const histories = issue.changelog?.histories || [];
    for (const label of Object.keys(WAIT_LABELS)) {
      const touched = issue.fields.labels?.includes(label) || histories.some((h) => h.items.some(
        (i) => i.field === 'labels' && `${i.fromString} ${i.toString}`.includes(label)));
      if (!touched) continue;
      const wait = labelWait(histories, label, issue.fields.created, issue.fields.resolutiondate);
      if (wait.end) add(`label:${label}`, daysBetween(wait.start, wait.end));
    }
  }

  // Blocker waits: link added -> the blocking item was resolved.
  // The link data does not include the blocker's resolution date, so we
  // fetch those blockers in one extra search.
  const pairs = past.flatMap((issue) => crossProjectBlockers(issue).map((b) => ({ issue, blocker: b.key })));
  const keys = [...new Set(pairs.map((p) => p.blocker))].slice(0, 100);
  if (keys.length) {
    const blockers = await search(`key in (${keys.join(',')}) AND resolved is not EMPTY`, ['resolutiondate']);
    const resolvedAt = Object.fromEntries(blockers.map((b) => [b.key, b.fields.resolutiondate]));
    for (const { issue, blocker } of pairs) {
      if (!resolvedAt[blocker]) continue;
      const start = linkAddedAt(issue.changelog?.histories, blocker, issue.fields.created);
      add(`project:${projectOf(blocker)}`, daysBetween(start, resolvedAt[blocker]));
    }
  }
  return history;
}

// Pick the deadline: end of the active sprint if there is one, else due date.
function deadlineFor(fields, sprintField) {
  const sprints = sprintField ? fields[sprintField] || [] : [];
  const active = (Array.isArray(sprints) ? sprints : []).find((s) => s.state === 'active' && s.endDate);
  if (active) return { date: active.endDate.slice(0, 10), name: 'the sprint' };
  if (fields.duedate) return { date: fields.duedate, name: 'the due date' };
  return { date: null, name: null };
}

/*
 * Resolver entry point used by the Radar page.
 * Returns { rows: [...] } sorted from most to least urgent.
 */
export async function getForecast() {
  const now = new Date().toISOString();
  const [history, sprintField] = await Promise.all([learnTypicalWaits(), sprintFieldId()]);

  // Step 2: open items that are waiting right now.
  const fields = ['summary', 'labels', 'issuelinks', 'created', 'duedate'];
  if (sprintField) fields.push(sprintField);
  const open = await search(
    `statusCategory != Done AND (labels in (${LABEL_JQL}) OR issueLinkType = "is blocked by") ORDER BY updated DESC`,
    fields,
  );

  // Step 3: one row per (item, kind of wait).
  const rows = [];
  for (const issue of open) {
    const f = issue.fields;
    const histories = issue.changelog?.histories || [];
    const deadline = deadlineFor(f, sprintField);
    // kindName goes in the table; sentenceName starts the explanation sentence.
    const addRow = (kind, kindName, start, sentenceName = kindName) => {
      const waited = daysBetween(start, now);
      const result = assess({ waited, history: history[kind] || [], start, deadline: deadline.date, now });
      rows.push({
        key: issue.key,
        summary: f.summary,
        waitingFor: kindName,
        waited,
        typical: result.typical,
        expectedClear: result.expectedClear,
        deadline: deadline.date,
        risk: result.risk,
        explanation: explain(sentenceName, waited, result, deadline.name),
      });
    };

    for (const label of Object.keys(WAIT_LABELS)) {
      if (!f.labels?.includes(label)) continue;
      addRow(`label:${label}`, WAIT_LABELS[label], labelWait(histories, label, f.created).start);
    }
    for (const blocker of crossProjectBlockers(issue)) {
      if (blocker.fields?.status?.statusCategory?.key === 'done') continue;
      const project = projectOf(blocker.key);
      addRow(`project:${project}`, `Blocked by project ${project}`,
        linkAddedAt(histories, blocker.key, f.created), `Blockers from project ${project}`);
    }
  }

  rows.sort((a, b) => RISK_ORDER.indexOf(a.risk) - RISK_ORDER.indexOf(b.risk) || b.waited - a.waited);
  return { rows };
}
