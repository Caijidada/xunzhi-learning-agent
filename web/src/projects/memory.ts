import type { Anchor, ProjectFile, Snippet } from './retrieval'
import type { Answer } from './useProject'
import type { Card, Difficulty, Practice } from './interview'
export type { Practice } from './interview'

export type Turn = { question:string; response?:Answer; sources:Snippet[]; focus?:Anchor }
export type Place = Anchor & { digest:string }
export type MemoryItem = {
  id:string; kind:'bookmark'|'question'|'practice'; date:number; title:string; note:string
  mastered:boolean; places:Place[]; body:string; score?:number
  replay?:{ ai:boolean; difficulty:Difficulty; cited:number[] }
}
export type MemoryPage = {
  version:1; name:string; enabled:boolean; updated:number; revision:string
  last?:Place; read:Place[]; items:MemoryItem[]
}
export type ProjectKey = {
  name:string; prefix:string; key:string
  files:Map<string, { digest:string; lines:number }>
}
type StoragePort = Pick<Storage,'getItem'|'setItem'|'removeItem'|'key'|'length'>

async function digest(text:string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2,'0')).join('')
}

// Browsers expose neither a canonical folder path nor an inode. Only reload an
// exact snapshot automatically. Other snapshots must be linked explicitly.
export async function identifyProject(name:string, files:ProjectFile[]):Promise<ProjectKey> {
  const versions: [string, {digest:string; lines:number}][] = []
  for (let i = 0; i < files.length; i += 24) {
    const part = await Promise.all(files.slice(i, i + 24).map(async file => ({
      path:file.path, digest:await digest(file.text), lines:file.text.split('\n').length,
    })))
    for (const {path,digest,lines} of part) versions.push([path,{digest,lines}])
  }
  versions.sort(([a],[b])=>a===b?0:a<b?-1:1)
  const prefix = 'xunzhi:reader:v1:' + await digest(name) + ':'
  return {name,prefix,key:prefix + await digest(JSON.stringify(versions)),files:new Map(versions)}
}

export function emptyPage(name:string):MemoryPage {
  return {version:1,name,enabled:false,updated:0,revision:'',read:[],items:[]}
}

// Never spread a Snippet into a saved anchor. It contains the complete excerpt.
export function mark(project:ProjectKey, anchor:Anchor):Place|undefined {
  const {path,start,end} = anchor
  const file = project.files.get(path)
  if (!file || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || start > end || end > file.lines) return
  return {path,start,end,digest:file.digest}
}

export function locate(project:ProjectKey, saved:Place):Anchor|undefined {
  const valid = mark(project,saved)
  if (valid?.digest === saved.digest && valid) return {path:valid.path,start:valid.start,end:valid.end}
}

export function samePlace(a:Place|undefined,b:Place) {
  return !!a && a.digest===b.digest && a.path===b.path && a.start===b.start && a.end===b.end
}

function entry(kind:MemoryItem['kind'], title:string, places:Place[], body=''):MemoryItem {
  return {id:crypto.randomUUID(),kind,date:Date.now(),title,note:'',places,body,mastered:false}
}

export function addBookmark(page:MemoryPage, place:Place, note:string) {
  const existing = page.items.find(i=>i.kind==='bookmark' && samePlace(i.places[0],place))
  if (existing) return existing
  const item = entry('bookmark',place.path.split('/').pop() || place.path,[place])
  item.note = note.trim()
  page.items.unshift(item)
  return item
}

export function questionRecord(project:ProjectKey, turn:Turn) {
  if (!turn.response) return
  const places:Place[] = []
  function reference(anchor:Anchor) {
    const place = mark(project,anchor)
    if (!place) return
    const index = places.findIndex(p=>samePlace(p,place))
    return index < 0 ? places.push(place) : index + 1
  }
  if (turn.focus) reference(turn.focus)
  const body = turn.response.blocks.map(block => {
    const refs = new Set<number>()
    for (const id of block.source_ids) {
      const source = turn.sources.find(s=>s.id===id)
      const number = source && reference(source)
      if (number) refs.add(number)
    }
    return (block.title + ' ' + [...refs].map(n=>'['+n+']').join(' ')).trim() + '\n' + block.body
  }).join('\n\n')
  return entry('question',turn.question,places,body)
}

export function practiceRecord(project:ProjectKey, result:Practice) {
  const place = mark(project,result.anchor)
  if (!place) return
  const summary = '我的回答\n' + result.answer + '\n\n反馈\n' + result.feedback
  const item = entry('practice',result.question,[place],summary)
  item.score = result.score
  if (result.replay) {
    const {ai,difficulty,anchors,cited} = result.replay
    const places = anchors.map(a=>mark(project,a))
    if (places.every((p):p is Place=>!!p) && samePlace(places[0],place)) {
      item.places = places
      item.replay = {ai,difficulty,cited}
    }
  }
  return item
}

// Keep source text out of the archive. Rebuild the original context only on
// demand, after checking every file, including dependencies outside the focus.
export function canReplay(project:ProjectKey,item:MemoryItem) {
  const r = item.replay
  return item.kind==='practice' && !!r && typeof r.ai==='boolean' &&
    ['basic','advanced','design'].includes(r.difficulty) && item.places.length>0 && item.places.length<=6 &&
    Array.isArray(r.cited) && r.cited.includes(0) &&
    r.cited.every(i=>Number.isInteger(i) && i>=0 && i<item.places.length) &&
    item.places.every(p=>!!locate(project,p))
}

export function replayCard(project:ProjectKey, files:ProjectFile[], item:MemoryItem):Card|undefined {
  if (!item.replay || !canReplay(project,item)) return
  const sources:Snippet[] = []
  for (const {path,start,end} of item.places) {
    const file = files.find(f=>f.path===path)
    const text = file?.text.split('\n').slice(start-1,end).join('\n')
    if (!text?.trim() || text.length>4000) return
    sources.push({id:'s'+(sources.length+1),path,start,end,text})
  }
  const {ai,difficulty,cited} = item.replay
  return {ai,difficulty,question:item.title,sources,source_ids:cited.map(i=>sources[i].id)}
}

export function matchingItems(items:MemoryItem[], category:MemoryItem['kind']|'all'|'review', query:string) {
  const keyword = query.trim().toLowerCase()
  return items.filter(item=>{
    if (category==='review' ? item.mastered : category!=='all' && item.kind!==category) return false
    return !keyword || [item.title,item.note,item.body,...item.places.map(p=>p.path)]
      .some(value => value.toLowerCase().includes(keyword))
  })
}

function validPlace(place:Place) {
  return place && typeof place.digest==='string' && typeof place.path==='string'
    && Number.isInteger(place.start) && Number.isInteger(place.end)
}
function validItem(item:MemoryItem) {
  return item && ['question','practice','bookmark'].includes(item.kind) &&
    [item.id,item.title,item.body,item.note].every(t=>typeof t==='string') &&
    Number.isFinite(item.date) && typeof item.mastered==='boolean'
    && (item.replay===undefined || Array.isArray(item.replay?.cited))
    && Array.isArray(item.places) && item.places.every(validPlace)
}

export function readPage(storage:StoragePort,key:string,name:string):MemoryPage {
  const raw = storage.getItem(key)
  if (raw===null) return emptyPage(name)
  const page:MemoryPage = JSON.parse(raw)
  if (page?.version!==1 || page.name!==name || typeof page.revision!=='string' ||
    typeof page.enabled!=='boolean' || !Number.isFinite(page.updated) ||
    !Array.isArray(page.read) || !page.read.every(validPlace) || !Array.isArray(page.items) ||
    !page.items.every(validItem) || (page.last!==undefined && !validPlace(page.last)))
    throw Error('invalid history')
  return page
}

export function otherVersions(storage:StoragePort, project:ProjectKey) {
  const versions:{key:string; count:number; updated:number}[] = []
  for (let i=0;i<storage.length;i++) {
    const key = storage.key(i)
    if (key && key!==project.key && key.startsWith(project.prefix)) {
      try {
        const {items,updated} = readPage(storage,key,project.name)
        versions.push({key,count:items.length,updated})
      } catch { /* An unreadable archive should not block this project. */ }
    }
  }
  return versions.sort((a,b)=>b.updated-a.updated)
}

export function copyVersion(archive:MemoryPage, project:ProjectKey):MemoryPage {
  const read = archive.read.filter(p=>locate(project,p))
  const last = archive.last && locate(project,archive.last) ? archive.last : undefined
  // Keep the original digests on notes, even when a path exists in both snapshots.
  return {...emptyPage(project.name),enabled:true,items:archive.items,read,last}
}

// A stale tab must not resurrect a record cleared or paused in a different tab.
export function writePage(storage:StoragePort,key:string,page:MemoryPage) {
  if (page.revision!==readPage(storage,key,page.name).revision) throw Error('stale history')
  const updated = {...page,updated:Date.now(),revision:crypto.randomUUID()}
  storage.setItem(key,JSON.stringify(updated))
  return updated
}
