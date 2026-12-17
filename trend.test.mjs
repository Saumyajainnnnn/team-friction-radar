import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRanges, weeklyTrend, currentCost, trendSummary } from './src/trendMath.js';

const NOW = '2026-03-29T00:00:00Z';

test('overlapping ranges for one item count once', () => {
  assert.deepEqual(mergeRanges([[5, 9], [1, 3], [2, 6], [10, 10]]), [[1, 9]]);
});

test('current cost sums open waits per cause, most expensive first', () => {
  const episodes = [
    { key: 'APP-1', cause: 'Blocked by PLAT-1', start: '2026-03-19T00:00:00Z', end: null },
    { key: 'APP-2', cause: 'Blocked by PLAT-1', start: '2026-03-22T00:00:00Z', end: null },
    { key: 'APP-3', cause: 'Waiting for a decision', start: '2026-03-27T00:00:00Z', end: null },
    { key: 'APP-4', cause: 'Reopened work', start: '2026-03-01T00:00:00Z', end: '2026-03-05T00:00:00Z' },
  ];
  const { total, causes } = currentCost(episodes, NOW);
  assert.deepEqual(causes, [
    { cause: 'Blocked by PLAT-1', items: 2, teamDays: 17 },
    { cause: 'Waiting for a decision', items: 1, teamDays: 2 },
  ]);
  assert.equal(total, 19);
});

test('an item held up by two causes at once is not double counted in the total', () => {
  const episodes = [
    { key: 'APP-1', cause: 'Blocked by PLAT-1', start: '2026-03-19T00:00:00Z', end: null },
    { key: 'APP-1', cause: 'Waiting for an approval', start: '2026-03-24T00:00:00Z', end: null },
  ];
  assert.equal(currentCost(episodes, NOW).total, 10);
});

test('weekly trend counts items held up at week end and days lost in the week', () => {
  const episodes = [
    { key: 'APP-1', cause: 'x', start: '2026-03-08T00:00:00Z', end: '2026-03-18T00:00:00Z' },
    { key: 'APP-2', cause: 'y', start: '2026-03-20T00:00:00Z', end: null },
  ];
  const weeks = weeklyTrend(episodes, NOW, 3);
  assert.deepEqual(weeks, [
    { week: '2026-03-15', heldUp: 1, teamDays: 7 },
    { week: '2026-03-22', heldUp: 1, teamDays: 5 },
    { week: '2026-03-29', heldUp: 1, teamDays: 7 },
  ]);
  assert.equal(trendSummary(weeks), 'Held-up items 1 -> 1 since 2026-03-15 (flat).');
});

test('no summary without at least two weeks', () => {
  assert.equal(trendSummary([{ week: '2026-03-29', heldUp: 2, teamDays: 3 }]), null);
});
