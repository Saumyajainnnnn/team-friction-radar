import test from 'node:test';
import assert from 'node:assert/strict';
import { keywords, searchPath, pages, contributions } from './src/frontend/main-ui-kit/evidence.js';

test('CQL syntax cannot escape quoted search terms', () => {
  const words = keywords('Login " OR ( API ) AND login');
  assert.deepEqual(words, ['login', 'api']);
  assert.equal(decodeURIComponent(searchPath(words).split('cql=')[1]),
    'type = page AND text ~ "login" AND text ~ "api" ORDER BY lastmodified DESC');
  assert.throws(() => searchPath(keywords('!!!')));
});

test('term count is bounded and Unicode is preserved', () => {
  assert.deepEqual(keywords('café beta gamma delta echo foxtrot golf'),
    ['café', 'beta', 'gamma', 'delta', 'echo', 'foxtrot']);
});

test('links use the current site and a numeric page id', () => {
  const result = pages([{content:{id:'7',title:'Login'},lastModified:'2025-04-01T10:00Z'},
    {content:{id:'../bad'}}], 'https://example.atlassian.net');
  assert.deepEqual(result, [{title:'Login',date:'2025-04-01',
    url:'https://example.atlassian.net/wiki/pages/viewpage.action?pageId=7'}]);
});

test('omit pending reviewers, unsafe URLs and duplicate graph results', () => {
  const data = { url:'https://example.org/pr/1', reviewers:[
    {approvalStatus:'APPROVED',user:{displayName:'Ana'}},
    {approvalStatus:'UNAPPROVED',user:{displayName:'Bo'}},
    {approvalStatus:'NEEDSWORK',user:{displayName:'Cal'}}
  ]};
  const nodes = [{data},{data},{data:{url:'javascript:bad'}}];
  const node = {columns:[{key:'requests',value:{nodes}}]};
  const rows = contributions({data:{customQuery:{edges:[{node}]}}});
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].reviews, ['Ana (approved)', 'Cal (requested changes)']);
});

test('distinguish empty results from denied or malformed responses', () => {
  const data = {customQuery:{edges:[]}};
  assert.deepEqual(contributions({data}), []);
  assert.throws(() => contributions({data,errors:[{}]}));
  assert.throws(() => contributions({}));
});
