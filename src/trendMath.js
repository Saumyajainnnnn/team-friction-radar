/*
 * trendMath.js
 *
 * Pure math for "Friction trend". No Jira calls here, so it can be
 * unit tested with plain Node (see trend.test.mjs). src/trend.js collects the
 * data from Jira and calls these functions.
 *
 * Everything is built from "episodes". An episode is one stretch of time in
 * which one work item was held up for one cause:
 *   { key: 'APP-7', cause: 'Blocked by PLAT-1', start: '2026-10-01', end: null }
 * `end: null` means it is still going on today.
 * Only causes and item keys are used, never people.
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

/*
 * Weekly trend for the last `weeks` weeks, oldest first. For each week:
 *   heldUp - how many items were held up at the END of that week
 */
export function weeklyTrend(episodes, now, weeks = 8) {
  const perItem = rangesPerItem(episodes, now);
  const points = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const end = ms(now) - i * 7 * DAY;
    let heldUp = 0;
    for (const ranges of Object.values(perItem)) {
      if (ranges.some(([s, e]) => s <= end && (e > end || (i === 0 && e >= end)))) heldUp += 1;
    }
    points.push({ week: new Date(end).toISOString().slice(0, 10), heldUp });
  }
  return points;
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
