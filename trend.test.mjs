import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeRanges, weeklyTrend, trendSummary } from './src/trendMath.js';

const NOW = '2026-03-29T00:00:00Z';

test('overlapping ranges for one item count once', () => {
  assert.deepEqual(mergeRanges([[5, 9], [1, 3], [2, 6], [10, 10]]), [[1, 9]]);
});

test('weekly trend counts items held up at the end of each week', () => {
  const episodes = [
    { key: 'APP-1', cause: 'x', start: '2026-03-08T00:00:00Z', end: '2026-03-18T00:00:00Z' },
    { key: 'APP-2', cause: 'y', start: '2026-03-20T00:00:00Z', end: null },
    { key: 'APP-2', cause: 'z', start: '2026-03-21T00:00:00Z', end: null },
  ];
  const weeks = weeklyTrend(episodes, NOW, 3);
  assert.deepEqual(weeks, [
    { week: '2026-03-15', heldUp: 1 },
    { week: '2026-03-22', heldUp: 1 },
    { week: '2026-03-29', heldUp: 1 },
  ]);
  assert.equal(trendSummary(weeks), 'Held-up items 1 -> 1 since 2026-03-15 (flat).');
});

test('summary says improving when fewer items are held up', () => {
  assert.equal(trendSummary([{ week: '2026-03-01', heldUp: 9 }, { week: '2026-03-29', heldUp: 4 }]),
    'Held-up items 9 -> 4 since 2026-03-01 (improving).');
});

test('no summary without at least two weeks', () => {
  assert.equal(trendSummary([{ week: '2026-03-29', heldUp: 2 }]), null);
});
