import assert from 'node:assert/strict'
import {test} from 'node:test'
import {investigate} from '../src/projects/research.ts'
import {createIndex} from '../src/projects/retrieval.ts'
import {buildFlows} from '../src/projects/flow.ts'
import {importLinks} from '../src/projects/imports.ts'

const ctx = {run:'unique',question:'谁在调用写入方法？',history:[]}
const snippet = (id, text='write()')=>({id:'s1',path:'app/'+id+'.py',start:1,end:1,text})
function tools(overrides={}) {
  return {signal:new AbortController().signal, status:()=>{},
    rewrite:async body=>{ assert.deepEqual(body,{run:ctx.run,question:ctx.question}); return {terms:['write'],anchors:[]} },
    local:async ()=>[snippet(1)],decide:async ()=>({action:'insufficient'}), ...overrides}
}

test('browser tools return the definition or a real call site, excluding imports and similar names',()=>{
  const files = [
    {path:'store.py',text:'def persist():\n    pass'},
    {path:'handler.py',text:'from store import persist\ndef handle():\n    persist()'},
    {path:'unused.py',text:'from store import persist'},
    {path:'more.py',text:'def persist_copy(): pass'},
  ]
  const index = createIndex(files)
  const edges = buildFlows(files,importLinks(files)).edges
  assert.deepEqual(index.lookup('callers','persist',edges).map(s=>s.path),['handler.py'])
  assert.deepEqual(index.lookup('definition','persist',edges).map(s=>s.path),['store.py'])
  assert.deepEqual(index.lookup('search','../.env',edges),[])
  assert.deepEqual(index.lookup('run','persist',edges),[])
})

test('tool use is capped at five decisions; rounds preserve source ids and include empty tool results',async()=>{
  const steps = [],lookups=[]
  const result = await investigate(ctx,tools({
    local:async t=>{lookups.push(t.action);return [snippet(1)]},
    decide:async body=>{steps.push(body);return {action:'callers',query:'load'+body.round}},
  }))
  assert.equal(steps.length,5)
  assert.deepEqual(lookups,['rank','callers','callers','callers','callers'])
  assert.deepEqual(steps.map(s=>s.trail.length),[0,1,2,3,4])
  assert.equal(steps[4].trail[0].added,0)
  assert.ok(result.insufficient && !result.response)
})

test('limit applies to all shared snippets, repeated tool requests stop and focus stays s1', async()=>{
  const focus = {path:'app/0.py',start:1,end:1}
  let counter = 0
  const result = await investigate({...ctx,focus},tools({
    local:async ()=>Array.from({length:12},()=>snippet(counter++,'x'.repeat(4000))),
    decide:async body=>{
      assert.equal(body.focus_id,'s1')
      assert.deepEqual(body.sources[0],snippet(0,'x'.repeat(4000)))
      return {action:'search',query:'load'}
    },
  }))
  assert.equal(result.sources.length,6)
  assert.equal(counter,24)
  assert.deepEqual(result.sources.map(s=>s.id),['s1','s2','s3','s4','s5','s6'])
})

test('abstention, invalid output fallback, failed budget and cancellation do not make unwanted calls',async()=>{
  const fail = ()=>assert.fail('must not send')
  const result=await investigate(ctx,tools({
    rewrite:async()=>{throw Object.assign(new Error(),{code:'OUTPUT_INVALID'})},
    local:async t=>{assert.equal(t.rewrite,undefined);return []}, decide:fail,
  }))
  assert.equal(result.sources.length,0)
  await assert.rejects(investigate(ctx,tools({rewrite:async()=>{throw new Error('budget')},local:fail})),/budget/)
  const controller = new AbortController()
  await assert.rejects(investigate(ctx,tools({
    signal:controller.signal, local:async()=>{controller.abort();return [snippet(1)]},decide:fail,
  })),{name:'AbortError'})
})

test('a cross-file question can resolve after the first lookup with only cited evidence',async()=>{
  const result=await investigate(ctx,tools({
    local:async t=>t.action==='rank'?[snippet(1)]:[snippet(1),snippet(2,'def write(): pass')],
    decide:async body=>body.round===1 ? {action:'definition',query:'write'} :
      {action:'answer',blocks:[{title:'写入',body:'空实现',source_ids:['s2']}],claims:[{index:0,source_id:'s2',quote:'pass',verdict:'supported'}]},
  }))
  assert.equal(result.sources[1].id,'s2')
  assert.deepEqual(result.response.blocks[0].source_ids,['s2'])
  assert.ok(result.trace.some(label=>label.includes('新增 1 段')))
})

test('a deictic follow-up can reuse previously cited sources, unrelated topics cannot',async()=>{
  const previous = [snippet(7)]
  const ask = question=>investigate({...ctx, question, previous}, tools({
    rewrite:async()=>({terms:[],anchors:[]}),local:async()=>[],
  }))
  assert.equal((await ask('它的调用方还有哪些？')).sources[0].path,previous[0].path)
  assert.equal((await ask('下一班火车几点开？')).sources.length,0)
})

test('searching for callers of a parameter cannot accidentally return callers of its function',()=>{
  const files = [{path:'app.py',text:'def save(payload):\n    pass\nsave(1)'}]
  const edges = buildFlows(files,importLinks(files)).edges
  const index = createIndex(files)
  assert.equal(index.lookup('callers','save',edges).length,1)
  assert.deepEqual(index.lookup('callers','payload',edges),[])
})
