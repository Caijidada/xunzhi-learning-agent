import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { api, requestId } from '../api'
import { investigate, type LocalAction, type Claim } from './research'
import type { Anchor, Snippet } from './retrieval'
import type { projectGuide } from './guide'
import type { importLinks } from './imports'
import type { ProjectSnapshot, Work } from './project.worker'
import type { FlowIndex } from './flowTrace'

export type Answer = { claims?:Claim[]; blocks:{title:string;body:string;source_ids:string[]}[] }
type Message = { question:string; sources:Snippet[]; response?:Answer; focus?:Anchor; trace?:string[]; insufficient?:boolean }
type Settings = Record<'planner'|'tutor',{configured:boolean;model:string;base_url:string}>
type Mode = 'overview' | 'ask'
type Selection = Anchor | null

// A separate reply port keeps a moving preview from replacing a research result.
function lookup(worker:Worker, tool:LocalAction, signal:AbortSignal):Promise<Snippet[]> {
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const {port1,port2} = new MessageChannel()
    const cancel = ()=>{ finish(); reject(signal.reason) }
    const timeout = setTimeout(()=>{ finish(); reject(new Error('本地检索超时，请重试。')) },20000)
    function finish() {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      port1.close()
    }
    signal.addEventListener('abort', cancel, {once:true})
    port1.onmessage = ({data})=>{
      finish()
      if (data.error) reject(new Error(data.error))
      else resolve(data.sources)
    }
    worker.postMessage({kind:'lookup',tool,reply:port2} satisfies Work,[port2])
  })
}

export function useProject() {
  const snapshot = shallowRef<ProjectSnapshot>()
  const guide = shallowRef<ReturnType<typeof projectGuide>>()
  const links = shallowRef<ReturnType<typeof importLinks>>()
  const flows = shallowRef<FlowIndex>()
  const selected = ref<Selection>(null)
  const flowTarget = shallowRef<Anchor>()
  const path = ref('')
  const question = ref('')
  const models = shallowRef<Settings>()
  const overview = shallowRef<Snippet[]>([])
  const summary = shallowRef<Answer>()
  const turns = shallowRef<Message[]>([])
  const hits = shallowRef<Snippet[]>([])
  const progress = ref<number|null>(null)
  const error = ref('')
  const selectionError = ref('')
  const pending = ref<Mode>()
  const searching = ref(false)
  const autoGuide = ref(false)
  const localOnly = ref(false)
  const deep = ref(false)
  const phase = ref('')
  let worker:Worker | undefined
  let request:AbortController | undefined
  let seq = 0
  let debounce:ReturnType<typeof setTimeout> | undefined
  let queued:'ask'|'local'|undefined
  const canAsk = computed(() => !localOnly.value && !!models.value?.tutor.configured)
  const history = computed(() => turns.value.filter(t => t.response).slice(-4).map(t => ({
    question:t.question,
    answer:t.response!.blocks.map(b=>b.body).join('\n').slice(0, 4000),
  })))
  async function loadModels() {
    try { models.value = await api<Settings>('/model-settings') }
    catch { models.value = undefined }
  }
  function abort() {
    request?.abort()
    request = undefined
    pending.value = undefined
    queued = undefined
  }
  function close() {
    abort()
    worker?.terminate()
    worker = undefined
    clearTimeout(debounce)
    seq++
    snapshot.value = guide.value = summary.value = links.value = flows.value = undefined
    turns.value = []
    overview.value = hits.value = []
    error.value = selectionError.value = question.value = path.value = ''
    progress.value = selected.value = null
    searching.value = localOnly.value = deep.value = false
  }
  function scan(files:File[], demo = false) {
    if (!files.length) return
    close()
    const withGuide = autoGuide.value && !demo && models.value?.planner.configured
    autoGuide.value = false
    progress.value = 0
    worker = new Worker(new URL('./project.worker.ts', import.meta.url), {type:'module'})
    worker.onerror = () => {
      progress.value = null
      searching.value = false
      error.value = '本地分析未能完成，请重新选择源码目录。'
      queued = undefined
    }
    worker.onmessage = ({data}) => {
      if (data.kind === 'flows') flows.value = data.flows
      if (data.kind === 'progress') progress.value = Math.floor(data.done * 100 / data.total)
      if (data.kind === 'empty') {
        const reasons = Object.entries(data.skipped).map(([key,value]) => key + ' ' + value)
        close()
        error.value = '没有找到可读源码，请换一个目录。' + reasons.join(' · ')
      }
      if (data.kind === 'ready') {
        progress.value = null
        guide.value = data.guide
        links.value = data.links
        overview.value = hits.value = data.overview
        snapshot.value = data.project
        if (withGuide) void generate('overview')
      }
      if (data.seq !== undefined && data.seq !== seq) return
      if (data.kind === 'error') {
        if (data.seq !== undefined) selectionError.value = data.message
        else error.value = data.message
        searching.value = false
        progress.value = null
        queued = undefined
      }
      if (data.kind === 'hits') {
        hits.value = data.sources
        searching.value = false
        if (queued) {
          const mode = queued
          queued = undefined
          void send(mode === 'local')
        }
      }
    }
    worker.postMessage({kind:'scan',files,paths:files.map(f=>f.webkitRelativePath)} satisfies Work)
  }

  // The second endpoint belongs only to the current flow question.
  watch([path, selected], () => { flowTarget.value = undefined }, {flush:'sync'})
  watch(question, value => { if (!value.trim()) flowTarget.value = undefined }, {flush:'sync'})
  // Invalidate the preview synchronously. A late search must never send the previous selection.
  watch([question, path, selected, flowTarget], () => {
    clearTimeout(debounce)
    queued = undefined
    const seqNow = ++seq
    hits.value = []
    selectionError.value = ''
    if (!worker || !snapshot.value) return
    const query = question.value.trim()
    const focus = selected.value ? {...selected.value} : undefined
    if (!query && !focus && !path.value) {
      hits.value = overview.value
      searching.value = false
      return
    }
    searching.value = true
    debounce = setTimeout(() => {
      worker?.postMessage({kind:'search',seq:seqNow,query,focus,currentPath:path.value,
        target:flowTarget.value ? {...flowTarget.value} : undefined} satisfies Work)
    }, 120)
  }, {flush:'sync'})

  async function generate(mode:Mode) {
    if (!snapshot.value || pending.value) return
    const asking = mode === 'ask'
    const sources = asking ? hits.value : overview.value
    const prompt = asking ? question.value.trim() : ''
    const focus = asking && selected.value ? {...selected.value} : undefined
    const activeWorker = worker
    const research = asking && deep.value && canAsk.value
    if ((!sources.length && !research) || (asking && !prompt) || !activeWorker) return
    const controller = new AbortController()
    request = controller
    pending.value = mode
    phase.value = ''
    error.value = ''
    try {
      if (research) {
        const post = <T>(endpoint:string, body:unknown)=>api<T>('/projects/'+endpoint,{
          method:'POST',signal:controller.signal,body:JSON.stringify(body),
        })
        const tutor = models.value!.tutor
        const expected = {model:tutor.model,base_url:tutor.base_url}
        const last = turns.value.at(-1)
        const cited = new Set(last?.response?.blocks.flatMap(block=>block.source_ids))
        const turn = await investigate({
          previous:last?.sources.filter(source=>cited.has(source.id)),
          question:prompt,run:requestId(),focus,currentPath:path.value,history:history.value,
          target:flowTarget.value ? {...flowTarget.value} : undefined,
        },{
          signal:controller.signal, status:label=>{phase.value=label},
          local:tool=>lookup(activeWorker,tool,controller.signal),
          rewrite:body=>post('rewrite',body),
          decide:body=>post('research',{...body,expected}),
        })
        if (request !== controller) return
        turns.value = [...turns.value, turn]
        if (question.value.trim() === prompt) question.value = ''
        return
      }
      const response = await api<Answer>('/projects/assist', {
        method:'POST', signal:controller.signal,
        body: JSON.stringify({mode, question:prompt, sources, focus_id:focus ? sources[0].id : null,
          history:asking ? history.value : []}),
      })
      if (request !== controller) return
      if (asking) {
        turns.value = [...turns.value, {question:prompt, sources, response, focus}]
        if (question.value.trim() === prompt) question.value = ''
      } else summary.value = response
    } catch (e) {
      if (request === controller) error.value = e instanceof Error ? e.message : '请求未完成，请重试。'
    } finally {
      if (request === controller) {
        request = undefined
        pending.value = undefined
      }
    }
  }
  function send(local = false) {
    if (!question.value.trim() || pending.value || selectionError.value) return
    if (searching.value) {
      queued = local || !canAsk.value ? 'local' : 'ask'
      return
    }
    if ((deep.value || hits.value.length) && !local && canAsk.value) return generate('ask')
    turns.value = [...turns.value, {question:question.value.trim(), sources:hits.value,
      focus:selected.value ? {...selected.value} : undefined}]
    question.value = ''
    error.value = ''
  }
  onBeforeUnmount(close)
  return {path, deep, phase, snapshot, selected, flowTarget, guide, links, flows, overview, summary, models, canAsk, localOnly, history, turns, hits,
    progress, searching, selectionError, error, pending, question, autoGuide, scan, close, send, generate, abort, loadModels}
}
