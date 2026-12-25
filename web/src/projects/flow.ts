import { parser as javascript } from '@lezer/javascript'
import { parser as python } from '@lezer/python'
import { parser as java } from '@lezer/java'
import { parser as html } from '@lezer/html'
import type { SyntaxNode as Node, Tree } from '@lezer/common'
import type { importLinks } from './imports'
import type { Anchor, ProjectFile } from './retrieval'
import type { FlowEdge, FlowIndex, FlowStart } from './flowTrace'

export type { FlowEdge, FlowIndex, FlowStart } from './flowTrace'

type Links = ReturnType<typeof importLinks>
type Site = { from: Anchor; owner?: Anchor; name: string; event?: string; request?: string }
type Unit = {
  definitions: Map<string, Anchor | null>
  imports: Map<string, { path: string; name: string } | null>
  importLines: Set<number>
  fields: Map<string, string | null>
  packageName: string
  sites: Site[]
  routes: Map<string, Anchor | null>
}
const typescript = javascript.configure({dialect:'ts'})
const jsx = javascript.configure({dialect:'ts jsx'})
const sourcePattern = /\.(?:[cm]?[jt]sx?|vue|svelte|java|py)$/i
const javaMapping = /^@(Get|Post|Put|Delete|Patch)Mapping(?:\(\s*(?:(?:path|value)\s*=\s*)?"([^"]*)"(?:\s*,[^)]*)?\))?$/
const maxFiles = 500
const maxChars = 3 * 1024 * 1024
const maxEdges = 12000
const maxSites = 50000

// Duplicate declarations, overloads and duplicate endpoints are deliberately
// unresolved. Never pick a class just because its name occurs somewhere.
function unique<T>(map: Map<string, T | null>, key: string, value: T) {
  map.set(key, map.has(key) ? null : value)
}

function lineLookup(text: string) {
  const starts = [0]
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
  return (offset: number) => {
    let low = 0, high = starts.length
    while (low < high) {
      const mid = (low + high) >>> 1
      if (starts[mid] <= offset) low = mid + 1
      else high = mid
    }
    return low
  }
}

function routeKey(method: string, path: string) {
  if (!path.startsWith('/') || path.startsWith('//') || path.length > 400) return ''
  const route = path.split(/[?#]/, 1)[0].replace(/\/$/, '') || '/'
  const normalized = route.replace(/\/(?:\{[\w:]+\}|<[\w:]+>|:\w+)(?=\/|$)/g, '/{}')
  if (/[{}$\s\\]/.test(normalized.replaceAll('/{}', ''))) return ''
  return method.toUpperCase() + ' ' + normalized
}

function httpRequest(name: string, args: Node | null, read: (n?:Node | null) => string) {
  if (!args || !/^(?:fetch|(?:axios|http|api|client)\.(?:get|post|put|patch|delete))$/i.test(name)) return ''
  const url = args.firstChild?.nextSibling
  if (!url || url.to - url.from > 600) return ''
  let path = ''
  const value = read(url)
  if (url.name === 'String') path = value.slice(1, -1)
  if (url.name === 'TemplateString') path = value.slice(1, -1).replace(/\$\{[^{}]*\}/g, '{}')
  if (url.name === 'BinaryExpression') {
    // A dynamic segment must occupy the entire path segment. Never treat a
    // variable, absolute URL or arbitrary expression as a local endpoint.
    for (const term of value.split(/\s*\+\s*/)) {
      if (/^(['"])[^'"]*\1$/.test(term)) path += term.slice(1, -1)
      else if (/^[\w$.]+$/.test(term)) path += '{}'
      else return ''
    }
  }
  let method = name.split('.')[1]
  if (name === 'fetch') {
    const options = url.nextSibling?.name === ',' ? url.nextSibling.nextSibling : null
    if (options && options.name !== ')' && options.name !== 'ObjectExpression') return ''
    method = 'GET'
    for (const property of options?.getChildren('Property') ?? []) {
      if (property.firstChild?.name === 'Spread' || property.firstChild?.name === '[') return ''
      if (!/^['"]?method['"]?$/.test(read(property.firstChild))) continue
      const match = read(property.lastChild).match(/^['"](get|post|put|patch|delete)['"]$/i)
      if (!match) return ''
      method = match[1]
    }
  }
  return routeKey(method, path)
}

function analyze({path, text}: ProjectFile, imports: Map<number,string>): Unit {
  const isJava = path.endsWith('.java')
  const isPy = path.endsWith('.py')
  const line = lineLookup(text)
  const unit: Unit = {
    definitions: new Map(), imports: new Map(), importLines:new Set(), fields: new Map(), sites: [],
    packageName:'', routes: new Map(),
  }
  const { definitions, sites, routes } = unit
  const point = (offset: number) => ({path, start:line(offset), end:line(offset)})
  function parse(source: string, tree: Tree, offset = 0) {
    const read = (node?:Node | null) => node ? source.slice(node.from, node.to) : ''
    const owners: {anchor: Anchor; node: Node}[] = []
    let prefix = ''
    tree.iterate({
      enter(ref) {
        const kind = ref.name
        if (!/^(?:PackageDeclaration|ClassDeclaration|ImportStatement|ImportDeclaration|FieldDeclaration|FunctionDeclaration|FunctionDefinition|MethodDeclaration|VariableDeclaration|Property|CallExpression|MethodInvocation|JSXAttribute|Attribute|ScriptText)$/.test(kind)) return
        const node = ref.node
        const from = point(offset + node.from)
        if (kind === 'ScriptText') {
          const script = read(node)
          parse(script, typescript.parse(script), node.from)
          return
        }
        if (kind === 'Attribute' || kind === 'JSXAttribute') {
          const event = read(node).match(/^(?:@|v-on:|on)(click|submit|change|input|press|keydown|keyup|blur|focus|load)(?:\.[\w-]+)*\s*=\s*["'{]\s*(?:this\.)?([\w$]+)(?=\s*(?:\(|["'}]))/i)
          if (event) sites.push({from, name:event[2], event:event[1].toLowerCase()})
          return
        }
        if (kind === 'PackageDeclaration') {
          unit.packageName = read(node).match(/package\s+([\w.]+)/)?.[1] ?? ''
          return
        }
        if (kind === 'ClassDeclaration' && isJava) {
          const annotations = node.getChild('Modifiers')?.getChildren('Annotation') ?? []
          const mapping = annotations.map(read).find(a=>a.startsWith('@RequestMapping'))
          prefix = mapping?.match(/^@RequestMapping\(\s*(?:(?:path|value)\s*=\s*)?"([^"]*)"\s*\)$/)?.[1] ?? (mapping ? '?' : '')
          return
        }
        if (kind === 'FieldDeclaration' && isJava) {
          const type = read(node.getChild('TypeName'))
          const field = read(node.getChild('VariableDeclarator')?.getChild('Definition'))
          if (type && field) unique(unit.fields, field, type)
          return
        }
        if (kind === 'ImportStatement' || kind === 'ImportDeclaration') {
          const target = imports.get(from.start)
          if (!target) return
          unit.importLines.add(from.start)
          const raw = read(node)
          if (isJava) {
            const type = target.split('/').at(-1)!.slice(0, -5)
            unique(unit.imports, type, {path:target, name:type})
          } else {
            const names = isPy ? raw.split(/\bimport\b/)[1] : raw.match(/\{([^}]*)\}/)?.[1]
            for (const entry of (names ?? '').split(',')) {
              const parts = entry.trim().match(/^([\w$]+)(?:\s+as\s+([\w$]+))?$/)
              if (parts) unique(unit.imports, parts[2] || parts[1], {path:target, name:parts[1]})
            }
            if (!isPy) {
              const identifier = read(node.getChild('VariableDefinition'))
              if (identifier) unique(unit.imports, identifier, {path:target, name:'default'})
            }
          }
          return
        }
        if (kind === 'CallExpression' || kind === 'MethodInvocation') {
          const args = node.getChild(isJava ? 'ArgumentList' : 'ArgList')
          if (!args || args.from - node.from > 200) return
          const name = source.slice(node.from, args.from).trim().replace(/<[^<>]+>$/, '').replace(/^(?:this|self)\./, '')
          if (!/^[\w$]+(?:\.[\w$]+)?$/.test(name)) return
          if (!isPy && !isJava && /^(?:app|router)\.(?:get|post|put|patch|delete)$/.test(name)) {
            const url = args.getChild('String')
            const callback = args.getChild('ArrowFunction') ?? args.getChild('FunctionExpression')
            if (url && callback) {
              const anchor = { ...from, end:line(offset + callback.to - 1) }
              unique(routes, routeKey(name.split('.')[1], read(url).slice(1,-1)), anchor)
              owners.push({ anchor, node })
            }
            return
          }
          const request = isJava || isPy ? '' : httpRequest(name, args, read)
          // Keep the method with its URL when fetch options span multiple lines.
          if (request && node.to - node.from <= 2000) from.end = line(offset + node.to - 1)
          sites.push({from, name, owner:owners.at(-1)?.anchor, request})
          return
        }
        let identifier: Node | null
        if (kind === 'VariableDeclaration') {
          if (!(node.getChild('ArrowFunction') || node.getChild('FunctionExpression'))) return
          identifier = node.getChild('VariableDefinition')
        } else if (kind === 'Property') {
          if (!node.getChild('ParamList')) return
          identifier = node.getChild('PropertyDefinition')
        } else if (kind === 'MethodDeclaration') {
          identifier = node.getChild(isJava ? 'Definition' : 'PropertyDefinition')
        } else if (kind === 'FunctionDefinition' || kind === 'FunctionDeclaration') {
          identifier = node.getChild(isPy ? 'VariableName' : 'VariableDefinition')
        } else return
        if (!identifier) return
        const name = read(identifier)
        const anchor = {path, start:line(offset + identifier.from), end:line(offset + node.to - 1)}
        unique(definitions, name, anchor)
        owners.push({anchor,node})
        if (node.parent?.name === 'ExportDeclaration' && node.parent.getChild('default'))
          unique(definitions, 'default', anchor)
        if (isPy && node.parent?.name === 'DecoratedStatement') {
          for (const decorator of node.parent.getChildren('Decorator')) {
            const raw = read(decorator).trim()
            const route = raw.match(/^@\w+\.(get|post|delete|put|patch)\(\s*["']([^'"]+)["']\s*(?=,|\))/)
            if (route) unique(routes, routeKey(route[1],route[2]), anchor)
            const flask = raw.match(/^@\w+\.route\(\s*["']([^'"]+)["']\s*(?:,\s*methods\s*=\s*\[([^\]]+)\])?\s*\)$/)
            if (flask) {
              const methods = flask[2] ? Array.from(flask[2].matchAll(/['"](GET|POST|PUT|PATCH|DELETE)['"]/gi), m=>m[1]) : ['GET']
              for (const method of methods) unique(routes, routeKey(method,flask[1]),anchor)
            }
          }
        }
        if (isJava && prefix !== '?') {
          for (const annotation of node.getChild('Modifiers')?.getChildren('Annotation') ?? []) {
            const match = read(annotation).match(javaMapping)
            if (match) {
              const segment = (match[2] || '').replace(/^\//, '')
              const path = [prefix.replace(/^\/|\/$/g,''), segment].filter(Boolean).join('/')
              unique(routes,routeKey(match[1], '/' + path),anchor)
            }
          }
        }
      },
      leave(ref) {
        const top = owners.at(-1)
        if (top && top.node.from === ref.from && top.node.to === ref.to && top.node.name === ref.name) owners.pop()
      },
    })
  }
  const parser = isJava ? java : isPy ? python : /\.(?:vue|svelte)$/i.test(path) ? html :
    /\.[jt]sx$/i.test(path) ? jsx : typescript
  parse(text, parser.parse(text))
  return unit
}

// Parsing is bounded independently of the scanner: a huge generated tree
// should not block basic reading. File-level imports remain available.
export function buildFlows(files: ProjectFile[], links: Links): FlowIndex {
  const units = new Map<string, Unit>()
  const routes = new Map<string, Anchor | null>()
  const classes = new Map<string, string | null>()
  const imports = new Map<string, Map<number, string>>()
  const edges: FlowEdge[] = []
  let truncated = false
  for (const [destination, refs] of links) {
    for (const origin of refs) {
      if (origin.direction !== 'usedBy') continue
      if (!imports.has(origin.path)) imports.set(origin.path,new Map())
      imports.get(origin.path)!.set(origin.start,destination)
    }
  }
  let budget = maxChars
  let pending = maxSites
  const ordered = files.filter(f=>sourcePattern.test(f.path))
    .sort((a,b)=>Number(isTest(a.path))-Number(isTest(b.path)))
  for (const file of ordered) {
    if (file.text.length > budget || units.size >= maxFiles || pending <= 0) {
      truncated = true
      continue
    }
    budget -= file.text.length
    try {
      const unit = analyze(file, imports.get(file.path) ?? new Map())
      if (unit.sites.length > pending) {
        truncated = true
        unit.sites.length = pending
      }
      pending -= unit.sites.length
      units.set(file.path, unit)
      for (const [key, anchor] of unit.routes) {
        if (key) unique(routes, key, anchor)
      }
      if (file.path.endsWith('.java')) {
        const name = file.path.split('/').at(-1)!.slice(0,-5)
        unique(classes, unit.packageName + '.' + name, file.path)
      }
    } catch {
      truncated = true
    }
  }

  function resolve(unit: Unit, name: string) {
    const [receiver, method] = name.split('.')
    if (!method) {
      const target = unit.imports.get(receiver)
      if (unit.definitions.has(receiver)) return !target && unit.definitions.get(receiver)
      return target && units.get(target.path)?.definitions.get(target.name)
    }
    const type = unit.fields.get(receiver) || receiver
    const path = unit.imports.get(type)?.path ?? classes.get(unit.packageName + '.' + type)
    if (path?.endsWith('.java')) return units.get(path)?.definitions.get(method)
  }
  const starts: FlowStart[] = []
  function add(edge: FlowEdge) {
    if (edges.length >= maxEdges) {
      truncated = true
      return
    }
    edges.push(edge)
    starts.push({anchor:edge.from, label:edge.label, kind:edge.kind})
  }
  const eventNames: Record<string,string> = {
    click:'点击', change:'变更', input:'输入', submit:'提交', press:'按下',
    keydown:'按键', keyup:'松开按键', blur:'失焦', focus:'聚焦', load:'加载',
  }
  for (const [path,unit] of units) {
    for (const [label,anchor] of unit.routes) {
      if (label && anchor) starts.push({anchor,label,kind:'http'})
    }
    for (const site of unit.sites) {
      const {from,owner,name,event,request} = site
      const endpoint = request && !(name === 'fetch' && (unit.definitions.has(name) || unit.imports.has(name))) && routes.get(request)
      const to = endpoint || resolve(unit,name)
      if (!to) continue
      const relation = { from, owner, to }
      if (event) {
        add({...relation, kind:'event', label:eventNames[event] + ' · ' + name,
          detail:'界面将 ' + event + ' 事件绑定到 ' + name + '，从这里查看处理逻辑。'})
      } else if (endpoint) {
        add({...relation, kind:'http', label:request!,
          detail:'在已解析的文件中，按请求方法和路径匹配到一个接口。' + (request!.includes('{}') ? '{} 表示动态路径参数。' : '') + '实际路由还受部署配置影响。'})
      } else {
        add({...relation, kind:'call', label:name + '()',
          detail:(path === to.path ? '在当前文件' : '根据导入或声明类型') + '定位到 ' + name + ' 的定义。'})
      }
    }
  }
  for (const [path,refs] of imports) {
    const destinations = new Map(links.get(path)?.filter(l=>l.direction==='imports').map(l=>[l.path,l]))
    for (const [line,target] of refs) {
      if (units.has(path) && !units.get(path)!.importLines.has(line)) continue
      const dest = destinations.get(target)
      if (!dest) continue
      add({ from:{path,start:line,end:line}, to:{path:target,start:dest.start,end:dest.end},
        kind:'import', label:'导入 ' + (dest.symbol ?? target.split('/').at(-1)),
        detail:'这里只能确认文件之间的导入关系，无法确定实际调用顺序。' })
    }
  }
  function rank(start: FlowStart) {
    return (start.kind === 'event' ? 0 : start.kind === 'http' ? 1 : start.kind === 'call' ? 2 : 3)
      + (isTest(start.anchor.path) ? 5 : 0)
  }
  starts.sort((a,b)=>rank(a)-rank(b) || a.anchor.path.localeCompare(b.anchor.path) || a.anchor.start-b.anchor.start)
  return {edges, starts, truncated}
}

function isTest(path: string) {
  return /(?:^|\/)(?:tests?|__tests__)\/|(?:^|\/)test_|(?:Test|\.test|\.spec)\./.test(path)
}
