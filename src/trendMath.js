/*
 * trendMath.js
 *
 * Pure math for "Friction trend & cost". No Jira calls here, so it can be
 * unit tested with plain Node (see trend.test.mjs). src/trend.js collects the
 * data from Jira and calls these functions.
 *
 * Everything is built from "episodes". An episode is one stretch of time in
 * which one work item was held up for one cause:
 *   { key: 'APP-7', cause: 'Blocked by PLAT-1', start: '2026-10-01', end: null }
 * `end: null` means it is still going on today.
 *
 * Cost unit: one team-day = one work item held up for one day. It is an
 * estimate of waiting time, not of anyone's effort, and never names people.
 */

const DAY = 24 * 60 * 60 * 1000;
const ms = (date) => Date.parse(date);

/*
 * Merge overlapping time ranges. An item blocked by two things on the same
 * day must only count once, so per item we merge its ranges first.
 * Input and output: [[startMs, endMs], ...]
 */
export function mergeRanges(ranges) {
  const sorted = ranges.filter(([s, e]) => e > s).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [s, e] of sorted) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

// Group episodes by item key and merge each item's ranges (open ones end "now").
function rangesPerItem(episodes, now) {
  const perItem = {};
  for (const ep of episodes) {
    (perItem[ep.key] ||= []).push([ms(ep.start), ep.end ? ms(ep.end) : ms(now)]);
  }
  for (const key of Object.keys(perItem)) perItem[key] = mergeRanges(perItem[key]);
  return perItem;
}

// Days (with fractions) that a list of ranges overlaps the window [from, to].
const overlapDays = (ranges, from, to) => ranges
  .reduce((sum, [s, e]) => sum + Math.max(0, Math.min(e, to) - Math.max(s, from)), 0) / DAY;

/*
 * Weekly trend for the last `weeks` weeks, oldest first. For each week:
 *   heldUp   - how many items were held up at the END of that week
 *   teamDays - team-days lost DURING that week
 */
export function weeklyTrend(episodes, now, weeks = 8) {
  const perItem = rangesPerItem(episodes, now);
  const points = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const end = ms(now) - i * 7 * DAY;
    const start = end - 7 * DAY;
    let heldUp = 0;
    let teamDays = 0;
    for (const ranges of Object.values(perItem)) {
      if (ranges.some(([s, e]) => s <= end && (e > end || (i === 0 && e >= end)))) heldUp += 1;
      teamDays += overlapDays(ranges, start, end);
    }
    points.push({ week: new Date(end).toISOString().slice(0, 10), heldUp, teamDays: Math.round(teamDays) });
  }
  return points;
}

/*
 * Cost right now: only episodes still going on today.
 * Returns the total team-days lost so far and the causes, most expensive first:
 *   { total, causes: [{ cause, items, teamDays }] }
 */
export function currentCost(episodes, now) {
  const open = episodes.filter((ep) => !ep.end);
  const byCause = {};
  for (const ep of open) {
    const c = (byCause[ep.cause] ||= { cause: ep.cause, starts: {} });
    // If the same item appears twice for one cause, keep the earliest start.
    const prev = c.starts[ep.key];
    if (!prev || ms(ep.start) < ms(prev)) c.starts[ep.key] = ep.start;
  }
  const causes = Object.values(byCause).map(({ cause, starts }) => ({
    cause,
    items: Object.keys(starts).length,
    teamDays: Math.round(Object.values(starts).reduce((sum, s) => sum + (ms(now) - ms(s)) / DAY, 0)),
  })).sort((a, b) => b.teamDays - a.teamDays || b.items - a.items);

  // The total merges per item, so an item held up by two causes counts once.
  const perItem = rangesPerItem(open, now);
  const total = Math.round(Object.values(perItem).reduce((sum, r) => sum + overlapDays(r, 0, ms(now)), 0));
  return { total, causes };
}

// One plain sentence comparing the first and last week, e.g.
// "Held-up items 9 -> 4 since 2026-10-28."
export function trendSummary(points) {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const direction = last.heldUp < first.heldUp ? 'improving' : last.heldUp > first.heldUp ? 'getting worse' : 'flat';
  return `Held-up items ${first.heldUp} -> ${last.heldUp} since ${first.week} (${direction}).`;
}
