/** Line-addressable, read-only project context. No source leaves the browser here. */
export type ProjectFile = { path: string; text: string }
export type Anchor = { path: string; start: number; end: number }
export type SearchTerms = { terms: string[]; anchors: string[] }
export type Snippet = Anchor & { id: string; text: string }

const MAX_LENGTH = 4000
const MAX_TOTAL = 24000
const MAX_HITS = 12

// Keep the complete identifier for exact matches, alongside its individual words.
const ignore = new Set(('from import return const async await export let var new this self class def function ' +
  'public private static void string int final true false null none the and how when what where does ' +
  'for with that why can you explain into call called code file').split(' '))

function* tokenize(text: string, split = true) {
  for (const [name] of text.matchAll(/[a-zA-Z_][a-zA-Z_0-9]*/g)) {
    const pieces = split && /_|[a-z0-9][A-Z]/.test(name)
      ? name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[ _]/) : []
    for (const token of [name, ...pieces]) {
      const key = token.toLowerCase()
      if (key.length > 1 && !ignore.has(key)) yield key
    }
  }
}

function terms(text: string, split = true) {
  return new Set(tokenize(text, split))
}

// Chinese comments have no space delimiters. Ignore question boilerplate.
function pairs(text: string) {
  const normalized = text.replace(/怎么|什么|哪里|如何|是否|为什么|这个|哪个|哪些|项目|代码|会不会|请问|还是|可以|怎样|负责|实现|时候|在哪|一下|这里|需要|告诉我|的是|里的/g, ' ')
  return Array.from(normalized.matchAll(/(?=([\u3400-\u9fff]{2}))/g), m=>m[1])
}

// Lightweight query expansion for common questions about code written in English.
const concepts: [RegExp, string][] = [
  [/登录|登陆|认证|鉴权/, 'login signin auth authenticate token'],
  [/权限|授权/, 'permission authorize access roles'],
  [/用户|账号/, 'user account'],
  [/订单|下单/, 'order orders checkout'],
  [/支付|付款/, 'payment pay checkout'],
  [/请求|接口|路由/, 'request route api endpoint'],
  [/启动|入口|初始化/, 'main init setup bootstrap startup create_app'],
  [/上传|导入/, 'upload _import importfile'],
  [/导出|下载/, 'export download'],
  [/解析|读取/, 'parse read load'],
  [/目录|文件夹/, 'directory folder'],
  [/数据库|落库|持久化|保存/, 'database db store save insert sqlite'],
  [/配置|设置/, 'config settings configure'],
  [/模型|大模型/, 'model provider llm'],
  [/问答|提问|答疑/, 'tutor ask chat question'],
  [/生成|创建/, 'generate create build'],
  [/讲义|讲解/, 'lesson lessons'],
  [/课程|章节/, 'course unit chapter curriculum'],
  [/删[除掉]|清理/, 'delete cleanup remove'],
  [/切换|模式/, 'switch activate depth mode'],
  [/检索|搜索/, 'search retrieve retrieval'],
  [/取消|停止/, 'cancel stop abort'],
  [/恢复|重试|续做/, 'resume retry restore'],
  [/预算|费用|用量/, 'budget cost usage'],
  [/缓存/, 'cache'],
  [/进度/, 'progress position'],
  [/任务/, 'job task'],
  [/测试/, 'test spec'],
  [/错误|异常|失败/, 'error exception fail'],
]

type Excerpt = Anchor & { text: string }
type Section = {
  excerpt: Excerpt
  words: Map<string, number>
  length: number
  kind: ReturnType<typeof fileKind>
  definitions: Set<string>
  pathWords: Set<string>
}

// These are ranking signals only. Names alone do not establish a runtime call graph.
function declarations(text: string) {
  const names = new Set<string>()
  for (const [, name] of text.matchAll(/\b(?:function|def|class|interface|enum|type|const|let|var)\s+([\w$]+)/g))
    names.add(name.toLowerCase())
  for (const [, name] of text.matchAll(/^[ \t]*(?:(?:public|private|protected|static|async|final|override)[ \t]+)*(?:[\w$.<>[\],?]+[ \t]+)?([\w$]+)\s*\([^()\n]*\)\s*(?:throws [\w., ]+)?\s*\{/gm))
    names.add(name.toLowerCase())
  return names
}

function fileKind(path:string) {
  if (/(?:^|\/)(?:test[s]?|__tests__|e2e|specs?|examples?|fixtures?|mocks?|demo)(?:\/|$)|(?:^|\/)test_|(?:\.test|\.spec|_test|(?:^|\/)demo)\.[^.]+$/i.test(path) || /Tests?\.[^.]+$/.test(path)) return 'test'
  if (/\.(?:mdx?|rst)$|(?:^|\/)(?:readme|docs)(?:\/|\.|$)/i.test(path)) return 'docs'
  return 'code'
}

function sections(file: ProjectFile, lines: string[]) {
  const result: Section[] = []
  const pathWords = terms(file.path)
  const kind = fileKind(file.path)
  const boundary = /^\s*(?:(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:def|function|class|interface|func)\s+|(?:public|private|protected)\s+.*\(|(?:[\w$.]+)\s*=\s*(?:async\s+)?function\b|(?:export\s+)?const\s+\w+\s*=\s*(?:async\s*)?\([^)]*\)\s*=>|@\w+\.(?:get|put|post|delete|patch)\()/
  for (let i = 0; i < lines.length;) {
    if (lines[i].length > MAX_LENGTH) { i++; continue }
    const start = i++
    let length = lines[start].length
    let split = start
    while (i < lines.length && i - start < 40 && length + 1 + lines[i].length <= 2400) {
      if (boundary.test(lines[i]) && !lines[i-1].trimStart().startsWith('@')) split = i
      length += 1 + lines[i++].length
    }
    if (i < lines.length && split - start >= 8) i = split
    const text = lines.slice(start, i).join('\n')
    if (!text.trim()) continue
    const words = new Map<string,number>()
    let size = 0
    for (const token of [...tokenize(text), ...pairs(text)]) {
      words.set(token, (words.get(token) ?? 0) + 1)
      size++
    }
    result.push({
      excerpt: { path: file.path, start: start + 1, end: i, text },
      words, length:size, definitions: declarations(text), pathWords, kind,
    })
  }
  return result
}

function priority(path: string) {
  const parts = path.toLowerCase().split('/')
  const name = parts.pop()!
  let score = -parts.length
  if (/^readme(?:\.|$)/.test(name)) score += parts.length ? 45 : 100
  else if (/^(?:main|app|index|server|manage|__main__|bootstrap)\.|application\.java$/.test(name)) score += 85
  else if (/^(?:package\.json|pyproject\.toml|pom\.xml|go\.mod|cargo\.toml|build\.gradle|requirements\.txt)$/.test(name)) score += 75
  else if (/(?:service|controller|router|workspace|api|core|store)/.test(name)) score += 55
  else if (/\.(?:java|py|tsx?|jsx?|vue|go|rs|rb|cs|php|cpp)$/.test(name)) score += 30
  if (/(?:^|\/)(?:tests?|examples?|fixtures?|vendor|docs)(?:\/|$)|[._]test\./i.test(path)) score -= 50
  return score
}

function collect(candidates: Excerpt[], focus?: Excerpt) {
  const result: Snippet[] = []
  let remaining = MAX_TOTAL
  const add = (excerpt: Excerpt) => {
    result.push({ ...excerpt, id: 's' + (result.length + 1) })
    remaining -= excerpt.text.length
  }
  if (focus) add(focus)
  const counts = new Map<string, number>()
  for (const item of candidates) {
    if (result.length >= MAX_HITS) break
    const count = counts.get(item.path) ?? 0
    if (item.text.length > remaining || count >= 3) continue
    if (focus && item.path === focus.path && item.start >= focus.start && item.end <= focus.end) continue
    add(item)
    counts.set(item.path, count + 1)
  }
  return result
}

export function createIndex(files: ProjectFile[]) {
  const byPath = new Map<string, string[]>()
  const chunks: Section[] = []
  const representatives: Excerpt[] = []
  for (const file of files) {
    const lines = file.text.split('\n')
    byPath.set(file.path, lines)
    const parts = sections(file, lines)
    chunks.push(...parts)
    if (parts.length) representatives.push(parts[0].excerpt)
  }

  // Links in license headers, issue trackers and examples are not implementations.
  const vocabulary = new Set<string>()
  for (const part of chunks) {
    if (part.kind !== 'code') continue
    const code = part.excerpt.text.replace(/https?:\/\/[^\s"'<>]+/gi, ' ')
    for (const word of tokenize(code)) vocabulary.add(word)
    for (const word of pairs(code)) vocabulary.add(word)
    for (const word of part.pathWords) vocabulary.add(word)
  }

  // Document frequency counts a section once even if a token occurs in every field.
  const df = new Map<string, number>()
  for (const part of chunks) {
    for (const key of new Set([...part.words.keys(), ...part.pathWords]))
      df.set(key, (df.get(key) ?? 0) + 1)
  }
  const average = chunks.reduce((total,p)=>total+p.length, 0) / chunks.length || 1
  const idf = (key:string) => Math.log(1 + (chunks.length - (df.get(key) ?? 0) + .5) / ((df.get(key) ?? 0) + .5))

  function overview() {
    // Include the best candidate from each directory before repeating a directory.
    const ranked = representatives.map(item => ({ item, score: priority(item.path) }))
      .sort((a, b) => b.score - a.score || a.item.path.localeCompare(b.item.path))
    const seen = new Set<string>()
    const first: Excerpt[] = [], rest: Excerpt[] = []
    for (const { item, score } of ranked) {
      const dir = item.path.slice(0, item.path.lastIndexOf('/') + 1)
      if (score >= 70 || (!seen.has(dir) && score >= 0)) first.push(item)
      else rest.push(item)
      seen.add(dir)
    }
    return collect([...first, ...rest])
  }

  function search(query: string, focus?: Anchor, currentPath?: string, target?: Anchor, rewrite?: SearchTerms) {
    let selection: Excerpt | undefined
    if (focus) {
      const { path, start, end } = focus
      const lines = byPath.get(path)
      if (!lines || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > lines.length)
        throw new RangeError('代码选区已失效，请重新选择')
      const text = lines.slice(start - 1, end).join('\n')
      if (!text.trim()) throw new RangeError('请选中包含代码的行')
      if (text.length > MAX_LENGTH) throw new RangeError('选区超过 4000 字符，请缩小范围')
      selection = { path, start, end, text }
    }
    const explicit = [...terms(query, false)].slice(0,48)
    const related = [...terms(selection?.text ?? '', false)].slice(0,80)
    const chinese = [...new Set(pairs(query))].slice(0,48)
    const expanded = concepts.filter(([pattern])=>pattern.test(query)).map(([,names])=>names.split(' '))
    const wantsTest = /测试|用例|断言|\b(?:tests?|spec|assert|fixtures?)\b/i.test(query)
    const wantsDoc = /文档|说明书|\b(?:readme|docs?)\b/i.test(query)
    const suggested = new Map<string,number>()
    for (const [position, word] of (rewrite?.terms ?? []).slice(0,12).entries()) {
      // Keep the original query authoritative. Split unfamiliar generated names once,
      // and count repeated stems only once even if several synonyms contain them.
      for (const key of terms(word)) {
        if (explicit.includes(key)) continue
        const boost = (key === word.toLowerCase() ? 1.25 : .65) * (1 - position * .035)
        suggested.set(key, Math.max(boost, suggested.get(key) ?? 0))
      }
    }
    const openContext = currentPath && (!query.trim() || /^(?:它|这里|这个文件|这个类|该文件|这份文件|这些代码|这段|当前文件)/.test(query.trim()))
    const wantOverview = /^(?:这个|整个|本)?(?:项目|系统|工程)?(?:主要模块如何协作|[的有哪些]*架构|是做什么的|概览|整体结构|有哪些模块|从哪里启动)[？?。]?$/.test(query.trim())
    const scoped = selection || openContext
    if (!scoped && wantOverview) return overview()
    if (!scoped && rewrite && !rewrite.terms.length && !rewrite.anchors.length) return []
    const anchors = [...new Set((rewrite?.anchors ?? []).map(key=>key.toLowerCase()))]
    const named = [...query.matchAll(/\b(?:[A-Z][A-Za-z0-9_]{2,}|[a-z]\w*(?:[A-Z_]\w+)+)\b/g)].map(m=>m[0].toLowerCase())
    const literalSymbol = /\b(?:[a-zA-Z]+[a-z][A-Z]\w*|\w+_\w+)\b/.test(query)
    const ranked: { item: Excerpt; score: number }[] = []
    for (const part of chunks) {
      const { excerpt:item, words, pathWords, definitions, kind } = part
      const norm = 1.2 * (.25 + .75 * part.length / average)
      const weight = (key:string) => {
        const tf = words.get(key) ?? 0
        if (!tf && !pathWords.has(key)) return 0
        return idf(key) * (tf * 2.2 / (tf + norm) + (pathWords.has(key) ? .45 : 0) + (definitions.has(key) ? .85 : 0))
      }
      let score = 0
      for (const key of explicit) score += 2 * weight(key)
      for (const key of related) score += (definitions.has(key) ? 2 : .2) * weight(key)
      for (const group of expanded) score += Math.max(...group.map(weight))
      for (const [key, boost] of suggested) score += boost * weight(key)
      for (const key of chinese) score += .7 * weight(key)
      if (kind === 'docs') score *= wantsDoc ? 2 : .14
      if (kind === 'test') score *= wantsTest ? 2 : .18
      if (score) ranked.push({ item, score })
    }
    // Calibrate against evidence in implementation code, not matches in README links or test fixtures.
    if (!scoped && !wantsDoc && !wantsTest) {
      const has = (key:string)=>vocabulary.has(key)
      const direct = explicit.filter(has).length
      const anchorHit = anchors.some(has)
      const support = chinese.filter(has).length
      const aliases = expanded.filter(group=>group.some(has)).length
      const hints = [...suggested.keys()].filter(has)
      const core = rewrite?.terms.slice(0, 5).some(word=>has(word.toLowerCase()))
      // Reject generic term matches when the question's subject is missing.
      if (anchors.length && !anchorHit && support < 4 && (!core || hints.length < 4)) return []
      if (named.length && !named.some(has) && !anchorHit && support < 4) return []
      if (!literalSymbol && chinese.length > 5 && support < 2 && aliases === 0 && direct <= 1 && named.length &&
          (!core || hints.length < 2)) return []
      if (!direct && !anchorHit && hints.length < 3) {
        if (support === 0 && aliases === 0) return []
        if (chinese.length > 5 && support / chinese.length < .3 && aliases < 3) return []
        if (support < 2 && aliases < 2 && chinese.length > 2) return []
      }
    }
    ranked.sort((a, b) => b.score - a.score)
    const best = ranked[0]?.score ?? 0
    const hits = ranked.filter(hit=>hit.score >= best * .16).map(hit => hit.item)
    // A resolved call or route is stronger evidence than another lexical match.
    if (selection && target) {
      const destination = chunks.find(({excerpt:e}) => e.path === target.path &&
        e.start <= target.start && target.start <= e.end)?.excerpt
      if (destination) return collect([destination, ...hits.filter(hit => hit !== destination)], selection)
    }
    // Keep a representative from the open file even for a deictic question like “它负责什么？”
    if (openContext && !selection) {
      const current = hits.find(hit => hit.path === currentPath) ??
        representatives.find(hit => hit.path === currentPath)
      if (current) return collect([current, ...hits.filter(hit => hit !== current)])
    }
    return collect(hits, selection)
  }
  // Resolve model-selected tools against already scanned spans and static edges only.
  function lookup(action:'search'|'definition'|'callers', query:string, edges:import('./flowTrace').FlowEdge[]) {
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(query)) return []
    if (action === 'search') return search(query)
    const key = query.toLowerCase()
    if (action === 'definition') return collect(chunks.filter(c=>c.definitions.has(key))
      .sort((a,b)=>Number(b.kind==='code')-Number(a.kind==='code')).map(c=>c.excerpt))
    if (action !== 'callers') return []
    const matches = new Set<Excerpt>()
    const sites = new Map<string,Set<number>>()
    for (const edge of edges) {
      if (edge.kind === 'import' || edge.kind === 'link') continue
      const line = byPath.get(edge.to.path)?.[edge.to.start-1] ?? ''
      const callee = edge.kind === 'http' ? '' : edge.label.match(/([\w$]+)(?:\(\))?$/)?.[1]
      const declared = line.match(/\b(?:function|def|const|let|var)\s+([\w$]+)/)?.[1] ??
        line.match(/\b([\w$]+)\s*\([^()]*\)\s*(?:throws [\w., ]+)?\s*\{/)?.[1]
      if (callee?.toLowerCase() !== key && declared?.toLowerCase() !== key) continue
      if (!sites.has(edge.from.path)) sites.set(edge.from.path,new Set())
      sites.get(edge.from.path)!.add(edge.from.start)
    }
    for (const {excerpt} of chunks) {
      const lines = sites.get(excerpt.path)
      if (!lines) continue
      for (let i=excerpt.start;i<=excerpt.end;i++) if (lines.has(i)) matches.add(excerpt)
    }
    return collect([...matches])
  }
  return { overview, search, lookup }
}
