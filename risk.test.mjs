import test from 'node:test';
import assert from 'node:assert/strict';
import { assessRisk, outcomeOf, reasonOf, topicWords } from './src/riskMath.js';

const item = (title, fullText, status = 'Done', resolution = 'Done') =>
  ({ title, url: `https://example.atlassian.net/browse/${title}`, fullText, status, resolution });

test('keeps only the meaningful words of a topic', () => {
  assert.deepEqual(topicWords('How risky is moving login to a new identity provider?'),
    ['login', 'identity', 'provider']);
});

test('reads cancelled work even when it was closed as Done', () => {
  assert.equal(outcomeOf(item('a', 'Spike done. Q3 planning: dropping this.')), 'stopped');
  assert.equal(outcomeOf(item('a', '', 'Closed', "Won't Do")), 'stopped');
});

test('the most recent phrase wins', () => {
  assert.equal(outcomeOf(item('a', 'Parked until Q2. Picked up again. Shipped.')), 'finished');
  assert.equal(outcomeOf(item('a', 'Shipped the beta. Cancelled after feedback.')), 'stopped');
});

test('work still in progress is not evidence', () => {
  assert.equal(outcomeOf(item('a', 'Working on it', 'In Progress', null)), null);
});

test('finds the reason, or admits it is unclear', () => {
  assert.equal(reasonOf('Vendor came back with the renewal quote'), 'Cost');
  assert.equal(reasonOf('We stopped.'), null);
});

test('gives a verdict, main reason and advice', () => {
  const result = assessRisk('Move login to new identity provider', [
    item('Login page redesign', 'Shipped.'),
    item('Move login to identity provider', 'Budget moved. Dropping this.'),
    item('Login with partner provider', 'Quote doubled. Cancelled.'),
    item('Dark mode', 'Cancelled.'),
  ]);
  assert.equal(result.risk, 'High');
  assert.equal(result.summary, '2 of 3 similar past efforts did not finish, including the closest match.');
  assert.equal(result.mainReason, 'Cost');
  assert.match(result.advice, /price/);
  assert.equal(result.evidence[0].title, 'Move login to identity provider');
});

test('a close match counts more than loose ones', () => {
  const loose = [item('Login page redesign', 'Shipped.'), item('Login session store', 'Rolled out.')];
  const close = item('Move login to identity provider', 'Cancelled.');
  assert.equal(assessRisk('login identity provider', [...loose, close]).risk, 'High');
  // The same cancelled work is only a loose match for a different topic.
  assert.equal(assessRisk('login page redesign', [...loose, close]).risk, 'Low');
});

test('refuses to judge from a single example', () => {
  assert.equal(assessRisk('Search revamp', [item('Search revamp', 'Cancelled')]).risk, 'Unknown');
});
