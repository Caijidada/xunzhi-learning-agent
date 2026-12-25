<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue'
import { ArrowUpRight, Bookmark, BookOpenCheck, Check, FileCode2, Search, ShieldCheck, Trash2 } from '@lucide/vue'
import type { Anchor } from './retrieval'
import type { ProjectSnapshot } from './project.worker'
import type { Card } from './interview'
import {addBookmark, canReplay, replayCard, copyVersion, emptyPage, identifyProject, locate, mark, matchingItems, otherVersions,
  practiceRecord, questionRecord, readPage, samePlace, writePage,
  type MemoryItem, type MemoryPage, type Place, type Practice, type ProjectKey, type Turn} from './memory'

const props = defineProps<{
  project:ProjectSnapshot; path:string; selected:Anchor|null; position:number; turns:Turn[]; active:boolean
}>()
const emit = defineEmits<{jump:[target:Anchor];status:[state:{enabled:boolean;count:number}];replay:[card:Card]}>()
const key = shallowRef<ProjectKey>()
const page = shallowRef<MemoryPage>(emptyPage(''))
const versions = shallowRef<ReturnType<typeof otherVersions>>([])
const error = ref('')
const notice = ref('')
const pendingClear = ref('')
const pendingCopy = ref('')
const newNote = ref('')
const editing = ref('')
const draft = ref('')
const query = ref('')
const category = ref<Parameters<typeof matchingItems>[1]>('all')
const limit = ref(20)
const includeEarlier = ref(false)
const earlier = computed(()=>props.turns.filter(t=>t.response).length)
const categories = {all:'全部',bookmark:'书签',question:'问答',practice:'面试',review:'待复习'}
const filtered = computed(()=>matchingItems(page.value.items,category.value,query.value))
const current = computed(()=>{
  if (!key.value || !props.path) return
  const pos = props.position || 1
  return mark(key.value,props.selected?.path===props.path ? props.selected : {path:props.path,start:pos,end:pos})
})
const isRead = computed(()=>page.value.read.some(p=>p.path===current.value?.path))
const bookmark = computed(()=>current.value && page.value.items.find(i=>i.kind==='bookmark' && samePlace(i.places[0],current.value!)))
const reviewed = computed(()=>page.value.items.filter(i=>i.mastered).length)
const practice = computed(()=>page.value.items.filter(i=>i.kind==='practice'))
const date = (value:number)=>new Date(value).toLocaleString('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
const label = (p:Place)=>p.path+' · L'+p.start+(p.end===p.start?'':'–'+p.end)
function jump(place:Place) {
  const target = key.value && locate(key.value,place)
  if (target) emit('jump',target)
}
function retry(item:MemoryItem) {
  const card = key.value && replayCard(key.value,props.project.files,item)
  if (card) emit('replay',card)
  else notice.value='原题所需的源码已变更或缺失，请从当前源码重新选题。'
}
watch([category,query],()=>{limit.value=20})
watch([page,error],()=>emit('status',{enabled:page.value.enabled && !error.value,count:page.value.items.length}),{immediate:true})
watch(()=>props.active,active=>{
  pendingClear.value = pendingCopy.value = notice.value = ''
  if (active) flush()
})

let session = 0
let timer:ReturnType<typeof setTimeout>|undefined
let pending:Place|undefined
function changed() {
  clearTimeout(timer)
  pending = undefined
  error.value='本地记忆可能已在其他页面更新，或浏览器空间不足。请重新载入后再试。'
}
function save(next:MemoryPage) {
  if (!key.value || error.value) return false
  try {
    page.value=writePage(localStorage,key.value.key,next)
    return true
  } catch {
    changed()
    return false
  }
}
function flush() {
  clearTimeout(timer)
  timer=undefined
  if (pending && page.value.enabled && !samePlace(page.value.last,pending)) save({...page.value,last:pending})
  pending=undefined
}
function remember(place?:Place) {
  if (!place || !page.value.enabled || error.value) return
  pending=place
  if (!timer) timer=setTimeout(flush,750)
}
watch(current,place=>{if (!props.active) remember(place)})
async function load() {
  const generation=++session
  clearTimeout(timer)
  timer=pending=undefined
  page.value=emptyPage(props.project.name)
  key.value=undefined
  versions.value=[]
  error.value=notice.value=pendingClear.value=pendingCopy.value=newNote.value=editing.value=draft.value=query.value=''
  category.value='all'
  includeEarlier.value=false
  try {
    const identity=await identifyProject(props.project.name,props.project.files)
    if (generation!==session) return
    key.value=identity
    page.value=readPage(localStorage,identity.key,identity.name)
    versions.value=otherVersions(localStorage,identity)
    if (!props.active) remember(current.value)
  } catch {
    if (generation===session) error.value='无法读取项目记忆。请使用本机地址或 HTTPS，并允许本地存储。'
  }
}
watch(()=>props.project,()=>{flush();void load()},{immediate:true})
function sync(e:StorageEvent) {
  if (!e.key || e.key===key.value?.key) void load()
}
onMounted(()=>{
  window.addEventListener('pagehide',flush)
  window.addEventListener('storage',sync)
})
onBeforeUnmount(()=>{
  session++
  flush()
  window.removeEventListener('pagehide',flush)
  window.removeEventListener('storage',sync)
})
function addTurns(next:MemoryPage, turns:Turn[]) {
  if (!key.value) return next
  const added=turns.map(t=>questionRecord(key.value!,t)).filter((t):t is MemoryItem=>!!t).reverse()
  return added.length ? {...next,items:[...added,...next.items]} : next
}
watch(()=>props.turns,(turns,before)=>{
  if (!page.value.enabled || turns.length<=before.length) return
  const next=addTurns(page.value,turns.slice(before.length))
  if (next!==page.value) save(next)
})
function recordPractice(result:Practice) {
  if (!key.value || !page.value.enabled) return
  const entry=practiceRecord(key.value,result)
  if (entry) save({...page.value,items:[entry,...page.value.items]})
}
defineExpose({recordPractice})

function start(previous?:string) {
  if (!key.value) return
  const project=key.value
  try {
    let next=page.value
    if (previous) {
      const old=readPage(localStorage,previous,project.name)
      if (!old.revision) throw Error('missing archive')
      next=copyVersion(old,project)
    }
    if (!page.value.revision && includeEarlier.value) next=addTurns(next,props.turns)
    next={...next,enabled:true,last:next.last || current.value}
    if (save(next)) notice.value=previous?'已复制旧版记录。变更过的文件需要重新核对。':'已开启。以后在这里接着读。'
    pendingCopy.value=''
  } catch { changed() }
}
function pause() {
  flush()
  if (save({...page.value,enabled:false})) notice.value='已暂停自动记录，已有内容仍可查看。'
}
function removeArchive(target:string) {
  if (!key.value || !target || pendingClear.value!==target) return
  try {
    if (target===key.value.key && readPage(localStorage,target,key.value.name).revision!==page.value.revision) {
      changed()
      return
    }
    localStorage.removeItem(target)
    if (target===key.value.key) void load()
    else versions.value=otherVersions(localStorage,key.value)
    pendingClear.value=''
  } catch {changed()}
}
function toggleRead() {
  const place=current.value
  if (!place) return
  const read=page.value.read.filter(p=>p.path!==place.path)
  if (!isRead.value) read.unshift(place)
  save({...page.value,read})
}
function add() {
  const place=current.value
  if (!place || !page.value.enabled || bookmark.value) return
  const next={...page.value,items:[...page.value.items]}
  addBookmark(next,place,newNote.value)
  if (save(next)) {
    newNote.value=query.value=''
    category.value='bookmark'
    notice.value='已保存书签。'
  }
}
function changeItem(item:MemoryItem,patch?:Partial<Pick<MemoryItem,'note'|'mastered'>>) {
  const items=patch ? page.value.items.map(i=>i===item?{...i,...patch}:i) : page.value.items.filter(i=>i!==item)
  if (save({...page.value,items})) editing.value=pendingClear.value=''
}
</script>

<template>
  <section v-if="active" class="memory" aria-label="项目学习记忆">
    <div class="paper">
      <header class="between"><h2>项目学习记忆</h2>
        <button v-if="page.enabled" class="text-btn" @click="pause">暂停记录</button>
        <button v-else-if="page.revision" class="button primary small" @click="start()">恢复记录</button>
      </header>
      <div v-if="error" class="warning" role="alert">{{error}} <button class="text-btn" @click="load">重新载入</button></div>
      <p v-else-if="!key">正在核对项目版本…</p>
      <template v-else>
        <div v-if="!page.revision" class="feature">
          <div class="row"><span class="badge"><ShieldCheck :size="22"/></span><h3>下次从同一行继续读</h3></div>
          <p>开启后，会在当前浏览器保存本项目的阅读位置、书签、笔记、AI 问答和面试作答。重新选择同一项目即可继续。</p>
          <p>记忆不会额外上传，也不会保存源码文件。问题、回答和笔记可能含有代码，请勿记录敏感信息。共用设备上请谨慎开启。</p>
          <label v-if="earlier" class="row choice"><input type="checkbox" v-model="includeEarlier"/>同时保存本次已有的 {{earlier}} 条 AI 问答</label>
          <button class="button primary small" @click="start()"><Bookmark :size="14"/>开启项目记忆</button>
        </div>
        <aside v-else>
          <p v-if="notice" role="status">{{notice}}</p>
          <div class="feature">
            <div class="between"><h3>已读 {{page.read.length}} / {{project.files.length}} 个文件</h3><span>{{reviewed}} / {{page.items.length}} 条已掌握</span></div>
            <progress :value="page.read.length" :max="project.files.length" aria-label="项目已读进度"/>
            <div class="between" v-if="page.last">
              <button class="jump" @click="jump(page.last)"><ArrowUpRight :size="14"/>接着读 {{label(page.last)}}</button>
            </div>
            <small v-else>打开源码后，这里会记住你的阅读位置。读完文件后可手动标记已读。</small>
            <details v-if="page.read.length" class="read-list"><summary>查看已读文件</summary>
              <button class="jump" v-for="p in page.read" :key="p.path" @click="jump(p)">{{label(p)}}</button>
            </details>
          </div>
          <div v-if="current && page.enabled" class="compose">
            <div class="between"><b>{{selected?'选中位置':'当前阅读位置'}}</b>
              <button class="text-btn" :aria-pressed="isRead" @click="toggleRead"><BookOpenCheck :size="14"/>{{isRead?'取消文件已读':'标记文件已读'}}</button>
            </div>
            <small>{{label(current)}}</small>
            <button v-if="bookmark" class="jump" @click="query='';category='bookmark';editing=bookmark.id;draft=bookmark.note;limit=page.items.length">已加书签 · 编辑笔记</button>
            <form v-else @submit.prevent="add">
              <textarea v-model="newNote" rows="2" maxlength="4000" aria-label="书签笔记" placeholder="写下自己的理解，或只保存位置…"/>
              <button class="button small"><Bookmark :size="14"/>保存书签</button>
            </form>
          </div>
          <p v-else-if="!page.enabled">自动记录已暂停。恢复后才会保存新的阅读位置、问答和面试作答。</p>
          <p v-else>在源码里选中几行，再回到这里添加书签或标记已读。</p>
          <div class="between list-title">
            <h3>学习记录</h3><small v-if="practice.length">面试 {{practice.length}} 次 · 最近一次 {{practice[0].score}} 分</small>
          </div>
          <label class="search row"><Search :size="15"/><input type="search" aria-label="搜索项目记忆" v-model="query" placeholder="搜索问题、回答、笔记或文件名"/></label>
          <div class="tabs row"><button v-for="(name,id) in categories" :key="id" :aria-pressed="category===id" @click="category=id">{{name}}</button></div>
          <p v-if="!filtered.length" class="empty">{{page.items.length?'没有符合条件的记录。':'还没有记录。添加书签、向 AI 提问或完成一次面试后，可以在这里回顾。'}}</p>
          <article v-for="item in filtered.slice(0,limit)" :key="item.id">
            <div class="between"><small>{{categories[item.kind]}} · {{date(item.date)}}{{item.score!==undefined?' · '+item.score+' 分':''}}</small>
              <button class="state row" :aria-pressed="item.mastered" @click="changeItem(item,{mastered:!item.mastered})"><Check v-if="item.mastered" :size="13"/>{{item.mastered?'已掌握':'待复习'}}</button>
            </div>
            <h3>{{item.title}}</h3>
            <details v-if="item.body"><summary>{{item.kind==='practice'?'查看作答与反馈':'查看回答'}}</summary><p class="body">{{item.body}}</p></details>
            <div v-if="editing===item.id">
              <textarea v-model="draft" aria-label="编辑复习笔记" rows="3" maxlength="4000"/>
              <div class="row"><button class="button small" @click="changeItem(item,{note:draft.trim()})">保存笔记</button><button class="text-btn" @click="editing=''">取消</button></div>
            </div>
            <p v-else-if="item.note" class="body note">{{item.note}}</p>
            <div class="places">
              <button v-for="(place,n) in item.places" :key="n" v-show="!item.replay || item.replay.cited?.includes(n)" class="jump" :disabled="!locate(key,place)" @click="jump(place)">
                <FileCode2 :size="13"/><span>{{item.kind==='question'?'['+(n+1)+'] ':''}}{{label(place)}}{{!locate(key,place)?' · 文件已变更或缺失，已停用跳转':''}}</span>
              </button>
            </div>
            <div class="row tools" v-if="pendingClear===item.id">移除这条记录？
              <button class="text-btn danger" @click="changeItem(item)">确认移除</button><button class="text-btn" @click="pendingClear=''">取消</button>
            </div>
            <div class="row tools" v-else>
              <template v-if="item.replay">
                <button v-if="canReplay(key,item)" class="text-btn" @click="retry(item)">重练此题</button>
                <small v-else>原题依赖的源码已变更或缺失，请重新选题。</small>
              </template>
              <button v-if="editing!==item.id" class="text-btn" @click="editing=item.id;draft=item.note">{{item.note?'编辑笔记':'写复习笔记'}}</button>
              <button class="text-btn danger" @click="pendingClear=item.id"><Trash2 :size="12"/>移除</button>
            </div>
          </article>
          <button class="text-btn" v-if="limit<filtered.length" @click="limit+=20">查看更多 · 还剩 {{filtered.length-limit}} 条</button>
          <footer>
            <small>记录保存在当前浏览器中。清除站点数据也会删除记忆。笔记和对话可能包含代码。</small>
            <button class="text-btn danger" v-if="pendingClear!==key.key" @click="pendingClear=key.key">清空本项目记忆</button>
            <div v-else class="row warning">将永久删除此版本的进度、笔记和问答。
              <button class="text-btn danger" @click="removeArchive(key.key)">确认清空</button><button class="text-btn" @click="pendingClear=''">取消</button>
            </div>
          </footer>
        </aside>
        <details v-if="versions.length" class="versions">
          <summary>同名目录的其他版本 · {{versions.length}}</summary>
          <p>这些项目的内容和当前版本不同。请先确认是否属于同一个项目。只在新版本首次开启前可复制记录，变更过的文件不会沿用原行号。</p>
          <div v-for="version in versions" :key="version.key" class="archive">
            <small>{{date(version.updated)}} · {{version.count}} 条 · {{version.key.slice(-8)}}</small>
            <div class="row" v-if="pendingClear===version.key">
              永久清除此版本？<button class="text-btn danger" @click="removeArchive(version.key)">确认清空</button><button class="text-btn" @click="pendingClear=''">取消</button>
            </div>
            <div class="row" v-else-if="pendingCopy===version.key">
              <button class="text-btn" @click="start(version.key)">确认复制并开启记忆</button><button class="text-btn" @click="pendingCopy=''">取消</button>
            </div>
            <div v-else class="row">
              <button v-if="!page.revision" class="text-btn" @click="pendingCopy=version.key">从此版本复制</button>
              <button class="text-btn danger" @click="pendingClear=version.key">清除此版本</button>
            </div>
          </div>
        </details>
      </template>
    </div>
  </section>
</template>

<style scoped src="./memory.css"></style>
