import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replayInfo } from '../src/projects/interview.ts'
import { addBookmark, canReplay, replayCard, copyVersion, emptyPage, identifyProject, locate, mark, matchingItems, otherVersions,
  practiceRecord, questionRecord, readPage, writePage } from '../src/projects/memory.ts'

class BrowserStore extends Map {
  get length() { return this.size }
  getItem(key) { return this.get(key) ?? null }
  setItem(key, value) { this.set(key,value) }
  removeItem(key) { this.delete(key) }
  key(index) { return [...this.keys()][index] ?? null }
}
const files = [
  {path:'src/service.ts', text:'class Library {\n  private stock = 5\n}'},
  {path:'app.ts', text:'const app = boot()'},
]
const primary = {path:files[0].path,start:2,end:2}
const alternate = {path:files[1].path,start:1,end:1}

test('no write by default, exact project reopens even when browser file order differs',async()=>{
  const store=new BrowserStore()
  const key=await identifyProject('book',files)
  const page=readPage(store,key.key,'book')
  assert.equal(page.enabled,false)
  assert.equal(store.length,0)
  page.last=mark(key,primary)
  page.read.push(page.last)
  page.enabled=true
  const stored=writePage(store,key.key,page)
  const again=await identifyProject('book',[...files].reverse())
  const reopened=readPage(store,again.key,'book')
  assert.deepEqual(reopened,stored)
  assert.deepEqual(locate(again,reopened.last),primary)
  assert.equal(again.files.size,2)
  assert.notEqual((await identifyProject('other',files)).key,again.key)
  assert.throws(()=>readPage(store,key.key,'other'))
})

test('same name with changed content is isolated and can be explicitly linked without stale jumps',async()=>{
  const store=new BrowserStore()
  const before=await identifyProject('book',files)
  const after=await identifyProject('book',[{...files[0],text:'new header\n'+files[0].text},files[1]])
  const page=emptyPage('book')
  page.last=mark(before,primary)
  page.read=[page.last,mark(before,alternate)]
  const bookmark=addBookmark(page,page.last,'库存从哪来？')
  writePage(store,before.key,page)
  assert.notEqual(after.key,before.key)
  assert.deepEqual(readPage(store,after.key,'book').items,[])
  assert.deepEqual(otherVersions(store,after).map(v=>v.key),[before.key])
  assert.deepEqual(otherVersions(store,await identifyProject('reader',files)),[])
  const migrated=copyVersion(page,after)
  assert.equal(migrated.last,undefined)
  assert.deepEqual(migrated.read.map(p=>p.path),['app.ts'])
  assert.equal(migrated.items[0].note,bookmark.note)
  assert.equal(locate(after,migrated.items[0].places[0]),undefined)
  assert.equal(locate(await identifyProject('book',[files[1]]),page.last),undefined)
  assert.deepEqual(locate(after,migrated.read[0]),alternate)
  assert.equal(mark(before,{...primary,end:10}),undefined)
  assert.equal(mark(before,{...primary,start:0}),undefined)
  assert.equal(mark(before,{...primary,start:3}),undefined)
  assert.equal(mark(before,{...alternate,start:1.2}),undefined)
})

test('only user-facing answers and cited locations survive, no raw retrieved source or unrelated context',async()=>{
  const key=await identifyProject('book',files)
  const sources=[{...primary,id:'s1',text:files[0].text},{...alternate,id:'s2',text:files[1].text},
    {id:'s3',text:'unrelated',...primary,start:1}]
  const turn={question:'如何查询库存？',sources,focus:sources[0]}
  assert.equal(questionRecord(key,turn),undefined)
  const item=questionRecord(key,{...turn,response:{blocks:[
    {title:'查库存',body:'先判断是否有书。',source_ids:['s1']},
    {title:'应用入口',body:'初始化数据。',source_ids:['s1','s2']},
  ]}})
  assert.deepEqual(item.places.map(p=>locate(key,p)),[primary,alternate])
  assert.match(item.body,/应用入口 \[1\] \[2\]/)
  assert.ok(!JSON.stringify(item).includes('private stock'))
  assert.ok(!JSON.stringify(item).includes('boot()'))
  assert.ok(!JSON.stringify(item).includes('unrelated'))
  const interview=practiceRecord(key,{anchor:sources[1],question:'解释调用流程',answer:'调用 API',feedback:'补充异常情况',score:76})
  assert.equal(interview.score,76)
  assert.match(interview.body,/调用 API/)
  assert.ok(!JSON.stringify(interview).includes('boot()'))
  assert.equal(practiceRecord(key,{anchor:{...alternate,end:10}}),undefined)
  const page=emptyPage('book')
  const saved=addBookmark(page,mark(key,alternate),'入口')
  const repeat=addBookmark(page,mark(key,alternate),'repeated')
  assert.equal(saved.id,repeat.id)
  assert.equal(page.items.length,1)
  saved.mastered=true
  const entries=[item,interview,saved]
  assert.deepEqual(matchingItems(entries,'review',''),[item,interview])
  assert.deepEqual(matchingItems(entries,'all','异常情况'),[interview])
  assert.deepEqual(matchingItems(entries,'question','SERVICE.ts'),[item])
  assert.deepEqual(matchingItems(entries,'bookmark','入口'),[saved])
})

test('replay rebuilds the exact round without archiving source or revealing the old answer and rejects stale context',async()=>{
  const key=await identifyProject('book',files)
  const card={ai:true,difficulty:'advanced',question:'讲讲这个边界情况',source_ids:['s1'],sources:[
    {...primary,id:'s1',text:'  private stock = 5'},
    {...alternate,id:'s2',text:'const app = boot()'},
  ]}
  const result={anchor:primary,question:card.question,answer:'旧作答',feedback:'上一轮点评',score:61,replay:replayInfo(card)}
  const item=practiceRecord(key,result)
  const stored=JSON.stringify(item)
  assert.doesNotMatch(stored,/private stock|boot\(\)/)
  assert.deepEqual(replayCard(key,files,JSON.parse(stored)),card)
  assert.equal(canReplay(key,{...item,replay:undefined}),false)
  assert.equal(canReplay(key,{...item,replay:{...item.replay,cited:[0,3]}}),false)
  const changed=[files[0],{...files[1],text:'const app = changed()'}]
  const updated=await identifyProject('book',changed)
  assert.ok(locate(updated,item.places[0]))
  assert.equal(replayCard(updated,changed,item),undefined)
})

test('pausing, clearing or changing a record is respected by later writes from stale tabs',async()=>{
  const store=new BrowserStore()
  const {key}=await identifyProject('book',files)
  const original=writePage(store,key,{...emptyPage('book'),enabled:true})
  const paused=writePage(store,key,{...original,enabled:false})
  assert.equal(readPage(store,key,'book').enabled,false)
  assert.throws(()=>writePage(store,key,original),/stale/)
  store.removeItem(key)
  assert.throws(()=>writePage(store,key,paused),/stale/)
  assert.equal(store.length,0)
  store.setItem(key,JSON.stringify({...paused,items:[{}]}))
  assert.throws(()=>readPage(store,key,'book'),/invalid/)
  assert.throws(()=>writePage(store,key,original),/invalid/)
})
