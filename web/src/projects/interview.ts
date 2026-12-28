import type { Anchor, ProjectFile, Snippet } from './retrieval'

export type Difficulty = 'basic' | 'advanced' | 'design'
export type Scope = 'project' | 'file' | 'selection'
export type Challenge = { question:string; source_ids:string[] }
export type Review = {
  score:number; feedback:string; points:string[]; follow_up:string; source_ids:string[]
  accuracy?:number; evidence?:number; reasoning?:number
}
export type Card = Challenge & { sources:Snippet[]; ai:boolean; difficulty:Difficulty; follow?:boolean }
export type Attempt = { card:Card; answer:string; review:Review }
export type Practice = {
  question:string; answer:string; feedback:string; score:number; anchor:Anchor
  replay?: { ai:boolean; difficulty:Difficulty; anchors:Anchor[]; cited:number[] }
}

// Local self-reviews and older AI reviews have only a total. Never infer their breakdown.
export function scoreParts(review:Review) {
  const parts = [
    { label:'事实准确性', value:review.accuracy, max:50 },
    { label:'代码依据', value:review.evidence, max:30 },
    { label:'推理与表达', value:review.reasoning, max:20 },
  ]
  const valid = parts.filter((part):part is typeof part & { value:number } =>
    typeof part.value==='number' && Number.isInteger(part.value) && part.value>=0 && part.value<=part.max)
  return valid.length===parts.length && valid.reduce((sum,part)=>sum+part.value,0)===review.score ? valid : []
}

export function replayInfo(card:Card):Practice['replay'] {
  return { ai:card.ai, difficulty:card.difficulty, anchors:card.sources.map(anchorOf),
    cited:card.sources.flatMap((s,i)=>card.source_ids.includes(s.id) ? [i] : []) }
}

export const levels = [
  { id:'basic', label:'读懂实现', tip:'讲清输入、处理过程和结果' },
  { id:'advanced', label:'边界与测试', tip:'推演异常分支，设计验证用例' },
  { id:'design', label:'设计取舍', tip:'面对新需求，解释方案与代价' },
] as const

export function anchorOf({ path, start, end }:Anchor):Anchor {
  // Do not pass Snippet.text to the memory store, even as a nested extra property.
  return { path, start, end }
}

export function references(sources:Snippet[], ids:string[]) {
  return sources.filter(source => ids.includes(source.id))
}

// Spread the sample across the file. All line ranges refer to the unmodified snapshot.
export function fileExcerpts(file:ProjectFile):Snippet[] {
  const lines = file.text.split('\n')
  const slices:Snippet[] = []
  for (let i = 0; i < lines.length;) {
    if (!lines[i].trim() || lines[i].length > 4000) { i++; continue }
    const start = i
    let text = lines[i++]
    while (i < lines.length && i - start < 34 && text.length + 1 + lines[i].length <= 3000) {
      text += '\n' + lines[i++]
    }
    slices.push({ id:'s' + (slices.length+1), path:file.path, start:start+1, end:i, text })
  }
  if (slices.length <= 6) return slices
  return Array.from({length:6}, (_,i) => slices[Math.round(i * (slices.length-1) / 5)])
}

function rotate<T>(items:T[], n:number) {
  const offset = n % (items.length || 1)
  return items.slice(offset).concat(items.slice(0,offset))
}

/** Freeze a small, previewable round. A stale result must not silently replace a selection. */
export function practiceSources(scope:Scope, round:number, overview:Snippet[], file:Snippet[],
                                selected:Anchor|null, hits:Snippet[]) {
  let chosen:Snippet[]
  if (scope === 'selection') {
    const first = hits[0]
    if (!selected || !first || first.path !== selected.path || first.start !== selected.start ||
        first.end !== selected.end) return []
    chosen = [first, ...hits.slice(1,6)]
  } else if (scope === 'file') {
    chosen = rotate(file,round)
  } else {
    const docs = /\.(mdx?|rst|toml|json|txt|xml|ya?ml)$|(^|\/)readme$/i
    const code = overview.filter(source => !docs.test(source.path))
    chosen = [...rotate(code,round), ...overview.filter(source => docs.test(source.path))].slice(0,6)
  }
  return chosen.map((source,i) => ({...source,id:'s'+(i+1)}))
}

// Only reason about a single integer comparison, never evaluate user expressions.
function boundaryCase(line:string) {
  const match = line.match(/^(?:if|elif)\s*\(?\s*([a-zA-Z_$][\w$]*)\s*(<=|>=|===?|!==?|<|>)\s*(-?\d{1,12})\s*(?:\)\s*\{?|:)\s*$/)
  if (!match) return
  const [ , name, op, literal ] = match
  const n = Number(literal)
  const yes = op === '<' ? n-1 : ['>', '!=', '!=='].includes(op) ? n+1 : n
  const no = op === '<=' || op.startsWith('=') ? n+1 : op === '>=' ? n-1 : n
  return { name, yes, no }
}

function inspect(source:Snippet) {
  const rows = source.text.split('\n').map((text,i) => ({ text:text.trim(), line:source.start+i }))
    .filter(r => r.text && !/^(?:[{};]+|\/\/.*|#.*|\/\*.*|\*.*)$/.test(r.text))
  const declaration = /\b(?:def|function|class|interface|record|enum|func|fn)\s+([\w$]+)|\b(?:const|let|var)\s+([\w$]+)\s*=|(?:public|private|protected)\s+(?:\w+\s+)*([\w$]+)\s*\(/
  const signature = rows.find(row=>declaration.test(row.text) && !/^(?:var|let|const)\b/.test(row.text))
    ?? rows.find(row => declaration.test(row.text))
  const match = signature?.text.match(declaration)
  const name = match?.slice(1).find(Boolean)
  const condition = rows.find(r => /\b(?:if|elif|case|switch|catch|except|throw|raise)\b|v-if=/.test(r.text))
  const effect = rows.find(r => /\b(?:return|yield|fetch|emit|await|save|commit|throw|raise)\b|@click=/.test(r.text))
  const first = signature ?? rows[0] ?? { text:source.text.trim(), line:source.start }
  const target = name ? '「'+name+'」' : source.path.split('/').pop() + ' 第 ' + first.line + ' 行'
  const outcome = effect ?? rows.at(-1) ?? first
  const boundary = condition && boundaryCase(condition.text)
  return { first, target, condition, outcome, boundary }
}

export function localQuestion(source:Snippet, level:Difficulty, variant=0):Challenge {
  const { target, condition, outcome, boundary } = inspect(source)
  const branch = condition ? '第 '+condition.line+' 行的判断或异常处理' : '第 '+outcome.line+' 行的处理'
  const prompts = {
    basic: [
      '结合'+target+'，用一个具体例子解释这段实现接收什么、做了什么、最后能观察到什么结果？',
      '假设你要把'+target+'交接给同事。你会怎么说明它的职责，以及'+branch+'为什么放在这里？',
    ],
    advanced: [
      '针对'+target+'中'+branch+'，你会怎样设计两组不同的输入或前置条件？分别要验证什么结果？',
      '有人报告'+target+'的结果和预期不一致。你会先检查哪条输入或状态，又会怎样用测试复现？',
    ],
    design: [
      '如果另一个模块也要复用'+target+'，哪些逻辑适合抽出来？结合现有依赖说明代价和验证方法。',
      '如果要替换'+target+'的内部实现且保持调用方兼容，你会保护哪些约定？如何验证没有破坏原行为？',
    ],
  }
  if (boundary && condition) {
    const inputs = [boundary.yes, boundary.no].sort((a,b) => a-b).join(' 和 ')
    prompts.basic[0] = '看'+target+'中的第 '+condition.line+' 行。假设 '+boundary.name+' 分别为 '+inputs+
      '，哪次会进入这个分支？结合接下来的语句说明你会观察到什么。'
    prompts.advanced[0] = '如果'+target+'中第 '+condition.line+' 行的边界判断写错了，怎样用 '+
      boundary.name+' 为 '+inputs+' 的两组用例发现问题？分别说明预期的分支和断言。'
  }
  return {question:prompts[level][variant % 2],source_ids:[source.id]}
}

// Self-assessment is an explicit learner action, never an inferred evaluation of free text.
export function localChecklist(source:Snippet, level:Difficulty) {
  const { first, target, condition, outcome, boundary } = inspect(source)
  const clue = (row:typeof first) => '第 '+row.line+' 行「'+row.text.slice(0,88)+(row.text.length>88?'…':'')+'」'
  const branch = condition || outcome
  const items = {
    basic: [
      '我能结合'+clue(first)+'说明它接收的数据或依赖。',
      condition ? '我解释了'+clue(condition)+'会怎样改变执行路径。' : '我用一个具体例子，按顺序讲清了'+target+'的处理步骤。',
      '我描述了'+clue(outcome)+'可观察的结果，也指出了需要查别处才能确认的部分。',
    ],
    advanced: [
      '我为'+clue(branch)+'给出了两种不同的输入或状态。',
      '我逐一推演了这两种情况，并说明'+clue(outcome)+'在每种情况下是否会执行。',
      '我写清了测试前提和具体断言，包括不应该发生的状态变化。',
    ],
    design: [
      '我指出了'+clue(first)+'涉及的调用约定或外部依赖。',
      '我比较了两种改法，解释了为什么保留或调整'+clue(branch)+'。',
      '我给出了验证兼容性的回归用例，也说明了方案的限制。',
    ],
  }
  if (boundary) {
    const expected = '单独看'+clue(branch)+'，'+boundary.name+' 为 '+boundary.yes+
      ' 时成立，为 '+boundary.no+' 时不成立。我能解释这两种情况。'
    items.basic[1] = expected
    items.advanced[0] = expected
  }
  return items[level]
}

export function selfReview(card:Card, checks:number[]):Review {
  const items = localChecklist(card.sources[0],card.difficulty)
  const covered = items.map((_,i) => checks.includes(i))
  const n = covered.filter(Boolean).length
  return { score:Math.round(100*n/items.length), feedback:'本地自评 · 自己确认了 '+n+' / '+items.length+' 个要点。',
    points:items.map((point,i) => (covered[i]?'已覆盖 · ':'待补充 · ')+point),
    follow_up:'',source_ids:card.source_ids }
}

export function practiceKey(card:Card) {
  const src = card.sources[0]
  return JSON.stringify([card.ai,src.path,src.start,src.end,card.question])
}

export function summary(attempts:Attempt[]) {
  const latest = new Map<string,Attempt>()
  for (const item of attempts) latest.set(practiceKey(item.card),item)
  const rounds = Array.from(latest.values()).reverse()
  const retry = rounds.filter(item => item.review.score < 70)
  return { rounds, retry, passed:rounds.length-retry.length }
}
