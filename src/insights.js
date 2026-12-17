/*
 * insights.js
 *
 * Two "early warning" features built on top of history.js:
 *
 *   assessRisk(topic)   -> Rovo action "assess-risk". A pre-mortem: before a
 *                          team starts something, look at how similar past
 *                          efforts ended and why, so the agent can say
 *                          "4 of 5 similar efforts were cancelled, mostly Too big".
 *
 *   onIssueCreated(event) -> Forge trigger for "avi:jira:created:issue".
 *                          When someone creates a new Epic, search past work
 *                          and, if there are strong matches, leave ONE
 *                          "Heads up" comment on the epic.
 *
 * Neither feature blames people: they only report outcomes and reasons.
 */
import api, { route } from '@forge/api';
import { findPastWork, explainOutcome, adfToText } from './history';

/*
 * Reason detection.
 * We look for common phrases in the comments, labels and timeline of a past
 * item and map them to one of the five reasons the agent prompt uses.
 * This is only a hint for the agent: it still reads the evidence itself and
 * says "Reason unclear" when nothing matches.
 */
const REASONS = [
  ['Too big', /(re-?estimat|bigger than|too big|scope (keeps|grew|creep)|much larger|more sprints)/i],
  ['No people', /(capacity|no one|nobody|left the company|moved squads|designer left|unassigned|no owner)/i],
  ['Technical problem', /(fail(ed|ing)?|bug|crash|too slow|performance|tests? (fail|broke)|incompatib)/i],
  ['Priority changed', /(deprioriti|budget|roadmap|priorit(y|ies) changed|parking|parked|dropped)/i],
  ['Waiting on another team', /(waiting (on|for)|review queue|approval|legal|security review|blocked by)/i],
];

// Suggested next step for each reason, used in the risk answer.
const ADVICE = {
  'Too big': 'Split the work into slices of two sprints or less and re-estimate after the first slice.',
  'No people': 'Confirm a named owner and protected capacity before starting.',
  'Technical problem': 'Run a short spike on the riskiest technical part first.',
  'Priority changed': 'Get the work explicitly on the roadmap and agree who can cancel it.',
  'Waiting on another team': 'Book the other team\'s review or approval before building.',
};

// Pick the first reason whose pattern matches the evidence text.
function guessReason(evidence) {
  const text = [evidence.labels?.join(' '), ...(evidence.comments || []), ...(evidence.timeline || [])].join('\n');
  const hit = REASONS.find(([, pattern]) => pattern.test(text));
  return hit ? hit[0] : 'Reason unclear';
}

// Group the outcome strings from findPastWork into three buckets.
function bucket(outcome) {
  const o = String(outcome || '').toLowerCase();
  if (/(cancel|won't|wont|declined|abandon)/.test(o)) return 'cancelled';
  if (/(done|fixed|complete|resolved)/.test(o)) return 'finished';
  return 'stalled';
}

/*
 * Rovo action: assess-risk.
 * Runs as the current user (through findPastWork / explainOutcome), so the
 * agent only sees work items that person is allowed to see.
 */
export async function assessRisk(topic) {
  const past = await findPastWork(topic);
  const matches = past.matches || [];

  // With fewer than two comparable items a percentage would be misleading.
  if (matches.length < 2) {
    return {
      topic,
      risk: 'Unknown',
      summary: 'Not enough history to judge.',
      matches,
    };
  }

  // Read the evidence for the top three matches (keeps the action fast).
  const evidence = [];
  for (const match of matches.slice(0, 3)) {
    try {
      const detail = await explainOutcome(match.key);
      evidence.push({ ...match, likelyReason: bucket(match.outcome) === 'finished' ? null : guessReason(detail),
        comments: detail.comments?.slice(-3), people: detail.people });
    } catch {
      evidence.push({ ...match, likelyReason: 'Reason unclear' });
    }
  }

  // Count outcomes over all matches, not just the three we read in detail.
  const counts = { finished: 0, cancelled: 0, stalled: 0 };
  for (const m of matches) counts[bucket(m.outcome)] += 1;
  const failed = counts.cancelled + counts.stalled;
  const share = failed / matches.length;
  const risk = share >= 0.6 ? 'High' : share >= 0.3 ? 'Medium' : 'Low';

  // Most common reason among the items that did not finish.
  const tally = {};
  for (const e of evidence) if (e.likelyReason && e.likelyReason !== 'Reason unclear') {
    tally[e.likelyReason] = (tally[e.likelyReason] || 0) + 1;
  }
  const mainReason = Object.entries(tally).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  return {
    topic,
    risk,
    summary: `${failed} of ${matches.length} similar efforts did not finish` +
      (mainReason ? `, mostly ${mainReason}.` : '.'),
    counts,
    mainReason,
    suggestion: mainReason ? ADVICE[mainReason] : null,
    evidence,
  };
}

// Text we put at the start of our comment. We also use it to detect that we
// already commented, so the warning is never posted twice.
const MARKER = 'Heads up from Team Friction Radar';

// Call Jira as the app. Triggers have no signed-in user, so .asUser() is not
// available here; that is why findPastWork is limited to the epic's own
// project and to items without an issue security level.
async function jiraAsApp(path, options) {
  const res = await api.asApp().requestJira(path, options);
  if (!res.ok) throw new Error(`Jira returned ${res.status}`);
  return res.status === 204 ? null : res.json();
}

/*
 * Trigger: avi:jira:created:issue.
 * Forge calls this for every new issue; we only act on Epics.
 */
export async function onIssueCreated(event) {
  const key = event?.issue?.key;
  if (!key) return;

  // Read the fields we need ourselves, so we do not depend on which fields
  // happen to be included in the event payload.
  const issue = await jiraAsApp(route`/rest/api/3/issue/${key}?fields=summary,description,issuetype,project,labels,comment`);
  const f = issue.fields;
  if (f.issuetype?.name !== 'Epic') return;
  // Items created by scripts/seed-demo.mjs are history, not new work.
  if (f.labels?.includes('radar-demo')) return;
  // Never post a second warning.
  if ((f.comment?.comments || []).some((c) => adfToText(c.body).includes(MARKER))) return;

  // Use the summary plus the start of the description as the search topic.
  const topic = `${f.summary} ${adfToText(f.description).slice(0, 200)}`;
  const { matches = [] } = await findPastWork(topic, key, { project: f.project.key, asApp: true });
  if (!matches.length) return;

  // Build the comment in Atlassian Document Format (ADF).
  // Only key, summary, outcome and date are shown: no people, no comment text.
  const items = matches.slice(0, 3).map((m) => ({
    type: 'listItem',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: m.key, marks: [{ type: 'link', attrs: { href: `/browse/${m.key}` } }] },
        { type: 'text', text: ` '${m.summary}' - ${m.outcome} (last updated ${m.lastUpdated})` },
      ],
    }],
  }));
  const first = matches[0].key;
  const body = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: `${MARKER}: similar past work found.`, marks: [{ type: 'strong' }] }] },
      { type: 'bulletList', content: items },
      { type: 'paragraph', content: [{ type: 'text',
        text: `Ask the Radar agent "Why did ${first} end?" for the reason, lessons and who to ask, or "How risky is this?" for a pre-mortem.` }] },
    ],
  };

  await jiraAsApp(route`/rest/api/3/issue/${key}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
}
