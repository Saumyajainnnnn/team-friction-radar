/*
 * forecastMath.js
 *
 * The pure "math" part of the Blocker forecast. Nothing in this file talks
 * to Jira, so it can be unit tested with plain Node (see forecast.test.mjs).
 * src/forecast.js fetches the data from Jira and passes it in here.
 *
 * Big idea: when work is waiting (for an approval, a decision, information
 * or another team), look at how long the SAME kind of wait took in the past
 * on this site. If the usual wait would end after the due date or the sprint
 * end, warn the team now, before the work actually slips.
 */

const DAY = 24 * 60 * 60 * 1000;

// Whole days between two dates (never negative).
export const daysBetween = (from, to) => Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / DAY));

// Median = the middle value once sorted. We use it instead of the average
// because one very long wait would pull an average far away from "usual".
export function median(values) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

// Jira stores labels in the changelog as one space-separated string.
const words = (value) => String(value || '').toLowerCase().split(/\s+/).filter(Boolean);

/*
 * When did a label (for example "api-approval") start and stop applying?
 * Returns the start and end date of the FIRST wait for that label.
 *   - start: when the label was added (or the creation date if it was there
 *            from the beginning)
 *   - end:   when the label was removed, else `fallbackEnd` (for example the
 *            date the item was resolved), else null (still waiting)
 * `histories` is Jira's changelog.histories array (any order).
 */
export function labelWait(histories, label, created, fallbackEnd = null) {
  const changes = [...(histories || [])]
    .sort((a, b) => Date.parse(a.created) - Date.parse(b.created))
    .flatMap((h) => h.items
      .filter((i) => i.field === 'labels')
      .map((i) => ({ at: h.created, before: words(i.fromString), after: words(i.toString) })));

  const added = changes.find((c) => c.after.includes(label) && !c.before.includes(label));
  // If the first change already had the label "before", it existed at creation.
  const presentAtStart = changes.length === 0 || changes[0].before.includes(label);
  const start = added && !presentAtStart ? added.at : created;
  const removed = changes.find((c) => Date.parse(c.at) >= Date.parse(start) &&
    c.before.includes(label) && !c.after.includes(label));
  return { start, end: removed ? removed.at : fallbackEnd };
}

/*
 * When was a "blocked by <key>" link added? Jira writes a changelog item with
 * field "Link" and text such as "This issue is blocked by PLAT-1".
 * If there is no such entry (the link was made at creation), use `created`.
 */
export function linkAddedAt(histories, blockerKey, created) {
  for (const h of [...(histories || [])].sort((a, b) => Date.parse(a.created) - Date.parse(b.created))) {
    if (h.items.some((i) => i.field === 'Link' && String(i.toString || '').includes(blockerKey))) return h.created;
  }
  return created;
}

// How many past examples we need before we dare to forecast anything.
export const MIN_EXAMPLES = 3;

/*
 * Decide the risk for one waiting item.
 *   waited   - days waited so far
 *   history  - list of past wait lengths (days) for the same kind of wait
 *   start    - date the current wait started
 *   deadline - due date or sprint end date (string) or null
 *   now      - "today" (passed in so tests are repeatable)
 * Returns { risk, typical, examples, expectedClear, daysToDeadline }.
 */
export function assess({ waited, history, start, deadline, now }) {
  const examples = history.length;
  if (examples < MIN_EXAMPLES) {
    return { risk: 'Not enough history', typical: null, examples, expectedClear: null, daysToDeadline: null };
  }
  const typical = median(history);
  const expectedClear = new Date(Date.parse(start) + typical * DAY).toISOString().slice(0, 10);
  const daysToDeadline = deadline ? Math.floor((Date.parse(deadline) - Date.parse(now)) / DAY) : null;

  let risk = 'On track';
  if (deadline && Date.parse(expectedClear) > Date.parse(deadline)) risk = 'Likely to slip';
  else if (waited > typical) risk = 'At risk';
  return { risk, typical, examples, expectedClear, daysToDeadline };
}

// Order used to sort the table: most urgent first.
export const RISK_ORDER = ['Likely to slip', 'At risk', 'On track', 'Not enough history'];

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/*
 * One plain-English sentence for the table, for example:
 * "API approvals usually take 9 days here; this has waited 6, sprint ends in
 *  2 days -> likely to slip."
 * It talks about the process only, never about people.
 */
export function explain(kind, waited, result, deadlineName) {
  if (result.risk === 'Not enough history') {
    return `Only ${plural(result.examples, 'past example')} of ${kind} here, so no forecast yet. This has waited ${plural(waited, 'day')}.`;
  }
  let text = `${kind} usually take ${plural(result.typical, 'day')} here (${plural(result.examples, 'past example')}); this has waited ${waited}`;
  if (result.daysToDeadline !== null) {
    text += result.daysToDeadline >= 0
      ? `, ${deadlineName} ends in ${plural(result.daysToDeadline, 'day')}`
      : `, ${deadlineName} ended ${plural(-result.daysToDeadline, 'day')} ago`;
  }
  return `${text} -> ${result.risk.toLowerCase()}.`;
}
