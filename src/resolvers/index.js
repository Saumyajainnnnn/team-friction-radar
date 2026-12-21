import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { getForecast } from '../forecast';
import { getTrend } from '../trend';
import { run as assessRisk } from '../risk';

const resolver = new Resolver();
const MIN_WAIT_DAYS = 0; // testing value; set to 2 before submitting

const WAITING = {
  'api-approval': ['API approval', 'Name one approver and agree a decision date.'],
  'needs-approval': ['an approval', 'Confirm who can approve and ask for a date.'],
  'needs-decision': ['a decision', 'Pick one decision owner and record the outcome.'],
  'needs-info': ['information', 'Ask the owning team for the missing details.'],
};

async function jira(path, options) {
  const res = await api.asUser().requestJira(path, options);
  if (!res.ok) throw new Error(`Jira returned ${res.status}`);
  return res.json();
}

const post = (path, body) =>
  jira(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

const words = (v) => String(v || '').toLowerCase().split(' ');

function waitingDays(histories, label, created) {
  const added = histories
    .filter((h) => h.items.some((i) => i.field === 'labels' &&
      words(i.toString).includes(label) && !words(i.fromString).includes(label)))
    .map((h) => Date.parse(h.created));
  const since = added.length ? Math.max(...added) : Date.parse(created);
  return Math.floor((Date.now() - since) / 86400000);
}

export const getFriction = async () => {
  const statuses = await jira(route`/rest/api/3/status`);
  const done = new Set(
    statuses.filter((s) => s.statusCategory.key === 'done').map((s) => s.id)
  );
  const { issues = [] } = await post(route`/rest/api/3/search/jql`, {
    jql: 'updated >= -90d ORDER BY updated DESC',
    fields: ['summary', 'status', 'labels', 'created', 'issuelinks', 'assignee'],
    expand: 'changelog',
    maxResults: 100,
  });

  const owners = Object.fromEntries(
    issues.map((i) => [i.key, i.fields.assignee?.displayName || 'no owner'])
  );
  const blocked = {};
  const waiting = {};
  const reopened = [];

  for (const { key, fields, changelog } of issues) {
    const histories = changelog?.histories || [];
    const open = fields.status.statusCategory.key !== 'done';
    const project = key.split('-')[0];

    if (open) {
      for (const link of fields.issuelinks || []) {
        const blocker = link.inwardIssue;
        if (!blocker || link.type.inward !== 'is blocked by') continue;
        if (blocker.fields.status.statusCategory.key === 'done') continue;
        const team = blocker.key.split('-')[0];
        if (team === project) continue;
        const owner = owners[blocker.key];
        (blocked[team] ||= []).push({
          key,
          summary: fields.summary,
          target: blocker.key,
          evidence: `Blocked by ${blocker.key}${owner ? ` (${owner})` : ''}`,
          message: `Reminder: ${key} is waiting on this item. Can you share an expected date?`,
        });
      }

      const labels = fields.labels.map((l) => l.toLowerCase());
      for (const label of Object.keys(WAITING)) {
        if (!labels.includes(label)) continue;
        const days = waitingDays(histories, label, fields.created);
        if (days < MIN_WAIT_DAYS) continue;
        (waiting[label] ||= []).push({
          key,
          summary: fields.summary,
          target: key,
          evidence: `Waiting ${days} ${days === 1 ? 'day' : 'days'}, ${owners[key]}`,
          message: `Reminder: this is still waiting for ${WAITING[label][0]}. Who can move it forward?`,
        });
      }
    }

    const wasReopened = histories.some((h) => h.items.some(
      (i) => i.field === 'status' && done.has(i.from) && !done.has(i.to)
    ));
    if (wasReopened) {
      reopened.push({
        key,
        summary: fields.summary,
        target: key,
        evidence: 'Moved out of Done',
        message: 'This was reopened. What was unclear or missing the first time?',
      });
    }
  }

  const findings = [];
  for (const [team, items] of Object.entries(blocked)) {
    const count = new Set(items.map((i) => i.key)).size;
    if (count >= 2) {
      findings.push({
        title: `${count} items are waiting on project ${team}`,
        fix: 'Agree one date with that team for all the blocking work.',
        items,
      });
    }
  }
  for (const [label, items] of Object.entries(waiting)) {
    if (items.length >= 2) {
      const [name, fix] = WAITING[label];
      findings.push({ title: `${items.length} items are waiting for ${name}`, fix, items });
    }
  }
  if (reopened.length >= 2) {
    findings.push({
      title: `${reopened.length} items were reopened`,
      fix: 'Agree clear acceptance criteria before work starts.',
      items: reopened,
    });
  }

  return { scanned: issues.length, findings };
};
resolver.define('getFriction', getFriction);

// Blocker forecast section of the Radar page (see src/forecast.js).
resolver.define('getForecast', getForecast);

// Friction trend section of the Radar page (see src/trend.js).
resolver.define('getTrend', getTrend);

// "How risky is this?" section of the Radar page (see src/risk.js).
resolver.define('assessRisk', ({ payload }) => assessRisk(payload));

resolver.define('sendReminder', async ({ payload }) => {
  await post(route`/rest/api/3/issue/${payload.target}/comment`, {
    body: {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: payload.message }] }],
    },
  });
});

export const handler = resolver.getDefinitions();