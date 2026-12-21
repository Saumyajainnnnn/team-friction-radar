import test from 'node:test';
import assert from 'node:assert/strict';
import { median, labelWait, linkAddedAt, assess, explain, daysBetween } from './src/forecastMath.js';

test('median ignores order and evens round to whole days', () => {
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([4, 1, 2, 9]), 3);
  assert.equal(median([]), null);
});

test('label wait runs from label added to label removed', () => {
  const histories = [
    { created: '2026-03-10T09:00Z', items: [{ field: 'labels', fromString: 'api-approval', toString: '' }] },
    { created: '2026-03-01T09:00Z', items: [{ field: 'labels', fromString: '', toString: 'api-approval' }] },
  ];
  const wait = labelWait(histories, 'api-approval', '2026-02-20T09:00Z');
  assert.deepEqual(wait, { start: '2026-03-01T09:00Z', end: '2026-03-10T09:00Z' });
  assert.equal(daysBetween(wait.start, wait.end), 9);
});

test('label present from creation starts at creation and ends at resolution', () => {
  const wait = labelWait([], 'needs-info', '2026-01-01T00:00Z', '2026-01-05T00:00Z');
  assert.deepEqual(wait, { start: '2026-01-01T00:00Z', end: '2026-01-05T00:00Z' });
});

test('blocker link start comes from the Link changelog entry', () => {
  const histories = [{ created: '2026-02-03T00:00Z', items: [{ field: 'Link', toString: 'This issue is blocked by PLAT-1' }] }];
  assert.equal(linkAddedAt(histories, 'PLAT-1', '2026-02-01T00:00Z'), '2026-02-03T00:00Z');
  assert.equal(linkAddedAt(histories, 'PLAT-9', '2026-02-01T00:00Z'), '2026-02-01T00:00Z');
});

test('fewer than three examples gives no guess', () => {
  const r = assess({ waited: 3, history: [5, 7], start: '2026-03-01', deadline: null, now: '2026-03-04' });
  assert.equal(r.risk, 'Not enough history');
  assert.equal(r.typical, null);
});

test('expected clear after the deadline is likely to slip', () => {
  const r = assess({ waited: 6, history: [9, 8, 10], start: '2026-03-01', deadline: '2026-03-09', now: '2026-03-07' });
  assert.equal(r.risk, 'Likely to slip');
  assert.equal(r.expectedClear, '2026-03-10');
  assert.equal(explain('API approvals', 6, r, 'the sprint'),
    'API approvals usually take 9 days here (3 past examples); this has waited 6, the sprint ends in 2 days -> likely to slip.');
});

test('waiting longer than usual without a deadline is at risk, otherwise on track', () => {
  const base = { history: [2, 3, 4], start: '2026-03-01', deadline: null, now: '2026-03-06' };
  assert.equal(assess({ ...base, waited: 5 }).risk, 'At risk');
  assert.equal(assess({ ...base, waited: 1 }).risk, 'On track');
});
