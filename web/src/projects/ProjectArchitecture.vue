<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowRight, ArrowUpRight, FileCode2, Focus, Folder, Maximize2, Minus, Network, Plus, Route, Search, X } from '@lucide/vue'
import { architecture, groupFor, neighborhood, type Scale } from './architecture'
import { diagram, box } from './architectureLayout'
import type { Anchor, ProjectFile } from './retrieval'
import type { FlowIndex } from './flowTrace'

const props = defineProps<{files:ProjectFile[];index:FlowIndex;path:string}>()
const emit = defineEmits<{jump:[loc:Anchor];trace:[loc:Anchor]}>()
const scale = ref<Scale>('folder')
const chosen = ref('')
const focus = ref('')
const query = ref('')
const searchLimit = ref(20)
const rowLimit = ref(8)
const graph = computed(()=>architecture(props.files,props.index,scale.value))
const view = computed(()=>neighborhood(graph.value,focus.value))
const active = computed(()=>graph.value.nodes.find(n=>n.id===chosen.value))
const matches = computed(()=>graph.value.nodes.filter(n=>n.id.toLowerCase().includes(query.value.trim().toLowerCase())))
const targets = computed(()=>new Set(graph.value.arcs.flatMap(e=>
  e.source===chosen.value ? [e.target] : e.target===chosen.value ? [e.source] : [])))
const relations = computed(()=>props.index.edges.filter(e=>[e.from,e.to].some(a=>groupFor(a.path,scale.value)===chosen.value)))
const kinds = {http:'接口',call:'调用',event:'事件',import:'导入',link:'关联'}
const panel = ref<HTMLElement>()
const viewport = ref<HTMLElement>()
const available = ref({w:600,h:340})
const drawing = computed(()=>{
  const {nodes,arcs}=view.value
  const vertical=diagram(nodes,arcs)
  const horizontal=diagram(nodes,arcs,true)
  const fit = (w:number,h:number)=>Math.min(available.value.w/w, available.value.h/h)
  return fit(horizontal.width,horizontal.height) > fit(vertical.width,vertical.height) ? horizontal : vertical
})
const zoom = ref<number>()
const factor = computed(()=>zoom.value ?? Math.max(.76,Math.min(1.15,available.value.w/drawing.value.width,
  available.value.h/drawing.value.height)))
const boardSize = computed(()=>({width:drawing.value.width*factor.value+'px',height:drawing.value.height*factor.value+'px'}))
let observer:ResizeObserver|undefined
onMounted(()=>{
  observer = new ResizeObserver(([entry])=>{
    const {width:w,height:h}=entry.contentRect
    if(w>0 && h>0) available.value={w,h}
  })
  observer.observe(viewport.value!)
})
onBeforeUnmount(()=>observer?.disconnect())
function fit() {
  zoom.value=Math.min(1.15,available.value.w/drawing.value.width,available.value.h/drawing.value.height)
}
async function magnify(by:number) {
  const el=viewport.value!
  const last=factor.value
  const x=(el.scrollLeft+el.clientWidth/2)/last,y=(el.scrollTop+el.clientHeight/2)/last
  zoom.value=Math.max(.3,Math.min(2,last*by))
  await nextTick()
  el.scrollTo(x*factor.value-el.clientWidth/2,y*factor.value-el.clientHeight/2)
}
function setScale(next:Scale) {
  scale.value=next
  query.value=chosen.value=focus.value=''
}
function select(id:string, only=false) {
  query.value=''
  chosen.value=id
  if (only) focus.value=id
  rowLimit.value=8
}
watch(query,()=>{searchLimit.value=20})
watch(view,()=>{
  zoom.value=undefined
  nextTick(()=>viewport.value?.scrollTo(0,0))
})
function openFile(path:string) {emit('jump',{path,start:1,end:1})}
let drag:{x:number;y:number;left:number;top:number}|undefined
function start(e:PointerEvent) {
  if(e.button!==0 || e.pointerType==='touch' || (e.target as Element).closest('button')) return
  const el=viewport.value!
  el.setPointerCapture(e.pointerId)
  drag={x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop}
}
function move(e:PointerEvent) {
  if(drag) viewport.value?.scrollTo(drag.left+drag.x-e.clientX,drag.top+drag.y-e.clientY)
}
</script>

<template>
  <section ref="panel" class="map-panel">
    <div class="map-header">
      <h2><Network :size="17"/>项目架构</h2>
      <div class="scope">
        <button :aria-pressed="scale==='folder'" @click="setScale('folder')">按目录</button>
        <button :aria-pressed="scale==='file'" @click="setScale('file')">按文件</button>
      </div>
    </div>
    <div class="map-bar">
      <label><Search :size="14"/><input type="search" aria-label="定位架构节点" placeholder="定位目录或文件" v-model="query" @keydown.esc="query=''"/></label>
      <button v-if="path" class="text-btn" @click="select(groupFor(path,scale),true)">定位当前文件</button>
      <button v-if="focus" class="text-btn" @click="select('');focus=''">查看全图</button>
    </div>
    <div class="matches" v-if="query.trim()">
      <button v-for="n in matches.slice(0,searchLimit)" :key="n.id" @click="select(n.id,true)">{{n.id}}</button>
      <button v-if="matches.length>searchLimit" @click="searchLimit+=20">更多结果</button>
      <p v-if="!matches.length">没有找到这个{{scale==='folder'?'目录':'文件'}}。</p>
    </div>
    <div class="stage">
      <div class="viewport" ref="viewport" @pointerdown="start" @pointermove="move" @lostpointercapture="drag=undefined">
        <div class="board" :style="boardSize">
          <div class="transform" :style="{width:drawing.width+'px',height:drawing.height+'px',transform:'scale('+factor+')'}">
            <svg :width="drawing.width" :height="drawing.height" aria-hidden="true">
              <defs>
                <marker id="dep-arrow" markerWidth="7" markerHeight="7" refX="6.4" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7 Z" fill="#528367"/></marker>
              </defs>
              <path v-for="{arc,path:route} in drawing.routes" :key="arc.source+'|'+arc.target"
                :d="route" fill="none" marker-end="url(#dep-arrow)" stroke="#638f74" stroke-width="1.7"
                :class="{muted:chosen && arc.source!==chosen && arc.target!==chosen,imports:arc.evidence.every(e=>e.kind==='import')}"/>
            </svg>
            <button v-for="{node,left,top} in drawing.positions" :key="node.id" class="unit" :title="node.id"
              :aria-label="'查看节点 '+node.id" :aria-pressed="chosen===node.id" :class="{muted:chosen && node.id!==chosen && !targets.has(node.id)}"
              :style="{left:left+'px',top:top+'px',width:box.width+'px',height:box.height+'px'}"
              @click="select(node.id)">
              <component :is="scale==='file'?FileCode2:Folder" :size="17"/>
              <span><b>{{node.title}}</b><small>{{scale==='folder'?node.members.length+' 个文件':node.id.slice(0,node.id.lastIndexOf('/')+1)||'根目录'}} · {{node.degree}} 条连线</small></span>
            </button>
          </div>
        </div>
      </div>
      <div class="legend">
        <span>→ 调用或请求　⇢ 仅导入</span>
        <div><button aria-label="缩小架构图" @click="magnify(.8)"><Minus :size="14"/></button>
          <button title="恢复原始比例" @click="zoom=1">{{Math.round(factor*100)}}%</button>
          <button aria-label="放大架构图" @click="magnify(1.25)"><Plus :size="14"/></button>
          <button aria-label="适应画布" @click="fit"><Maximize2 :size="14"/></button></div>
      </div>
    </div>
    <div class="stats">
      <span>{{view.nodes.length}} / {{graph.nodes.length}} 个节点 · {{view.arcs.length}} / {{graph.arcs.length}} 条连线</span>
      <span v-if="graph.partial">仅显示已解析的关系</span>
      <span v-if="view.hiddenNodes || view.hiddenArcs">搜索可定位未显示的节点</span>
    </div>
    <section v-if="active" class="detail">
      <div class="detail-head"><b>{{active.id==='.'?'根目录':active.id}}</b>
        <button class="text-btn" v-if="focus!==chosen" @click="select(chosen,true)"><Focus :size="14"/>只看相邻</button>
        <button class="icon-btn" aria-label="关闭节点详情" @click="select('')"><X :size="15"/></button>
      </div>
      <details v-if="scale==='folder'"><summary>浏览 {{active.members.length}} 个文件</summary>
        <div class="members"><button v-for="member in active.members" :key="member" @click="openFile(member)">{{member}}</button></div>
      </details>
      <button v-else class="text-btn" @click="openFile(active.id)">打开源码 <ArrowUpRight :size="14"/></button>
      <p v-if="!relations.length">没有找到能确认的直接关系，可以打开文件查看实现。</p>
      <article v-for="(edge,i) in relations.slice(0,rowLimit)" :key="i">
        <div><small>{{kinds[edge.kind]}}</small><b>{{edge.label}}</b>
          <button v-if="edge.kind!=='import'" class="text-btn" @click="emit('trace',edge.from)"><Route :size="13"/>追踪流程</button>
        </div>
        <div class="pair"><button @click="emit('jump',edge.from)">{{edge.from.path}} · L{{edge.from.start}}</button>
          <ArrowRight :size="13"/><button @click="emit('jump',edge.to)">{{edge.to.path}} · L{{edge.to.start}}</button>
        </div>
      </article>
      <button v-if="relations.length>rowLimit" class="text-btn" @click="rowLimit+=10">更多源码关系 · 共 {{relations.length}} 条</button>
    </section>
    <p v-else class="help">点击节点查看引用双方的源码和行号。箭头指向被使用的一方，目录内的关系可在「按文件」中展开。{{!graph.arcs.length?'当前层级没有可确认的跨节点连线。':''}}</p>
  </section>
</template>

<style scoped>
.map-panel{height:100%;overflow:auto;overscroll-behavior:contain;padding:clamp(12px,1.8vw,26px);font-size:13px;scrollbar-width:thin}
.map-header,h2,.scope,.map-bar,.map-bar label,.legend,.legend div,.stats,.detail-head,article div,.unit{display:flex;align-items:center;gap:9px}
.map-header,.legend,.stats{justify-content:space-between}
.map-header h2{font-size:17px;margin:0}
.scope{background:#edf2ea;border-radius:20px;padding:3px;gap:2px}
.scope button{padding:6px 11px;font-size:12px;border-radius:20px}
.scope [aria-pressed=true]{background:var(--green);color:white}
.map-bar{margin:16px 0 11px;flex-wrap:wrap}
.map-bar label{flex:1;min-width:125px;padding:8px 10px;border:1px solid var(--edge);border-radius:8px;color:#668071}
.map-bar input{outline:none;background:transparent;border:none;min-width:0;flex:1;color:var(--ink)}
.matches,.members{max-height:200px;overflow:auto}
.matches button,.members button{display:block;text-align:left;width:100%;padding:8px;font-size:12px;overflow-wrap:anywhere}
.matches button:hover,.members button:hover{background:var(--tint)}
.stage{border:1px solid #dae4d6;border-radius:14px;overflow:hidden}
.viewport{display:flex;height:clamp(260px,36vh,440px);overflow:auto;scrollbar-width:thin;cursor:grab;overscroll-behavior:contain;background:radial-gradient(#d6e3d4 .85px,transparent 1px) 0 0 / 17px 17px,#f8faf6;user-select:none}
.viewport:active{cursor:grabbing}
.board{position:relative;flex:none;margin:auto;overflow:hidden}
.transform{position:absolute;transform-origin:top left;top:0;left:0}
.unit{position:absolute;border-radius:11px;text-align:left;padding:8px 10px;background:#fff;border:1px solid #a8c2a8;box-shadow:0 2px 4px #1c47200a;transition:opacity .2s,background .2s}
.unit span{min-width:0}
.unit b,.unit small{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.unit b{font-size:13px}
.unit small{font-size:11px;color:#667d6b;margin-top:6px}
.unit:hover,.unit[aria-pressed=true]{background:#e2f1de;border:2px solid #468060}
.muted{opacity:.38}
.imports{stroke-dasharray:4 4}
.legend,.stats,.help,.detail p,.matches p{color:#658070;font-size:12px;line-height:1.75;flex-wrap:wrap}
.legend{background:#f4f7f1;border-top:1px solid var(--edge);padding:6px 12px}
.legend div{gap:3px;margin-left:auto}
.legend button{padding:5px;border-radius:5px}
.legend button:hover{background:white}
.stats,.help{margin-top:12px}
.detail{margin-top:12px;border-top:1px solid var(--edge);padding-top:12px}
.detail-head b,article b{flex:1;overflow-wrap:anywhere}
.detail summary,.detail>.text-btn{cursor:pointer;padding:9px 0;color:#456b51}
article{padding:10px 0;border-top:1px solid #edf1e9;font-size:12px}
article small{padding:3px 6px;border-radius:5px;background:var(--tint);font-size:11px}
.pair{margin-top:6px;flex-wrap:wrap}
.pair button{font:12px/1.65 ui-monospace,monospace;color:#346650;overflow-wrap:anywhere;text-align:left;padding:2px}
.pair button:hover{text-decoration:underline}
</style>
