import type { Anchor, SearchTerms, Snippet } from './retrieval'

type Action = 'search' | 'definition' | 'callers'
type Lookup = { action:Action; query:string }
export type LocalAction = Lookup | {
  action:'rank'; query:string; rewrite?:SearchTerms; focus?:Anchor; currentPath?:string; target?:Anchor
}
type Trail = Lookup & {added:number}
export type Claim = {index:number;verdict:'supported';source_id:string;quote:string}
type Block = {title:string;body:string;source_ids:string[]}
type Decision = Lookup | {action:'answer';blocks:Block[];claims:Claim[]} | {action:'insufficient'}
type Context = {
  previous?:Snippet[];run:string;question:string;history:{question:string;answer:string}[];focus?:Anchor;currentPath?:string;target?:Anchor
}
type Tools = {
  signal:AbortSignal
  rewrite:(body:{run:string;question:string})=>Promise<SearchTerms>
  local:(tool:LocalAction)=>Promise<Snippet[]>
  decide:(body:{run:string;mode:'ask';round:number;trail:Trail[];question:string;sources:Snippet[];
    focus_id:string|null;history:Context['history']})=>Promise<Decision>
  status:(label:string)=>void
}

const labels = {search:'查找',definition:'定位定义',callers:'查找调用方'}
const MAX_ROUNDS = 5

// Each source keeps its first ID for the entire turn. Caps apply to the union of
// all disclosed snippets, not to a fresh window on every tool call.
function append(sources:Snippet[], candidates:Snippet[], limit:number) {
  let remaining = 24000 - sources.reduce((n,s)=>n+s.text.length,0)
  const result = [...sources]
  for (const s of candidates) {
    if (result.length >= 12 || result.length - sources.length >= limit) break
    if (s.text.length > remaining || s.text.length > 4000 ||
        result.some(old=>old.path===s.path && old.start<=s.start && old.end>=s.end)) continue
    result.push({...s,id:'s'+(result.length+1)})
    remaining -= s.text.length
  }
  return result
}

export async function investigate(ctx:Context, tools:Tools) {
  const {question,run,focus,currentPath,target,history} = ctx
  const trace:string[] = []
  const trail:Trail[] = []
  const {signal,status} = tools
  signal.throwIfAborted()
  status('正在整理检索词')
  let rewrite:SearchTerms|undefined
  try {
    rewrite = await tools.rewrite({run,question})
  } catch (error) {
    // Invalid model output can fall back to the original query. Never bypass
    // authentication, server-side secret screening, cancellation or budgets.
    if ((error as {code?:string})?.code !== 'OUTPUT_INVALID') throw error
    trace.push('改写未通过检查，沿用原问题')
  }
  signal.throwIfAborted()
  if (rewrite?.terms.length) trace.push('检索词 · '+rewrite.terms.join('、'))
  let sources = append([], await tools.local({action:'rank',query:question,rewrite,focus,currentPath,target}),5)
  if (!sources.length && !focus && !currentPath && ctx.previous?.length &&
      /^(?:它|这几行|这个方法|这个函数|刚才|上面|上一步|那它|那这里|这里|它们)/.test(question)) {
    sources = append([],ctx.previous,2)
    trace.push('沿用上一轮回答的引用')
  }
  trace.push('首次定位 · '+sources.length+' 段')
  const base = {question,focus,trace}
  for (let round = 1; round <= MAX_ROUNDS && sources.length; round++) {
    signal.throwIfAborted()
    status('第 '+round+' / 5 轮 · 正在核对 '+sources.length+' 段源码')
    const step = await tools.decide({run,mode:'ask',round,question,sources,history,trail:[...trail],
      focus_id:focus ? sources[0].id : null})
    signal.throwIfAborted()
    if (step.action === 'answer') {
      trace.push('已逐条复核 '+step.claims.length+' 条结论的引用')
      return {...base,sources,response:{blocks:step.blocks,claims:step.claims}}
    }
    if (step.action === 'insufficient' || round === MAX_ROUNDS || sources.length >= 12) break
    const {action,query} = step
    if (!Object.hasOwn(labels, action) || !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(query) ||
        trail.some(t=>t.action===action && t.query.toLowerCase()===query.toLowerCase())) break
    const label = labels[action]+' '+query
    status(label)
    const next = append(sources,await tools.local({action,query}),3)
    const added = next.length - sources.length
    trace.push(label+' · 新增 '+added+' 段')
    trail.push({action,query,added})
    sources = next
  }
  return {...base,sources,insufficient:true}
}
