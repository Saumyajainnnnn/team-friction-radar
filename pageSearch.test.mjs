import test from 'node:test';
import assert from 'node:assert/strict';
import { titleIndex, titleMatches, withPageFallback, readConfluence } from './src/frontend/main-ui-kit/pageSearch.js';
import { historyFor } from './src/frontend/main-ui-kit/historyData.js';

const denied = () => readConfluence({ok:false, status:403});
const base = 'https://example.atlassian.net';
const items = [{key:'T-1',summary:'Login provider migration'}];

test('viewer listing is paginated, deduplicated and shared by concurrent findings', async () => {
  const cursors = [];
  const list = titleIndex(async cursor => {
    cursors.push(cursor);
    const page = {id:'5',title:'Login provider'};
    return cursor ? {results:[page,{id:'9',title:'Login only'}]} :
      {results:[page,{id:'8',title:'Login provider',status:'archived'}],_links:{next:'/pages?cursor=a%2Bb'}};
  });
  const [index, again] = await Promise.all([list(), list()]);
  assert.deepEqual(cursors,[undefined,'a+b']);
  assert.equal(index,again);
  assert.equal(index.results.length,2);
  assert.equal(titleMatches(index,['login','provider']).length,1);
});

test('a forbidden CQL search can still show a visible linked decision', async () => {
  const doc = {type:'doc',content:[{type:'heading',content:[{type:'text',text:'Completed'}]}]};
  const list = titleIndex(async () => ({results:[{id:'9',title:'Login provider'}]}));
  const page = async id => ({id,body:{atlas_doc_format:{value:JSON.stringify(doc)}}});
  const [match] = await historyFor(items,denied,denied,base,{list,page});
  assert.equal(match.outcome,'Completed');
  assert.equal(match.url,base+'/wiki/pages/viewpage.action?pageId=9');
  const [restricted] = await historyFor(items,denied,denied,base,{list,page:denied});
  assert.equal(restricted.unavailable,true);
  assert.equal(restricted.outcome,undefined);
});

test('no access remains an error and a failed listing can be retried', async () => {
  let calls = 0;
  const list = titleIndex(() => ++calls === 1 ? denied() : {results:[]});
  await assert.rejects(historyFor(items,denied,denied,base,{list}),{status:403});
  assert.deepEqual(await historyFor(items,denied,denied,base,{list}),[]);
});

test('empty search and throttling never trigger extra requests', async () => {
  assert.deepEqual(await withPageFallback(async () => [],assert.fail),[]);
  await assert.rejects(withPageFallback(() => readConfluence({ok:false,status:429}),assert.fail),{status:429});
});
