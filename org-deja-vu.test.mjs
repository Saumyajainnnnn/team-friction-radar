import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildKeywordSearchExpression,
  searchWithKeywordFallback,
} from './src/org-deja-vu/search-utils.js';
import { limitText, toPlainText } from './src/org-deja-vu/text-utils.js';

test('builds a bounded keyword fallback without common stop words', () => {
  assert.equal(
    buildKeywordSearchExpression('How did the platform migrate to GraphQL?'),
    'text ~ "platform" OR text ~ "migrate" OR text ~ "graphql"',
  );
});

test('retries an empty exact search using the broader keyword query', async () => {
  const calls = [];
  const match = { key: 'HIST-2' };
  const results = await searchWithKeywordFallback(
    'How did the platform migrate to GraphQL?',
    async (keywordFallback) => {
      calls.push(keywordFallback);
      return keywordFallback ? [match] : [];
    },
  );

  assert.deepEqual(calls, [false, true]);
  assert.deepEqual(results, [match]);
});

test('converts Confluence storage markup to readable text', () => {
  assert.equal(
    toPlainText('<p>Outcome: Done &amp; verified</p><p>Lesson: use &lt;tests&gt;</p>'),
    'Outcome: Done & verified\n\nLesson: use <tests>',
  );
});

test('extracts readable text from Atlassian document format', () => {
  const document = {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Past work' },
        { type: 'hardBreak' },
        { type: 'mention', attrs: { text: '@Alex' } },
      ],
    }],
  };

  assert.equal(toPlainText(document), 'Past work\n@Alex');
});

test('bounds indexed text while retaining a later lessons section', () => {
  const source = `${'Background. '.repeat(400)}\n\nLessons learned\nConfirm permissions before rollout.`;
  const result = limitText(source);

  assert.ok(result.length <= 5000);
  assert.match(result, /Lessons learned/);
  assert.match(result, /Confirm permissions before rollout/);
});
