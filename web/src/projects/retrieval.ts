/** Line-addressable, read-only project context. No source leaves the browser here. */
export type ProjectFile = { path: string; text: string }
export type Anchor = { path: string; start: number; end: number }
export type Snippet = Anchor & { id: string; text: string }

const MAX_LENGTH = 4000
const MAX_TOTAL = 24000
const MAX_HITS = 12

// Keep the complete identifier for exact matches, alongside its individual words.
const ignore = new Set(('from import return const async await export let var new this self class def function ' +
  'public private static void string int final true false null none the and how when what where does ' +
  'for with that why can you explain into call called code file').split(' '))

function terms(text: string, split = true) {
  const words = new Set<string>()
  for (const [name] of text.matchAll(/[a-zA-Z_][a-zA-Z_0-9]*/g)) {
    const pieces = split && /_|[a-z0-9][A-Z]/.test(name)
      ? name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[ _]/) : []
    for (const token of [name, ...pieces]) {
      const key = token.toLowerCase()
      if (key.length > 1 && !ignore.has(key)) words.add(key)
    }
  }
  return words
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
  words: Set<string>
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

function sections(file: ProjectFile, lines: string[]) {
  const result: Section[] = []
  const pathWords = terms(file.path)
  // Split only at line boundaries. Never fabricate a partial line from minified code.
  for (let i = 0; i < lines.length;) {
    if (lines[i].length > MAX_LENGTH) { i++; continue }
    const start = i++
    let length = lines[start].length
    let boundary = start
    while (i < lines.length && i - start < 40 && length + 1 + lines[i].length <= 2400) {
      // Prefer to keep small functions together instead of cutting off their bodies.
      if (/^\s*(?:export\s+)?(?:async\s+)?(?:def |class |function |public |private |protected |@\w+\.)/.test(lines[i]))
        boundary = i
      length += 1 + lines[i++].length
    }
    if (i < lines.length && boundary - start >= (i - start) / 2) i = boundary
    const text = lines.slice(start, i).join('\n')
    if (!text.trim()) continue
    result.push({
      excerpt: { path: file.path, start: start + 1, end: i, text },
      words: terms(text), definitions: declarations(text), pathWords,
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

  function search(query: string, focus?: Anchor, currentPath?: string, target?: Anchor) {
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
    const explicit = terms(query, false)
    const related = terms(selection?.text ?? '', false)
    const expanded: string[][] = []
    for (const [pattern, names] of concepts) {
      if (pattern.test(query)) expanded.push(names.split(' '))
    }
    // Bound substring scans even when the question contains pasted paragraphs.
    const chinese = new Set(Array.from(query.matchAll(/(?=([\u3400-\u9fff]{2}))/g), m => m[1]).slice(0, 48))
    const ranked: { item: Excerpt; score: number }[] = []
    for (const { excerpt: item, words, pathWords, definitions } of chunks) {
      let score = 0
      if (selection && item.path === selection.path && item.start <= selection.end && item.end >= selection.start) score += 20
      for (const key of explicit) {
        if (definitions.has(key)) score += 35
        if (words.has(key)) score += 15
        if (pathWords.has(key)) score += 10
      }
      for (const key of related) {
        if (definitions.has(key)) score += 20
        if (words.has(key)) score += 3
      }
      for (const group of expanded) {
        // A file with several aliases for one idea should not outrank a better
        // match for two distinct parts of the question.
        if (group.some(key => definitions.has(key))) score += 11
        else if (group.some(key => words.has(key))) score += 6
        else if (group.some(key => pathWords.has(key))) score += 3
      }
      for (const pair of chinese) if (item.text.includes(pair)) score += 2
      if (score) ranked.push({ item, score })
    }
    if (!ranked.length && !selection && !currentPath) return overview()
    ranked.sort((a, b) => b.score - a.score)
    const hits = ranked.map(hit => hit.item)
    // A resolved call or route is stronger evidence than another lexical match.
    if (selection && target) {
      const destination = chunks.find(({excerpt:e}) => e.path === target.path &&
        e.start <= target.start && target.start <= e.end)?.excerpt
      if (destination) return collect([destination, ...hits.filter(hit => hit !== destination)], selection)
    }
    // Keep a representative from the open file even for a deictic question like “它负责什么？”
    if (currentPath && !selection) {
      const current = hits.find(hit => hit.path === currentPath) ??
        representatives.find(hit => hit.path === currentPath)
      if (current) return collect([current, ...hits.filter(hit => hit !== current)])
    }
    return collect(hits, selection)
  }
  return { overview, search }
}
