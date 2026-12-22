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
import { decision, historyFor, overview } from './src/frontend/main-ui-kit/historyData.js';

function pageRecord(lines, creator) {
  const content = lines.map(text => ({type:'paragraph', content:[{type:'text',text}]}));
  return {id:'7',body:{atlas_doc_format:{value:JSON.stringify({type:'doc',content})}},
    history:{createdBy:creator}};
}

test('extracts historical evidence without naming inactive users', () => {
  const example = pageRecord(['Fictional case study for Team Friction Radar', 'Cancelled',
    'The supplier doubled prices. Keep the current system. Check costs first.',
    'Reason category · Priority changed'], {type:'known',accountStatus:'inactive',displayName:'Former author'});
  const result = decision(example);
  assert.equal(result.confidence, 'High');
  assert.equal(result.reason, 'Priority changed');
  assert.equal(result.lesson, 'Check costs first.');
  assert.equal(result.evidence, 'The supplier doubled prices. Keep the current system.');
  assert.equal(result.author, undefined);
});

test('does not guess from unrelated text or conflicting outcomes', () => {
  assert.equal(decision(pageRecord(['Cancelled','Completed'])).confidence, 'Low');
  assert.equal(decision(pageRecord(['Outcome: Deferred'])).confidence, 'Medium');
  const result = decision(pageRecord(['The proposal might be cancelled.'], {type:'known',displayName:'Sam'}));
  assert.equal(result.outcome, undefined);
  assert.equal(result.reason, undefined);
  assert.equal(result.author, 'Sam');
});

test('loads only ranked page IDs and keeps links on detail failure', async () => {
  const items = [{key:'A-1',summary:'Login provider migration'}];
  const search = async () => ({_links:{base:'https://example.atlassian.net/wiki'},results:[
    {content:{id:'7',title:'Login provider'}},{content:{id:'9',title:'Unrelated'}}
  ]});
  let query;
  const rows = await historyFor(items, search, async cql => {
    query = cql;
    return {results:[pageRecord(['Completed','Reason: Funding approved','Lesson: Check budget.'])]};
  });
  assert.equal(query,'type = page AND id in (7)');
  assert.equal(rows[0].confidence,'High');
  const denied = await historyFor(items, search, async () => { throw new Error('403'); });
  assert.equal(denied[0].url, rows[0].url);
  assert.equal(denied[0].unavailable,true);
  assert.equal(denied[0].reason,undefined);
});

test('dashboard counts overlapping work only once and sorts by reach', () => {
  const item = {key:'K-1'};
  const result = overview([{items:[item,item]},{items:[item,{key:'K-2'}]}]);
  assert.equal(result.affected,2);
  assert.deepEqual(result.groups.map(g=>g.count),[2,1]);
});

test('missing Graph edges preserve other visible pull requests', () => {
  const node = {url:'https://example.org/pr/4',title:'Visible pull request'};
  const edges = [null, {node:null}, {node:{}}, {node}];
  assert.deepEqual(contributions({data:{requests:{edges}}}).map(row => row.title), [node.title]);
});

import { lookupPullRequests } from './src/frontend/main-ui-kit/graph.js';

test('partial Graph errors keep usable author and review fields', async () => {
  const node = { url:'https://example.org/p/1', author:{name:'Ana'},
    reviewers:[null,{approvalStatus:'APPROVED',user:{name:'Jo'}}] };
  const reply = {errors:[{path:['requests','edges',1]}],data:{requests:{edges:[{node},null]}}};
  const result = await lookupPullRequests(async () => reply, {key:'A-1'}, []);
  assert.equal(result.rows[0].author, 'Ana');
  assert.deepEqual(result.rows[0].reviews, ['Jo (approved)']);
  assert.match(result.message, /unavailable/);
});

test('failed Graph lookup can only reuse the selected work item from this scan', async () => {
  const records = [{issue:{key:'A-1'},pullRequests:[{url:'https://example.org/p/2',authorDisplayName:'Ann'}]}];
  const fail = async () => { throw new Error('Unavailable'); };
  const result = await lookupPullRequests(fail, {key:'A-1'}, records);
  assert.equal(result.rows[0].author, 'Ann');
  assert.match(result.message, /project scan/);
  await assert.rejects(lookupPullRequests(fail, {key:'A-2'}, records));
});

import { developmentSummary } from './src/frontend/main-ui-kit/graph.js';

test('Jira cached development counts are separate from Graph details', () => {
  const overall = {count:2,state:'OPEN',stateCount:2};
  const data = {cachedValue:{summary:{pullrequest:{overall}}},isStale:true};
  assert.equal(developmentSummary('{pullrequest={}, json=' + JSON.stringify(data) + '}'), 'Jira cached summary: 2 open pull requests.');
  assert.equal(developmentSummary('bad'), '');
});

test('throttling is distinct from access failure', async () => {
  const result = await lookupPullRequests(async () => ({errors:[{message:'Rate limit exceeded'}]}), {key:'A-1'}, []);
  assert.match(result.message, /rate limited/);
});

test('missing person fields permit a single links-only retry', async () => {
  let calls = 0;
  const result = await lookupPullRequests(async query => {
    if (++calls === 1) return { errors:[{message:'returned a null value'}] };
    assert.doesNotMatch(query, /author|reviewers/);
    return {data:{requests:{edges:[{node:{title:'Example',url:'https://example.org/pr/1'}}]}}};
  }, {key:'A-1'}, []);
  assert.equal(calls, 2);
  assert.equal(result.rows[0].title, 'Example');
});

import { recoverLinkedPage } from './src/linked-page.js';

test('a null Graph node reported by One Atlas does not stop sync', () => {
  const message = "The field at path '/jiraWorkItemLinkedExternalPullRequests/edges[0]/node' was declared as a non null type, but returned a null value.";
  const errors = [{message}];
  assert.deepEqual(recoverLinkedPage({errors, data:null}), {
    edges:[], pageInfo:{hasNextPage:false}, incomplete:true
  });
  const edge = {node:{id:'pr1'}};
  const page = {edges:[null,edge],pageInfo:{hasNextPage:true,endCursor:'next'}};
  const result = recoverLinkedPage({errors,data:{jiraWorkItemLinkedExternalPullRequests:page}});
  assert.deepEqual(result.edges,[edge]);
  assert.equal(result.pageInfo.endCursor,'next');
  assert.equal(result.incomplete,true);
});

test('denials and throttling do not become empty Graph pages', () => {
  for (const message of ['Forbidden','Rate limit exceeded','Invalid query']) {
    assert.equal(recoverLinkedPage({errors:[{message}]}),null);
  }
});
