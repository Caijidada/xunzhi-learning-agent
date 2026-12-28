<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowLeft, ArrowUpRight, BookOpen, ChevronRight, CodeXml, Files, FileCode2, Route, Network, Bookmark, GraduationCap,
  Folder, FolderOpen, ListTree, LoaderCircle, MessageCircle, Search, Send, ShieldCheck, Sparkles, X } from '@lucide/vue'
import { basename, fileTree } from './guide'
import type { Anchor } from './retrieval'
import { sampleFolder } from './example'
import { useProject } from './useProject'
import ProjectTree from './ProjectTree.vue'
import ProjectExplanation from './ProjectExplanation.vue'
import SourcePreview from './SourcePreview.vue'
import SourcePane from './SourcePane.vue'
import ProjectFlow from './ProjectFlow.vue'
import ProjectMemory from './ProjectMemory.vue'
import ProjectInterview from './ProjectInterview.vue'
import type { Card } from './interview'

const emit = defineEmits<{settings:[]}>()
const {path,deep,phase,snapshot,guide,links,flows,models,overview,summary,selected,flowTarget,question,turns,hits,progress,error,pending,
  canAsk,localOnly,history,searching,selectionError,autoGuide,scan,close,send,abort,generate,loadModels} = useProject()
const input = ref<HTMLInputElement>()
const pane = ref<InstanceType<typeof SourcePane>>()
const output = ref<HTMLElement>()
const composer = ref<HTMLTextAreaElement>()
const treePanel = ref<HTMLElement>()
const preview = ref<HTMLDetailsElement>()
const guideScroll = ref<HTMLElement>()
const mobile = ref<'files'|'read'|'ask'>('read')
const memoryView = ref<InstanceType<typeof ProjectMemory>>()
const interviewView = ref<InstanceType<typeof ProjectInterview>>()
const memoryState = ref({enabled:false,count:0})
const currentLine = ref(1)
const flowView = ref<InstanceType<typeof ProjectFlow>>()
const tools = [
  {id:'source',name:'阅读',icon:BookOpen},
  {id:'flow',name:'业务流程',icon:Route},
  {id:'map',name:'架构图',icon:Network},
  {id:'memory',name:'学习记忆',icon:Bookmark},
  {id:'interview',name:'面试训练',icon:GraduationCap},
] as const
type Tool = typeof tools[number]['id']
const activeTool = ref<Tool>('source')
const flowOpened = ref(false)
const mapOpened = ref(false)
const ProjectArchitecture = defineAsyncComponent(()=>import('./ProjectArchitecture.vue'))
function chooseTool(tool:Tool) {
  mobile.value = 'read'
  activeTool.value = tool
  if(tool==='flow') flowOpened.value=true
  if(tool==='map') mapOpened.value=true
}
function retryInterview(card:Card) {
  chooseTool('interview')
  interviewView.value?.replay(card)
}
async function traceAt(anchor:Anchor) {
  chooseTool('flow')
  await nextTick()
  flowView.value?.from(anchor)
}
async function askAbout(anchor:Anchor, prompt:string, target:Anchor) {
  await openFile(anchor.path,anchor)
  if (selected.value?.path!==anchor.path || selected.value.start!==anchor.start) return
  flowTarget.value = target
  askFromHere(prompt)
}
const filter = ref('')
const expanded = ref(false)
const showTree = ref(true)
const showChat = ref(true)
const tree = computed(()=>fileTree(snapshot.value?.files ?? [],filter.value))
const file = computed(()=>snapshot.value?.files.find(f=>f.path===path.value))
const related = computed(()=>links.value?.get(path.value) ?? [])
const showLinks = ref(false)
const skipped = computed(()=>Object.values(snapshot.value?.skipped ?? {}).reduce((a,b)=>a+b,0))
const back = ref<{path:string;line:number;focus:Anchor|null;tool:Tool}[]>([])
const positions = new Map<string,number>()
const totalLines = computed(()=>file.value?.text.split('\n').length)
const labels = computed(()=>selected.value ? ['这几行做了什么？','这个方法在哪里被调用？']
  : path.value ? ['这个文件负责什么？','它和哪些模块有关？'] : ['这个项目从哪里启动？','主要模块如何协作？'])
function choose(e:Event) {
  const target = e.target as HTMLInputElement
  const files = Array.from(target.files ?? [])
  target.value = ''
  if (files.length) scan(files)
}
function resetView() {
  activeTool.value = 'source'
  flowOpened.value = false
  mapOpened.value = false
  mobile.value = 'read'
  filter.value = ''
  expanded.value = false
  back.value = []
  positions.clear()
  currentLine.value = 1
  memoryState.value = {enabled:false,count:0}
  showChat.value = showTree.value = true
}
watch(snapshot,resetView)
onMounted(loadModels)
defineExpose({loadModels})
function current() {
  return {path:path.value,tool:activeTool.value,line:path.value ? currentLine.value : guideScroll.value?.scrollTop || 0,
    focus:selected.value ? {...selected.value} : null}
}
async function openFile(next:string, anchor?:Anchor, previous?:number) {
  showLinks.value = false
  const prior = current()
  positions.set(prior.path,prior.line)
  if (previous === undefined && (next !== path.value || anchor || activeTool.value!=='source'))
    back.value = [...back.value.slice(-29),prior]
  chooseTool('source')
  currentLine.value = previous || positions.get(next) || 1
  path.value = next
  selected.value = null
  await nextTick()
  if (path.value !== next) return
  const line = previous ?? positions.get(next)
  if (anchor) pane.value?.jump(anchor.start,anchor.end)
  else {
    pane.value?.clear()
    if (next && line) pane.value?.restore(line)
    if (!next && guideScroll.value) guideScroll.value.scrollTop = line || 0
  }
  treePanel.value?.querySelector('[aria-current]')?.scrollIntoView({block:'nearest'})
}
async function goBack() {
  const last = back.value.pop()
  if (!last) return
  await openFile(last.path, last.focus || undefined, last.line)
  chooseTool(last.tool)
}
function jump(location:Anchor) { openFile(location.path,location) }
function askFromHere(prompt='') {
  showChat.value = true
  mobile.value = 'ask'
  if (prompt) question.value = prompt
  nextTick(()=>composer.value?.focus())
}
watch(turns,()=>{
  if (preview.value) preview.value.open = false
  nextTick(()=>output.value?.lastElementChild?.scrollIntoView({block:'nearest'}))
})
function keydown(e:KeyboardEvent) {
  if (e.key==='Enter' && !e.shiftKey && !e.isComposing && e.keyCode!==229) {
    e.preventDefault()
    send()
  }
}
</script>

<template>
  <main class="projects" :class="{loaded:snapshot}">
    <input ref="input" hidden type="file" webkitdirectory multiple aria-label="项目目录" @change="choose"/>
    <div v-if="error" role="alert" class="failure">{{ error }}<button class="icon-btn" aria-label="关闭项目提示" @click="error=''"><X :size="15"/></button></div>
    <section v-if="progress!==null" class="landing">
      <div class="intro"><LoaderCircle class="spin" :size="26"/><h1>正在整理项目</h1>
        <progress :value="progress" max="100"/><p>正在本机筛选文件、查找入口并建立代码索引。</p>
        <button class="button" @click="close">停止读取</button>
      </div>
    </section>
    <section v-else-if="!snapshot" class="landing">
      <div class="intro">
        <div class="project-emblem"><FolderOpen :size="31" :stroke-width="1.5"/></div>
        <h1>从一个项目开始读代码</h1>
        <p>从架构图找到入口，跟着一次请求读到实现。选中代码提问、记笔记，再用源码练面试。</p>
        <div class="actions">
          <button class="button primary" @click="input?.click()"><FolderOpen :size="16"/>选择项目文件夹</button>
          <button class="button" @click="scan(sampleFolder(),true)">试读书架示例<ArrowUpRight :size="15"/></button>
        </div>
        <label v-if="models?.planner.configured" class="opt-in">
          <input type="checkbox" v-model="autoGuide"/>选好后自动将代表性片段发给 {{models.planner.model}} 生成导读
        </label>
        <button v-else class="text-btn configure" @click="emit('settings')">连接规划模型，可生成 AI 导读 <ChevronRight :size="14"/></button>
        <div class="privacy"><ShieldCheck :size="17"/><div>默认仅在浏览器中读取，不执行代码。刷新后需重选目录，可自行开启本机学习记忆。
          <details><summary>查看筛选规则与隐私说明</summary>
            读取常见 UTF-8 源码和项目说明，最多 1,500 个文件、共 16 MiB，单文件不超过 256 KiB。跳过依赖、隐藏文件、常见凭据和浏览器提供的 .gitignore 所排除的文件。过滤可能有遗漏，请先核对敏感内容。启用 AI 后，相关代码片段和相对路径会经本机服务发给对应模型，答疑还会带上问题及最近四轮 AI 对话。AI 面试点评还会发送本轮题目和作答。主动开启学习记忆后，当前浏览器会保存阅读位置、笔记和问答等记录。
          </details></div>
        </div>
      </div>
      <div class="sample" aria-hidden="true">
        <div class="sample-head"><span><Folder :size="16"/>书架示例</span><small>阅读路线</small></div>
        <div v-for="(item,i) in [['Bookshelf.vue','读者点击借书'],['api.ts','发出借阅请求'],['main.py','接收图书编号'],['service.py','检查并扣减库存']]" :key="i" class="sample-step">
          <span>{{i+1}}</span><div><b>{{item[0]}}</b><small>{{item[1]}}</small></div>
        </div>
      </div>
    </section>
    <template v-else-if="guide">
      <div class="project-bar">
        <div class="bar-start">
          <button class="icon-btn" aria-label="返回上一处" :disabled="!back.length" @click="goBack"><ArrowLeft :size="17"/></button>
          <button class="crumb" @click="openFile('')"><FolderOpen :size="16"/><strong>{{snapshot.name}}</strong></button>
          <span class="muted">{{snapshot.files.length}} 个文件</span>
        </div>
        <div class="bar-end">
          <button class="text-btn wide" @click="showTree=!showTree"><ListTree :size="15"/>{{showTree?'收起目录':'打开目录'}}</button>
          <button class="text-btn wide" @click="showChat=!showChat"><MessageCircle :size="15"/>{{showChat?'收起问答':'打开问答'}}</button>
          <button class="text-btn" @click="input?.click()">更换目录</button>
          <button class="icon-btn" :title="memoryState.enabled?'关闭项目，保留已保存的学习记忆':'关闭项目，丢弃本次未保存的记录'" aria-label="关闭项目" @click="close"><X :size="17"/></button>
        </div>
      </div>
      <nav class="mobile-switch" aria-label="项目面板">
        <button :class="{active:mobile==='files'}" @click="mobile='files'"><Files :size="15"/>目录</button>
        <button :class="{active:mobile==='read'}" @click="mobile='read'"><BookOpen :size="15"/>阅读</button>
        <button :class="{active:mobile==='ask'}" @click="mobile='ask'"><MessageCircle :size="15"/>问答{{selected?' · 已选行':''}}</button>
      </nav>
      <div class="reader" :class="[mobile,{'hide-tree':!showTree,'hide-chat':!showChat}]">
        <aside ref="treePanel" class="explorer">
          <button class="overview-link" :class="{active:!path && activeTool==='source'}" @click="openFile('')"><BookOpen :size="16"/>项目导读</button>
          <label class="filter"><Search :size="15"/><input type="search" v-model="filter" placeholder="查找文件或目录" aria-label="查找文件或目录"/></label>
          <div class="tree-scroll">
            <ProjectTree :nodes="tree.children" :active="path" :filtering="!!filter.trim()" @open="openFile($event)"/>
            <p class="muted" v-if="!tree.count">没有匹配的文件</p>
          </div>
          <details v-if="skipped" class="skips"><summary>已跳过 {{skipped}} 个文件</summary>
            <div v-for="(count,reason) in snapshot.skipped" :key="reason">{{reason}} · {{count}}</div>
          </details>
        </aside>
        <section class="reading">
          <nav class="project-tools" aria-label="项目学习工具" :style="{'--count':tools.length,'--at':tools.findIndex(t=>t.id===activeTool)}">
            <button v-for="tool in tools" :key="tool.id" :aria-pressed="activeTool===tool.id"
              @click="chooseTool(tool.id)" :title="tool.id==='memory' && memoryState.enabled?'本机已开启记忆 · '+memoryState.count+' 条记录':tool.name">
              <span class="tool-icon"><component :is="tool.icon" :size="15"/><i v-if="tool.id==='memory' && memoryState.enabled"/></span>{{tool.name}}
            </button>
          </nav>
          <div v-if="!flows && (activeTool==='flow' || activeTool==='map')" class="building" role="status"><LoaderCircle class="spin" :size="18"/>正在本机解析源码关系…</div>
          <ProjectInterview ref="interviewView" :active="activeTool==='interview'" :overview="overview" :sources="hits"
            :selected="selected" :path="path" :file="file" :model="models?.tutor" :local-only="localOnly"
            :remember="memoryState.enabled" @jump="jump" @settings="emit('settings')" @practice="memoryView?.recordPractice($event)"/>
          <ProjectMemory ref="memoryView" :active="activeTool==='memory'" :project="snapshot" @replay="retryInterview"
            :path="path" :selected="selected" :position="currentLine" :turns="turns" @jump="jump" @status="memoryState=$event"/>
          <ProjectArchitecture v-if="flows && mapOpened" v-show="activeTool==='map'" :index="flows"
            :files="snapshot.files" :path="path" @jump="jump" @trace="traceAt"/>
          <ProjectFlow v-if="flows && flowOpened" v-show="activeTool==='flow'" :index="flows" ref="flowView"
            :files="snapshot.files" :path="path" :selected="selected" @jump="jump" @ask="askAbout"/>
          <div class="source-body" v-show="activeTool==='source'">
          <template v-if="file">
            <div class="source-head">
              <button class="text-btn" @click="openFile('')">导读</button><ChevronRight :size="14"/>
              <strong :title="path">{{path}}</strong>
              <button v-if="related.length" class="text-btn" :aria-expanded="showLinks" @click="showLinks=!showLinks">
                关联文件 {{related.length}}
              </button>
              <button class="icon-btn" aria-label="在文件内查找" @click="pane?.find()"><Search :size="16"/></button>
            </div>
            <div v-if="showLinks && related.length" class="related">
              <button v-for="link in related" :key="link.direction+link.path" @click="jump(link)">
                <small>{{link.direction==='imports'?'导入了':'被导入于'}}</small>
                <span>{{link.path}}{{link.symbol?' · '+link.symbol:''}} · L{{link.start}}</span>
                <ArrowUpRight :size="14"/>
              </button>
            </div>
            <SourcePane ref="pane" :key="path" :file="file" @select="selected=$event" @position="currentLine=$event"/>
            <footer class="source-foot">
              <span v-if="selected">第 {{selected.start}}–{{selected.end}} 行</span>
              <span v-else>{{totalLines}} 行 · 只读</span>
              <button v-if="selected && flows" class="text-btn" @click="traceAt(selected)"><Route :size="14"/>追踪选区</button>
              <button v-if="selected" class="text-btn" @click="askFromHere(question||'请解释选中代码的作用和它的上下文。')">询问选中行 <ArrowUpRight :size="14"/></button>
              <span v-else>点行号选行，按住 Shift 连选</span>
            </footer>
          </template>
          <div class="overview-scroll" v-else ref="guideScroll">
            <div class="overview-head"><span class="section-tag"><CodeXml :size="16"/>本地导读</span>
              <span class="muted">只读快照 · {{snapshot.files.length}} 个文件</span></div>
            <h1>{{snapshot.name}}</h1>
            <p v-if="guide.intro" class="intro-copy">{{guide.intro}} <small>· 摘自项目说明</small></p>
            <p v-else class="intro-copy">根据文件名和代码特征整理，先从这些位置读起。</p>
            <div class="starts">
              <button v-for="(item,i) in guide.starts" :key="item.file.path" @click="openFile(item.file.path)">
                <span class="step">{{i+1}}</span><div><b>{{item.role}}</b><small>{{item.file.path}}</small></div><ArrowUpRight :size="15"/>
              </button>
            </div>
            <div class="analysis">
              <div class="analysis-head"><h2><Sparkles :size="17"/>AI 导读</h2>
                <button v-if="pending==='overview'" class="text-btn" @click="abort">停止等待</button>
                <button v-else-if="models?.planner.configured" class="button small" :disabled="!!pending" @click="generate('overview')">{{summary?'重新生成':'生成项目导读'}}</button>
                <button v-else class="text-btn" @click="emit('settings')">配置规划模型</button>
              </div>
              <p v-if="pending==='overview'" role="status"><LoaderCircle :size="15" class="spin"/> 正在整理阅读路线，你可以先打开文件。</p>
              <ProjectExplanation v-if="summary" :response="summary" :sources="overview" @jump="jump"/>
              <p v-else-if="pending!=='overview'">结合入口、依赖和代表性文件，讲解整个项目如何运作。</p>
              <details><summary>查看导读会发送的 {{overview.length}} 段源码{{models?.planner.configured?' · '+models.planner.model:''}}</summary>
                <SourcePreview :sources="overview"/>
              </details>
            </div>
            <section v-if="guide.dirs.length" class="directory-list">
              <h2>目录分工</h2>
              <button v-for="dir in guide.dirs.slice(0,expanded?undefined:8)" :key="dir.path" :title="'打开 '+dir.sample" @click="openFile(dir.sample)">
                <Folder :size="16"/><div><b>{{dir.path}}/</b><small>{{dir.description}}</small></div><span>{{dir.count}} 个文件</span><ChevronRight :size="14"/>
              </button>
              <button v-if="guide.dirs.length>8" class="text-btn" @click="expanded=!expanded">{{expanded?'收起':'查看全部 '+guide.dirs.length+' 个目录'}}</button>
            </section>
          </div>
          </div>
        </section>
        <aside class="assistant">
          <div class="assistant-head">
            <span class="bulb"><Sparkles :size="17"/></span>
            <div><h2>项目问答</h2><small>{{canAsk?models?.tutor.model:'仅在本机检索'}}</small></div>
            <button v-if="models?.tutor.configured" class="text-btn" :disabled="!!pending" @click="localOnly=!localOnly">{{localOnly?'切换 AI 问答':'只检索'}}</button>
            <button v-else class="text-btn" @click="emit('settings')">配置模型</button>
          </div>
          <div class="answers" ref="output" aria-live="polite">
            <div v-if="!turns.length" class="starter">
              <h3>{{selected?'从选中的几行开始':'想先弄懂哪一处？'}}</h3>
              <p>{{canAsk?'可以直接问整个项目，也可以选中代码，带着原文追问。':'输入方法名或问题，先在整个项目里找相关代码。接入答疑模型后可以继续追问。'}}</p>
              <button v-for="label in labels" :key="label" @click="askFromHere(label)">{{label}}<ArrowUpRight :size="14"/></button>
            </div>
            <article v-for="(turn,i) in turns" :key="i" class="turn">
              <div class="own-question">
                <button v-if="turn.focus" class="old-selection" @click="jump(turn.focus)">{{turn.focus.path}} · L{{turn.focus.start}}–{{turn.focus.end}}</button>
                {{turn.question}}
              </div>
              <details v-if="turn.trace" class="research-trace">
                <summary>查找过程 · {{turn.sources.length}} 段源码</summary>
                <p v-for="(line,j) in turn.trace" :key="j">{{line}}</p>
                <SourcePreview :sources="turn.sources"/>
              </details>
              <ProjectExplanation v-if="turn.response" :response="turn.response" :sources="turn.sources" @jump="jump"/>
              <p v-else-if="!turn.sources.length" class="waiting">没有找到相关源码。试试方法名、业务术语，或选中几行代码再问。</p>
              <p v-else-if="turn.insufficient" class="waiting">现有源码不足以核实答案。可以查看查找过程，或选中更具体的调用位置再问。</p>
              <div v-else class="matches"><h3>相关源码 · 本地检索</h3>
                <button v-for="hit in turn.sources" :key="hit.id" @click="jump(hit)">
                  <b>{{hit.path}} · L{{hit.start}}–{{hit.end}}</b>
                  <code>{{hit.text.trim().slice(0,130)}}</code>
                </button>
              </div>
            </article>
            <p class="waiting" v-if="pending"><LoaderCircle class="spin" :size="15"/> {{pending==='ask'?(phase||'正在对照代码回答'):'正在生成导读'}} <button class="text-btn" @click="abort">停止等待</button></p>
          </div>
          <form class="ask" @submit.prevent="send()">
            <label v-if="canAsk" class="research-option">
              <input type="checkbox" v-model="deep" aria-label="深入查找" :disabled="!!pending"/>
              深入查找 <small>最多 5 轮 · 多次调用模型</small>
            </label>
            <p v-if="canAsk && deep" class="research-note">先发送问题改写检索词，再按需自动发送相关源码和最近 4 轮对话。累计最多 12 段，回答后逐条核对引用。</p>
            <div v-if="selected" class="anchor-chip"><FileCode2 :size="14"/>
              <span :title="selected.path">{{basename(selected.path)}} · L{{selected.start}}–{{selected.end}}</span>
              <button type="button" aria-label="清除代码选区" @click="pane?.clear()"><X :size="14"/></button>
            </div>
            <div v-if="selectionError" class="input-error" role="alert">{{selectionError}}</div>
            <details v-else ref="preview" class="context">
              <summary>{{searching?'正在检索…':canAsk && deep?'预览本地初筛，实际片段可能变化':canAsk?'查看将发送的 '+hits.length+' 段代码和 '+history.length+' 轮对话':'预览 '+hits.length+' 段本地代码'}}</summary>
              <SourcePreview :sources="hits" :history="canAsk?history:[]" :prompt="canAsk?question:''"/>
            </details>
            <div class="editor">
              <textarea v-model="question" ref="composer" :placeholder="selected?'想问这几行的哪一点？':'输入项目问题或方法名…'" aria-label="项目问题" maxlength="4000" rows="3" @keydown="keydown"/>
              <div class="send-row"><span>{{canAsk?'向答疑模型提问':'不调用模型'}}</span>
                <button class="button primary small" :disabled="!!pending||!!selectionError||!question.trim()" type="submit"><Send :size="14"/>{{canAsk?'发送':'检索'}}</button>
              </div>
            </div>
          </form>
        </aside>
      </div>
    </template>
  </main>
</template>

<style scoped src="./reader.css"></style>
