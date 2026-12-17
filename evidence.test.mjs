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
  const edges = [{node:data},{node:data},{node:null},{node:{url:'javascript:bad'}}];
  const rows = contributions({data:{requests:{edges}}});
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].reviews, ['Ana (approved)', 'Cal (requested changes)']);
});

test('distinguish empty results from denied or malformed responses', () => {
  const data = {requests:{edges:[]}};
  assert.deepEqual(contributions({data}), []);
  assert.throws(() => contributions({data,errors:[{}]}));
  assert.throws(() => contributions({}));
});

import { findingSearch, rankPages } from './src/frontend/main-ui-kit/evidence.js';

test('matching ignores demo labels and requires evidence from a single issue', () => {
  const { topics } = findingSearch([
    {key:'A-1',summary:'[Radar demo] Approve login provider callback'},
    {key:'A-2',summary:'Review profile export'}
  ]);
  const good = {url:'1', title:'Login provider migration'};
  const result = rankPages(topics, [
    {url:'2',title:'[Radar demo] Approval request'},
    {url:'3',title:'Login export'}, good, good,
    {url:'4',title:'Login provider callback contract'}
  ]);
  assert.deepEqual(result.map(page => page.url), ['4','1']);
  assert.equal(result[0].key, 'A-1');
});

test('short topics skip search and CQL operators cannot change the query', () => {
  assert.equal(findingSearch([{summary:'[Radar demo] Approve login'}]), null);
  const {path} = findingSearch([{summary:'Login " OR provider'}]);
  assert.equal(decodeURIComponent(path.split('cql=')[1]),
    'type = page AND (title ~ "login" OR title ~ "provider") ORDER BY lastmodified DESC');
});
import { query } from './src/frontend/main-ui-kit/graph.js';

test('uses the curated pull request connection without a saved key', () => {
  assert.match(query, /requests:\s*jiraWorkItemLinkedExternalPullRequests\(id: \$id, first: 25\)/);
  assert.doesNotMatch(query, /queryKey|customQuery/);
  const node = { title: 'Gateway callback', author: { displayName: 'Alex' }, url: 'https://example.org/pr/7' };
  const rows = contributions({ data: { requests: { edges: [{node}] } } });
  assert.deepEqual(rows, [{ title: node.title, author: 'Alex', url: node.url, reviews: [] }]);
});
