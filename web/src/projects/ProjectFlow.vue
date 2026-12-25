<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, CircleHelp, MousePointer2, Route, Search, Waypoints, X } from '@lucide/vue'
import type { Anchor, ProjectFile } from './retrieval'
import { traceFlow, type FlowEdge, type FlowIndex, type FlowStart } from './flowTrace'
import { basename } from './guide'

const props = defineProps<{ index:FlowIndex; files:ProjectFile[]; path:string; selected:Anchor|null }>()
const emit = defineEmits<{jump:[anchor:Anchor];ask:[anchor:Anchor,question:string,target:Anchor]}>()
const types:Record<string,string> = {event:'界面事件',call:'函数调用',http:'接口请求',import:'文件导入',link:'关联'}
const origin = shallowRef<FlowStart>()
const direction = ref<'forward'|'backward'>('forward')
const choice = ref(false)
const search = ref('')
const step = ref(0)
const cap = ref(25)
const list = computed(()=>{
  const key = search.value.toLowerCase().trim()
  return props.index.starts.filter(s=>!key || [s.label,s.anchor.path,types[s.kind]].some(v=>v?.toLowerCase().includes(key)))
})
const current = computed(()=>props.selected || (props.path && props.index.starts.find(s=>s.anchor.path===props.path)?.anchor) || null)
const trace = computed(()=>origin.value ? traceFlow(props.index,origin.value.anchor,direction.value) : [])
const edge = computed(()=>trace.value[step.value])
const filesByPath = computed(()=>new Map(props.files.map(f=>[f.path,f.text])))
const pair = computed(()=>{
  const link=edge.value
  if(!link) return []
  const reversed=direction.value==='backward'
  const sides=[{anchor:link.from,role:link.kind==='import'?'导入处':'发起处'},
    {anchor:link.to,role:link.kind==='http'?'处理接口':link.kind==='import'?'导入目标':'定义处'}]
  return (reversed?sides.reverse():sides).map(({anchor,role})=>{
    const lines = (filesByPath.value.get(anchor.path)??'').split('\n')
    const hasRoute = link.kind==='http' && anchor===link.to && /^\s*@/.test(lines[anchor.start-2] ?? '')
    const start = hasRoute ? anchor.start-1 : anchor.start
    const end = Math.min(lines.length,anchor.end,start+5)
    return {anchor,role,start,lines:lines.slice(start-1,end),more:anchor.end-end}
  })
})
function select(start:FlowStart, reverse=false) {
  origin.value=start
  direction.value=reverse?'backward':'forward'
  choice.value=false
  step.value=0
  search.value=''
}
function from(anchor:Anchor, reverse?:boolean) {
  const item = {anchor,label:basename(anchor.path)+' · L'+anchor.start,kind:'link'}
  select(item,reverse ?? (!traceFlow(props.index,anchor,'forward',1).length &&
    !!traceFlow(props.index,anchor,'backward',1).length))
}
function flip() {
  const last = trace.value.at(-1)
  const fwd = direction.value==='forward'
  const anchor = last ? (fwd ? last.to : last.owner??last.from) : origin.value?.anchor
  if (anchor) from(anchor, fwd)
}
function ask(link:FlowEdge) {
  emit('ask',link.from,'请根据 '+link.from.path+' 第 '+link.from.start+' 行与 '+link.to.path+' 第 '+link.to.start+
    ' 行，解释「'+link.label+'」如何衔接。哪些信息能从源码确认，哪些还需要运行验证？',link.to)
}
watch(search,()=>{cap.value=25})
watch(()=>props.index,()=>{
  if(props.selected) from(props.selected)
  else {
    const start=props.index.starts.find(s=>s.anchor.path===props.path) ?? props.index.starts[0]
    if (start) select(start)
  }
},{immediate:true})
defineExpose({from})
</script>

<template>
  <div class="flow-view">
    <div class="heading"><h2><Route :size="18"/>业务流程</h2><span>静态分析 · 未执行代码</span></div>
    <p v-if="index.truncated" class="hint">部分文件或调用未分析，以下仅展示已识别的关系。</p>
    <div v-if="!index.starts.length" class="empty">
      <Waypoints :size="26"/><h3>还没有找到能追踪的入口</h3>
      <p>可从源码中查找请求、事件或导入语句。目前主要识别 Vue、JS / TS、Python 和 Java 中的常见写法。</p>
    </div>
    <template v-else>
      <div class="toolbar">
        <button class="pick" :aria-expanded="choice" @click="choice=!choice">
          <MousePointer2 :size="15"/><span>{{origin?.label || '选择入口'}}</span><ChevronDown :size="15"/>
        </button>
        <button class="text-btn" v-if="current" @click="from(current)">从{{selected?'选区':'当前文件'}}追踪</button>
        <button class="text-btn" @click="flip">{{direction==='forward'?'从终点反查':'从起点顺查'}}</button>
      </div>
      <section v-if="choice" class="chooser">
        <label><Search :size="15"/><input v-model="search" aria-label="查找流程入口" placeholder="搜索事件、函数、接口或路径"/><button aria-label="关闭入口选择" @click="choice=false"><X :size="14"/></button></label>
        <button v-for="(item,i) in list.slice(0,cap)" :key="i" @click="select(item)">
          <span>{{types[item.kind]}}</span><div>{{item.label}}<small>{{item.anchor.path}} · L{{item.anchor.start}}</small></div>
        </button>
        <p v-if="!list.length">没有匹配的入口，试试英文函数名或文件名。</p>
        <button v-if="cap<list.length" @click="cap+=25">显示更多 · 共 {{list.length}} 项</button>
      </section>
      <div v-if="origin" class="origin">{{direction==='forward'?'向下追踪':'向上追溯'}} · {{origin.anchor.path}} · L{{origin.anchor.start}}</div>
      <template v-if="edge">
        <nav aria-label="流程步骤" class="steps">
          <button v-for="(hop,i) in trace" :key="i" :aria-current="step===i?'step':undefined"
            :class="{passed:i<step}" @click="step=i"><i>{{i+1}}</i><span>{{hop.label}}</span></button>
        </nav>
        <section class="walk">
          <header>
            <span>{{types[edge.kind]}}</span><b>{{step+1}} / {{trace.length}}</b>
            <button aria-label="上一步" :disabled="step===0" @click="step--"><ArrowLeft :size="16"/></button>
            <button aria-label="下一步" :disabled="step===trace.length-1" @click="step++"><ArrowRight :size="16"/></button>
          </header>
          <div :key="direction+step+edge.label" class="explanation">
            <h3>{{edge.label}}</h3><p>{{edge.detail}}</p>
            <template v-for="(side,i) in pair" :key="i">
              <div v-if="i" class="bridge"><ArrowDown :size="15"/>{{direction==='forward'?'到达':'来自'}}</div>
              <button class="source" @click="emit('jump',side.anchor)">
                <strong><span>{{side.role}}</span>{{side.anchor.path}} · L{{side.anchor.start}}<ArrowUpRight :size="14"/></strong>
                <code v-for="(line,j) in side.lines" :key="j"><i>{{side.start+j}}</i><span>{{line||' '}}</span></code>
                <small v-if="side.more>0">另有 {{side.more}} 行，打开源码查看</small>
              </button>
            </template>
          </div>
          <footer><button class="text-btn" @click="ask(edge)"><CircleHelp :size="15"/>问问这一步</button>
            <button v-if="step<trace.length-1" class="button small primary" @click="step++">继续追踪 <ArrowRight :size="14"/></button>
            <button v-else class="button small" @click="emit('jump',pair[1].anchor)">打开源码 <ArrowUpRight :size="14"/></button>
          </footer>
        </section>
        <p class="hint">每次展示一条可定位的路径。若有多个分支，可以切换入口单独查看。{{trace.length===12?'已展示 12 步，可从末尾源码继续。':''}}</p>
      </template>
      <p v-else class="hint">这个位置没有找到{{direction==='forward'?'后续调用':'上游调用'}}。可以反向追踪，或展开入口列表，换一行试试。</p>
    </template>
  </div>
</template>
<style scoped>
.flow-view{height:100%;overflow:auto;overscroll-behavior:contain;padding:clamp(16px,2vw,32px);font-size:13px;scrollbar-width:thin}
.heading,.heading h2,.toolbar,.pick,.chooser label,.chooser>button,.steps,.steps button,.walk header,.walk header button,.bridge,.source strong,footer{display:flex;align-items:center;gap:9px}
.heading,footer{justify-content:space-between;flex-wrap:wrap}
.heading h2,.empty h3{margin:0;font-size:17px}
.heading span,.origin,.hint{color:#67816f;font-size:12px;overflow-wrap:anywhere}
.toolbar{margin-top:20px;flex-wrap:wrap;gap:14px}
.pick{background:#f3f7ef;border:1px solid var(--edge);border-radius:9px;min-width:130px;max-width:100%;padding:9px 12px;flex:1}
.pick span,.steps button span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pick span{font-weight:550;flex:1;text-align:left}
.chooser{border:1px solid var(--edge);border-radius:12px;padding:0 10px;max-height:260px;overflow:auto;margin-top:8px;background:white}
.chooser label{padding:10px 5px;background:white;position:sticky;top:0;border-bottom:1px solid var(--edge)}
.chooser input{background:none;color:var(--ink);flex:1;min-width:0;outline:none;border:0}
.chooser>button{padding:10px 8px;text-align:left;width:100%;overflow-wrap:anywhere}
.chooser>button:hover{background:#f2f6ef}
.chooser>button span{font-size:11px;flex:none;color:var(--green)}
.chooser small{display:block;color:#75877a;margin-top:4px}
.origin{margin:10px 0}
.steps{gap:6px;flex-wrap:wrap;margin:17px 0}
.steps button{border:1px solid var(--edge);border-radius:22px;padding:6px 10px 6px 6px;font-size:12px;max-width:100%;gap:6px}
.steps i{font:500 11px ui-monospace,monospace;text-align:center;background:#eff3eb;border-radius:50%;width:21px;line-height:21px;flex:none;color:var(--green)}
.steps .passed{background:#edf5ec}
.steps [aria-current]{color:white;background:var(--green);border-color:var(--green)}
.walk{border:1px solid var(--edge);border-radius:14px;padding:clamp(12px,1.4vw,24px);background:#f7f9f5}
.walk header{color:#52785e;font-size:12px}
.walk header span{margin-right:auto}
.walk header button{padding:6px;border:1px solid var(--edge);background:white;border-radius:8px}
.explanation h3{margin:8px 0;font-size:17px;overflow-wrap:anywhere}
.explanation p,.hint,.empty p,.chooser p{line-height:1.75;margin:10px 0;color:#5b7061}
.source{display:block;padding:11px 13px;width:100%;text-align:left;border:1px solid var(--edge);background:#fff;border-radius:10px}
.source:hover{border-color:#8eaf92}
.source strong{font-size:12px;overflow-wrap:anywhere;line-height:1.65;margin-bottom:7px}
.source strong span{color:#648569;font-weight:400;flex:none}
.source strong svg{margin-left:auto}
.source code{display:flex;gap:10px;font:12px/1.7 ui-monospace,monospace;color:#335448;white-space:pre-wrap;overflow-wrap:anywhere}
.source code i{flex:none;width:3ch;text-align:right;font-style:normal;color:#90a396}
.source small{display:block;color:#67816f;margin-top:4px}
.bridge{justify-content:center;font-size:11px;color:#648569;padding:7px}
footer{margin-top:16px}
.empty{margin:50px auto;max-width:440px;text-align:center}
.empty h3{margin:16px 0 8px}
@media(prefers-reduced-motion:no-preference){.explanation{animation:reveal .28s ease-out} @keyframes reveal{from{opacity:.25;transform:translateX(8px)}}}
</style>
