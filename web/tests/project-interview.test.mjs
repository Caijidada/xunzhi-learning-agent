import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anchorOf, fileExcerpts, levels, localChecklist, localQuestion, practiceSources,
  references, scoreParts, selfReview, summary } from '../src/projects/interview.ts'

const book = {path:'server/service.py',text:[
  'def borrow_book(book_id):','    count = inventory.get(book_id, 0)','    if count == 0:',
  '        return "暂无库存"', '    inventory[book_id] = count - 1',
].join('\n')}
const src = fileExcerpts(book)[0]
const card = {...localQuestion(src,'advanced'),difficulty:'advanced',sources:[src],ai:false}

test('AI scores show their correct weights, preserving zeroes and omitting unavailable breakdowns', () => {
  const review = {accuracy:47,evidence:0,reasoning:19,score:66}
  assert.deepEqual(scoreParts(review),[
    {label:'事实准确性',value:47,max:50},
    {label:'代码依据',value:0,max:30},
    {label:'推理与表达',value:19,max:20},
  ])
  assert.deepEqual(scoreParts(selfReview(card,[0,1])),[])
  assert.deepEqual(scoreParts({score:66}),[])
  assert.deepEqual(scoreParts({...review,evidence:undefined}),[])
  assert.deepEqual(scoreParts({...review,reasoning:21,score:68}),[])
  assert.deepEqual(scoreParts({...review,score:100}),[])
})

test('local interview is grounded in the actual definition and lines, without a supplied answer', () => {
  assert.match(card.question,/borrow_book/)
  assert.match(card.question,/第 3 行/)
  assert.match(card.question,/count 为 0 和 1/)
  assert.deepEqual(Object.keys(localQuestion(src,'basic')).sort(),['question','source_ids'])
  assert.doesNotMatch(card.question,/暂无库存/)
  assert.notEqual(localQuestion(src,'basic',0).question,localQuestion(src,'basic',1).question)
  const texts = levels.map(({id})=>localQuestion(src,id).question)
  assert.equal(new Set(texts).size,3)
  assert.match(localChecklist(src,'advanced')[0],/if count == 0/)
  assert.match(localChecklist(src,'advanced')[1],/暂无库存/)
})

test('an exact selection uses its own file and line, and tests both sides of the threshold',()=>{
  const choice={id:'s1',path:'src/Buy.vue',start:64,end:65,text:'if (available < 1) {\n  return false'}
  const task=localQuestion(choice,'basic')
  assert.match(task.question,/Buy.vue/)
  assert.match(task.question,/第 64 行/)
  assert.match(task.question,/0 和 1/)
  assert.match(localChecklist(choice,'advanced')[0],/为 0 时成立，为 1 时不成立/)
})

test('review points cannot be inflated by repeated checks and a retry supersedes one weak result', () => {
  assert.equal(selfReview(card,[]).score,0)
  const weak = selfReview(card,[0,0,4,-1])
  assert.equal(weak.score,33)
  const pass = selfReview(card,[0,1,2])
  assert.equal(pass.score,100)
  const a = {card,answer:'我的回答',review:weak}
  assert.equal(summary([a]).retry.length,1)
  const second = {...card,question:'另一个问题'}
  const result = summary([a,{...a,card:second},{...a,review:pass}])
  assert.equal(result.retry.length,1)
  assert.equal(result.passed,1)
  assert.equal(result.rounds.length,2)
  assert.equal(result.retry[0].card.question,second.question)
})

test('file sampling covers beginning and end, preserving line counts and the source budget', () => {
  const lines = Array.from({length:310},(_,i)=>i===35?'x'.repeat(4000):'const x'+i+' = '+i)
  const sample = fileExcerpts({path:'src/settings.ts',text:lines.join('\n')})
  assert.equal(sample.length,6)
  assert.equal(sample[0].start,1)
  assert.equal(sample.at(-1).end,lines.length)
  assert.ok(sample.reduce((sum,s)=>sum+s.text.length,0) <= 24000)
  sample.forEach(s=>{
    assert.equal(s.text,lines.slice(s.start-1,s.end).join('\n'))
    assert.ok(s.text.length<=4000)
  })
  assert.equal(practiceSources('file',1,[],sample,null,[])[0].start,sample[1].start)
})

test('selection stays first and never falls back to stale sources or unrelated questions', () => {
  const focus = {path:book.path,start:3,end:4}
  const selected = {...focus,id:'s1',text:'    if count == 0:\n        return "暂无库存"'}
  for (const hits of [[],[src],[{...selected,path:'other.py'}],[{...selected,end:5}]]) {
    assert.deepEqual(practiceSources('selection',3,[src],[src],focus,hits),[])
  }
  const sources = practiceSources('selection',2,[src],[src],focus,[selected,{...src,id:'s2'}])
  assert.deepEqual(sources[0],selected)
  assert.deepEqual(anchorOf(sources[0]),focus)
  assert.deepEqual(references(sources,['s2']),[sources[1]])
})

test('project practice prioritizes code, rotates focus and discloses at most six snippets', () => {
  const readme = {...src,path:'README.md'}
  const list = [readme,...Array.from({length:9},(_,i)=>({...src,path:'app'+i+'.py'}))]
  const pool = practiceSources('project',1,list,[],null,[])
  assert.equal(pool.length,6)
  assert.equal(pool[0].path,'app1.py')
  assert.equal(pool[0].id,'s1')
  assert.equal(list[0].path,'README.md')
  assert.equal(practiceSources('project',2,[readme],[],null,[])[0].path,readme.path)
})
