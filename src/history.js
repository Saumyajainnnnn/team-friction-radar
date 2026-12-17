/*
 * history.js
 *
 * Backend helpers for the "Ask the Radar" Rovo agent.
 * They give the agent real evidence from Jira so it never has to guess:
 *
 *   findPastWork(query)  -> similar past work items (finished, cancelled or stale)
 *   explainOutcome(key)  -> the status timeline, recent comments and people
 *                           of one past work item, so the agent can say
 *                           why it ended, what was learned and who to ask.
 *
 * All requests use .asUser(), so the agent only ever sees work items and
 * people that the person chatting with it is allowed to see.
 */
import api, { route } from '@forge/api';

// Small helper: call a Jira REST API and parse the JSON.
// By default we call as the current user (.asUser()), so Jira checks what
// that person may see. Background jobs such as event triggers have no user,
// so they pass asApp = true and must limit the search themselves.
async function jira(path, options, asApp = false) {
  const requester = asApp ? api.asApp() : api.asUser();
  const res = await requester.requestJira(path, options);
  if (!res.ok) throw new Error(`Jira returned ${res.status}`);
  return res.json();
}

// Words that carry no meaning for matching ("the", "to", ...). We drop them
// so the JQL text search focuses on the topic words.
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'any', 'anyone', 'before', 'did', 'do', 'for', 'from',
  'has', 'have', 'how', 'in', 'is', 'it', 'of', 'on', 'or', 'past', 'similar',
  'the', 'this', 'to', 'tried', 'try', 'was', 'we', 'what', 'who', 'why', 'with',
]);

// Turn a free-text question into at most 6 safe keywords for JQL.
// Only letters, digits and dashes are kept, so the JQL can never be broken
// by quotes or special characters in the question.
export function keywords(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\- ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
    .slice(0, 6);
}

// Convert Atlassian Document Format (the JSON used for descriptions and
// comments) into plain text, so the agent can read it.
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfToText).join(node.type === 'doc' ? '\n' : '');
  return node.type === 'paragraph' ? `${inner}\n` : inner;
}

// Keep long texts short: the agent only needs the gist, and we promised in
// the plan to store and pass summaries, not full ticket text.
const clip = (text, max = 400) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}...` : t;
};

/*
 * Search Jira for past work similar to a topic.
 * "Past" means finished or cancelled (status category Done), open but not
 * touched for 60 days, or labelled parked, stalled or cancelled.
 * Each keyword is searched separately and results are ranked by how many
 * keywords they match, so one weak word does not flood the results.
 *
 * Optional third argument (used by the "seen before" trigger):
 *   project - only search this project key
 *   asApp   - call Jira as the app instead of the current user
 */
export async function findPastWork(query, excludeKey, { project, asApp = false } = {}) {
  const words = keywords(query);
  if (!words.length) return { query, matches: [], note: 'No useful keywords in the question.' };

  const hits = {};
  for (const word of words) {
    let jql = `text ~ "${word}*" AND (statusCategory = Done OR updated <= -60d OR labels in (parked, stalled, cancelled))`;
    if (excludeKey) jql += ` AND key != ${excludeKey}`;
    // Searching as the app sees everything, so stay inside one project and
    // skip items protected by an issue security level.
    if (project) jql += ` AND project = ${project} AND level IS EMPTY`;
    const { issues = [] } = await jira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jql: `${jql} ORDER BY updated DESC`,
        fields: ['summary', 'status', 'resolution', 'assignee', 'issuetype', 'updated', 'labels'],
        maxResults: 20,
      }),
    }, asApp);
    for (const issue of issues) {
      (hits[issue.key] ||= { issue, score: 0 }).score += 1;
    }
  }

  // Only keep strong matches: showing nothing is better than showing noise.
  const minScore = words.length >= 3 ? 2 : 1;
  const matches = Object.values(hits)
    .filter((h) => h.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ issue, score }) => ({
      key: issue.key,
      url: `/browse/${issue.key}`,
      summary: issue.fields.summary,
      type: issue.fields.issuetype?.name,
      status: issue.fields.status?.name,
      outcome: issue.fields.resolution?.name ||
        (issue.fields.labels?.includes('cancelled') ? 'Cancelled' : issue.fields.status?.statusCategory?.key === 'done' ? 'Done' : 'Stalled or parked'),
      lead: issue.fields.assignee?.displayName || 'No owner recorded',
      lastUpdated: issue.fields.updated?.slice(0, 10),
      matchedKeywords: score,
    }));

  return { query, keywords: words, matches };
}

/*
 * Gather the evidence the agent needs to explain how one past work item ended:
 * its status timeline, the latest comments, and the people involved.
 */
export async function explainOutcome(key) {
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(String(key || ''))) {
    return { error: 'Give a work item key such as PLAT-12.' };
  }
  const issue = await jira(
    route`/rest/api/3/issue/${key}?fields=summary,status,resolution,assignee,reporter,created,resolutiondate,labels,description,comment&expand=changelog`
  );
  const f = issue.fields;

  // People: everyone who owned, reported, commented or changed the item.
  // We keep their "active" flag so the agent can skip people who have left.
  const people = {};
  const addPerson = (user, role) => {
    if (!user?.accountId) return;
    const p = (people[user.accountId] ||= {
      name: user.displayName, active: user.active !== false, roles: new Set(),
    });
    p.roles.add(role);
  };
  addPerson(f.assignee, 'owner');
  addPerson(f.reporter, 'reporter');

  // Status timeline, oldest first, e.g. "2023-03-02 In Progress -> Cancelled".
  const timeline = [];
  for (const h of issue.changelog?.histories || []) {
    for (const item of h.items) {
      if (['status', 'assignee', 'resolution', 'priority'].includes(item.field)) {
        timeline.push(`${h.created.slice(0, 10)} ${item.field}: ${item.fromString || 'none'} -> ${item.toString || 'none'}`);
      }
    }
    addPerson(h.author, 'changed it');
  }
  timeline.reverse();

  // The last 8 comments are where the "why" usually lives
  // ("parking this until Q3", "vendor quote doubled").
  const comments = (f.comment?.comments || []).slice(-8).map((c) => {
    addPerson(c.author, 'commented');
    return `${c.created.slice(0, 10)} ${c.author?.displayName}: ${clip(adfToText(c.body))}`;
  });

  return {
    key,
    url: `/browse/${key}`,
    summary: f.summary,
    status: f.status?.name,
    resolution: f.resolution?.name || null,
    created: f.created?.slice(0, 10),
    ended: f.resolutiondate?.slice(0, 10) || null,
    labels: f.labels,
    description: clip(adfToText(f.description), 600),
    timeline: timeline.slice(-15),
    comments,
    people: Object.values(people).map((p) => ({
      name: p.name,
      stillActive: p.active,
      roles: [...p.roles].join(', '),
    })),
  };
}
