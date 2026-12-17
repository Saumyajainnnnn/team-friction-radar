/*
 * seed-demo.mjs
 *
 * Fills a Jira site with realistic demo data for Team Friction Radar and the
 * Ask the Radar agent, so judges see real findings instead of an empty page.
 *
 * It creates (or reuses) two projects:
 *   APP  - the product team, where most work lives
 *   PLAT - the platform team that APP keeps waiting on
 *
 * and then adds:
 *   - 13 past epics that finished, stalled or were cancelled, with human
 *     comments that explain why (covering all 5 reason categories, twice each)
 *   - current friction: APP work blocked by PLAT, items waiting for API
 *     approval, and reopened items
 *
 * Every created item carries the label "radar-demo", and the script skips any
 * item whose summary already exists, so it is safe to run more than once.
 *
 * Run it from the app folder (PowerShell):
 *   $env:JIRA_SITE="yoursite.atlassian.net"
 *   $env:JIRA_EMAIL="you@example.com"
 *   $env:JIRA_TOKEN="<API token from id.atlassian.com/manage-profile/security/api-tokens>"
 *   node scripts/seed-demo.mjs
 *
 * Needs Node 18 or later (for the built-in fetch). Uses only the Jira REST API.
 */

const { JIRA_SITE, JIRA_EMAIL, JIRA_TOKEN } = process.env;
if (!JIRA_SITE || !JIRA_EMAIL || !JIRA_TOKEN) {
  console.error('Set JIRA_SITE, JIRA_EMAIL and JIRA_TOKEN first (see the top of this file).');
  process.exit(1);
}
const BASE = `https://${JIRA_SITE.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}`;
const AUTH = `Basic ${Buffer.from(`${JIRA_EMAIL}:${JIRA_TOKEN}`).toString('base64')}`;
const DEMO_LABEL = 'radar-demo';

// ---------------------------------------------------------------------------
// Small REST helpers
// ---------------------------------------------------------------------------

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: AUTH, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// Plain text -> Atlassian Document Format (what Jira expects for text fields).
const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: text.split('\n').map((line) => ({
    type: 'paragraph',
    content: line ? [{ type: 'text', text: line }] : [],
  })),
});

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

async function ensureProject(key, name, leadAccountId) {
  try {
    const p = await call('GET', `/rest/api/3/project/${key}`);
    console.log(`Project ${key} already exists`);
    return p;
  } catch {
    // Not found: try to create a company-managed Kanban project.
  }
  try {
    await call('POST', '/rest/api/3/project', {
      key,
      name,
      leadAccountId,
      projectTypeKey: 'software',
      projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic',
      assigneeType: 'UNASSIGNED',
    });
    console.log(`Created project ${key}`);
    return call('GET', `/rest/api/3/project/${key}`);
  } catch (e) {
    console.error(`\nCould not create project ${key} (${e.message}).`);
    console.error(`Create it by hand in Jira (Projects > Create project > Kanban, key ${key}), then run this again.`);
    process.exit(1);
  }
}

// Find an issue type by name in a project (Epic, Task, ...), falling back to Task.
async function issueTypeId(projectKey, wanted) {
  const p = await call('GET', `/rest/api/3/project/${projectKey}`);
  const types = p.issueTypes.filter((t) => !t.subtask);
  const found = types.find((t) => t.name.toLowerCase() === wanted.toLowerCase()) ||
    types.find((t) => t.name.toLowerCase() === 'task') || types[0];
  return found.id;
}

// ---------------------------------------------------------------------------
// Issues
// ---------------------------------------------------------------------------

async function findBySummary(projectKey, summary) {
  const safe = summary.replace(/["\\]/g, '');
  const { issues = [] } = await call('POST', '/rest/api/3/search/jql', {
    jql: `project = ${projectKey} AND labels = ${DEMO_LABEL} AND summary ~ "\\"${safe}\\""`,
    fields: ['summary'],
    maxResults: 10,
  });
  return issues.find((i) => i.fields.summary === summary);
}

async function createIssue(projectKey, typeName, item, me) {
  const existing = await findBySummary(projectKey, item.summary);
  if (existing) {
    console.log(`  skip  ${existing.key} ${item.summary}`);
    return { key: existing.key, existed: true };
  }
  const created = await call('POST', '/rest/api/3/issue', {
    fields: {
      project: { key: projectKey },
      issuetype: { id: await issueTypeId(projectKey, typeName) },
      summary: item.summary,
      description: adf(item.description || item.summary),
      labels: [DEMO_LABEL, ...(item.labels || [])],
      assignee: item.unassigned ? null : { accountId: me },
    },
  });
  for (const c of item.comments || []) {
    await call('POST', `/rest/api/3/issue/${created.key}/comment`, { body: adf(c) });
  }
  console.log(`  added ${created.key} ${item.summary}`);
  return { key: created.key, existed: false };
}

// Move an issue to the first status in the wanted category ('done', 'new', 'indeterminate').
async function moveTo(key, category) {
  const { transitions } = await call('GET', `/rest/api/3/issue/${key}/transitions`);
  const t = transitions.find((x) => x.to.statusCategory?.key === category);
  if (!t) {
    console.warn(`  could not find a transition to "${category}" for ${key}`);
    return;
  }
  await call('POST', `/rest/api/3/issue/${key}/transitions`, { transition: { id: t.id } });
}

// Make "blocked" wait on "blocker" with the standard Blocks link, and check the
// direction is right (blocked should show "is blocked by" blocker).
async function linkBlocks(blocked, blocker) {
  const read = () => call('GET', `/rest/api/3/issue/${blocked}?fields=issuelinks`);
  const correct = (issue) => issue.fields.issuelinks.some(
    (l) => l.inwardIssue?.key === blocker && l.type.inward === 'is blocked by'
  );
  if (correct(await read())) return;
  await call('POST', '/rest/api/3/issueLink', {
    type: { name: 'Blocks' }, inwardIssue: { key: blocked }, outwardIssue: { key: blocker },
  });
  const after = await read();
  if (correct(after)) return;
  // The direction came out reversed: remove it and link the other way round.
  const wrong = after.fields.issuelinks.find(
    (l) => l.outwardIssue?.key === blocker && l.type.name === 'Blocks'
  );
  if (wrong) await call('DELETE', `/rest/api/3/issueLink/${wrong.id}`);
  await call('POST', '/rest/api/3/issueLink', {
    type: { name: 'Blocks' }, inwardIssue: { key: blocker }, outwardIssue: { key: blocked },
  });
}

// ---------------------------------------------------------------------------
// Demo data. Wording is deliberately messy and human, like real tickets.
// outcome: done | cancelled | stalled
// ---------------------------------------------------------------------------

const PAST_EPICS = [
  {
    summary: 'Move login to new identity provider',
    outcome: 'cancelled',
    description: 'Replace our home-grown login with an external identity provider (SSO, MFA out of the box).',
    comments: [
      'Spike done, integration looks straightforward. Target end of Q2 2023.',
      'Vendor came back with the renewal quote and it has basically doubled. Parking this until Q3 while finance looks at it.',
      'Q3 planning: dropping this. Budget moved to the payments rewrite. If anyone picks login up again, talk to the platform team first, they did the security review.',
    ],
  },
  {
    summary: 'Switch REST API to GraphQL',
    outcome: 'stalled',
    description: 'Expose a GraphQL layer for the mobile and web clients.',
    comments: [
      'Re-estimated again, from 3 sprints to 7. The schema is way bigger than expected once we include admin endpoints.',
      'Scope keeps growing, every team wants their resolvers in v1. Pausing until we can cut it down to the mobile read paths only.',
    ],
  },
  {
    summary: 'Migrate login session store to Redis',
    outcome: 'done',
    description: 'Move session storage from the database to Redis to cut login latency.',
    comments: [
      'Rolled out behind a flag, p95 login latency down from 900ms to 120ms.',
      'Lesson: load test with production-sized session data before rollout, the first test missed the memory spike.',
    ],
  },
  {
    summary: 'Single sign-on for partner portal',
    outcome: 'cancelled',
    description: 'Let partners use their own SSO to reach the partner portal.',
    comments: [
      'Still waiting on the Security team for the SAML review. Six weeks, no answer on the ticket.',
      'Chased again in the security channel. They say the queue is full until next quarter.',
      'Closing this. Partners will keep using invite links. Lesson: book the security review before starting the build.',
    ],
  },
  {
    summary: 'Payments retry service',
    outcome: 'stalled',
    description: 'Automatically retry failed card payments with backoff.',
    comments: [
      'Reassigned again, the original owner moved to the checkout squad.',
      'Nobody has capacity this sprint either. Leaving it in the backlog, no owner for now.',
    ],
    unassigned: true,
  },
  {
    summary: 'Mobile app offline mode',
    outcome: 'cancelled',
    description: 'Let users read and edit their lists without a connection and sync later.',
    comments: [
      'Sync conflict tests keep failing, the merge logic breaks when two devices edit the same list.',
      'Performance on older Android phones is bad, local database takes 8 seconds to open.',
      'Cancelling for now. Technical risk is too high for this quarter. Lesson: prototype conflict resolution before committing to the feature.',
    ],
  },
  {
    summary: 'Dark mode for dashboard',
    outcome: 'done',
    description: 'Add a dark theme to the main dashboard.',
    comments: ['Shipped. Using design tokens from the start made this a two-week job instead of six.'],
  },
  {
    summary: 'Upgrade backend services to Node 22',
    outcome: 'done',
    description: 'Upgrade all backend services from Node 18 to Node 22.',
    comments: [
      'Two services failed tests because of an old native crypto module, replaced it.',
      'Done after a one-sprint delay. Lesson: run the test suite on the new runtime in CI a month early.',
    ],
  },
  {
    summary: 'Customer data export for GDPR requests',
    outcome: 'stalled',
    description: 'Self-service export of all customer data.',
    comments: [
      'Blocked on Legal to confirm which fields count as personal data. Asked three times.',
      'Still no decision from Legal. Parking until there is a named owner on their side.',
    ],
  },
  {
    summary: 'Search revamp with Elasticsearch',
    outcome: 'cancelled',
    description: 'Replace database search with a dedicated search cluster.',
    comments: [
      'Turns out we also need re-indexing, synonyms and ranking tuning. Much bigger than the original 2 sprint estimate.',
      'Cancelled, too big for the team we have. Doing simple database full-text search instead.',
    ],
  },
  {
    summary: 'New starter onboarding checklist',
    outcome: 'stalled',
    description: 'An in-app checklist that guides new users through setup.',
    comments: [
      'Designer left the team, no one to finish the flows.',
      'No capacity for this until hiring is done. Parked.',
    ],
  },
  {
    summary: 'Login page redesign',
    outcome: 'done',
    description: 'Refresh the look of the login page to match the new brand.',
    comments: ['Shipped. Purely visual change, no auth changes.'],
  },
  {
    summary: 'Notification preferences centre',
    outcome: 'cancelled',
    description: 'Let users choose which emails and push notifications they get.',
    comments: [
      'Deprioritised in the roadmap review, leadership wants all hands on the enterprise plan.',
      'Closing. Will revisit next year if churn from notification complaints goes up.',
    ],
  },
];

// Current work on the platform team that APP is waiting on.
const PLAT_BLOCKERS = [
  { summary: 'Approve new API gateway route for mobile login', description: 'Gateway change needed before the mobile login work can ship.' },
  { summary: 'Provision OAuth client for partner apps', description: 'New OAuth client and scopes for partner integrations.' },
];

// Current APP work: some blocked by PLAT, some waiting for API approval, some reopened.
const CURRENT = [
  { summary: 'Add OAuth scopes to mobile login', blockedBy: 0, labels: ['api-approval'] },
  { summary: 'Expose user profile endpoint to mobile app', blockedBy: 0 },
  { summary: 'Partner app sign-in with OAuth', blockedBy: 1, labels: ['api-approval'] },
  { summary: 'Rate limits for public login API', labels: ['api-approval'] },
  { summary: 'Password reset email copy', reopen: true },
  { summary: 'Remember me checkbox on login', reopen: true },
];

// ---------------------------------------------------------------------------

async function main() {
  const me = await call('GET', '/rest/api/3/myself');
  console.log(`Signed in as ${me.displayName} on ${BASE}\n`);

  await ensureProject('APP', 'App Team', me.accountId);
  await ensureProject('PLAT', 'Platform Team', me.accountId);

  console.log('\nPast work (history for "Seen before" and the agent):');
  for (const epic of PAST_EPICS) {
    const labels = epic.outcome === 'done' ? [] : [epic.outcome === 'cancelled' ? 'cancelled' : 'parked'];
    const { key, existed } = await createIssue('APP', 'Epic', { ...epic, labels }, me.accountId);
    if (!existed && epic.outcome !== 'stalled') await moveTo(key, 'done');
  }

  console.log('\nPlatform work that blocks the app team:');
  const blockers = [];
  for (const b of PLAT_BLOCKERS) {
    blockers.push((await createIssue('PLAT', 'Task', b, me.accountId)).key);
  }

  console.log('\nCurrent app team work:');
  for (const item of CURRENT) {
    const { key, existed } = await createIssue('APP', 'Task', item, me.accountId);
    if (item.blockedBy !== undefined) await linkBlocks(key, blockers[item.blockedBy]);
    if (item.reopen && !existed) {
      await moveTo(key, 'done');
      await moveTo(key, 'new');
      await call('POST', `/rest/api/3/issue/${key}/comment`, {
        body: adf('Reopened: QA found it does not match the acceptance criteria.'),
      });
    }
  }

  console.log('\nDone. Open Team Friction Radar in Jira (Apps menu) and ask the Ask the Radar agent:');
  console.log('  "Why is my team stuck?"');
  console.log('  "Did anyone try moving login to a new identity provider before?"');
}

main().catch((e) => {
  console.error(`\nFailed: ${e.message}`);
  process.exit(1);
});
