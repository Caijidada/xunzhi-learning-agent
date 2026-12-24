import type { ProjectFile } from './retrieval'

export function basename(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

export type Branch = { name: string; path: string; children: Branch[]; count: number }

export function fileTree(files: ProjectFile[], search = '') {
  const root: Branch = { name: '', path: '', children: [], count: 0 }
  const branches = new Map([['', root]])
  for (const { path } of files) {
    if (!path.toLowerCase().includes(search.trim().toLowerCase())) continue
    let parent = root
    for (const name of path.split('/')) {
      const key = parent.path ? parent.path + '/' + name : name
      let node = branches.get(key)
      if (!node) {
        node = { name, path: key, children: [], count: 0 }
        branches.set(key, node)
        parent.children.push(node)
      }
      node.count++
      parent = node
    }
    root.count++
  }
  for (const node of branches.values()) {
    node.children.sort((a, b) => Number(!a.children.length) - Number(!b.children.length)
      || a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
  }
  return root
}

const roles: Record<string, string> = {
  components: '界面组件', views: '页面视图', pages: '页面与路由', web: '网页客户端',
  frontend: '前端界面', client: '客户端逻辑', server: '服务端实现', backend: '后端实现',
  routes: '请求路由', routers: '请求路由', api: '接口定义与请求处理',
  service: '业务逻辑', services: '业务逻辑', controller: '请求入口', controllers: '请求入口',
  mapper: '数据映射', repository: '数据访问', repositories: '数据访问',
  stores: '共享状态', composables: '可复用的页面逻辑', models: '数据模型',
  utils: '通用工具', config: '应用配置', scripts: '开发与运行脚本',
  tests: '测试用例', test: '测试用例', docs: '项目文档', migrations: '数据结构变更',
  public: '静态资源', assets: '界面资源', styles: '样式定义', lib: '共用模块',
}

function directoryRole(name: string) {
  const key = name.toLowerCase()
  return Object.hasOwn(roles,key) ? roles[key] : undefined
}

function fileRole(file: ProjectFile) {
  const name = basename(file.path)
  const sample = file.text.slice(0, 16000)
  if (/^(test_|.*\.(test|spec)\.)|Test\.java$/i.test(name)) return '测试用例'
  if (/^readme(?:\.|$)/i.test(name)) return '项目说明'
  if (/^(package\.json|pyproject\.toml|pom\.xml|build\.gradle|go\.mod|cargo\.toml)$/i.test(name)) return '依赖与构建配置'
  if (/@SpringBootApplication|static\s+void\s+main\s*\(/.test(sample)) return 'Java 启动入口'
  if (/\bFastAPI\s*\(|\bFlask\s*\(|\bexpress\s*\(\s*\)/.test(sample)) return '服务启动与接口注册'
  if (/\bcreateApp\s*\(|\bcreateRoot\s*\(/.test(sample)) return '界面挂载入口'
  if (/@(?:RestController|Controller)\b|@\w+\.(?:get|post|put|delete)\(/.test(sample)) return '请求处理'
  if (/\.vue$|\.[jt]sx$/i.test(name)) return '界面组件'
  if (/^(main|index|app|server)\./i.test(name)) return '候选入口'
  return ''
}

function directoryGuide(path: string, members: ProjectFile[]) {
  const label = directoryRole(basename(path))
  const counts = new Map<string, number>()
  for (const member of members) {
    const role = fileRole(member)
    if (role && role !== label) counts.set(role, (counts.get(role) ?? 0) + 1)
  }
  const detail = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([role]) => role)
  const names = members.slice(0, 3).map(f => basename(f.path)).join('、')
  return [label, ...detail].filter(Boolean).join(' · ') || '包含 ' + names
}

export function projectGuide(files: ProjectFile[]) {
  const byDir = new Map<string, ProjectFile[]>()
  const entries: {file: ProjectFile; role: string; rank: number}[] = []
  for (const file of files) {
    const parts = file.path.split('/')
    // Collapse single-child package prefixes, but keep recognizable layers visible.
    const dirs = parts.slice(0, -1)
    let layer = dirs.length - 1
    while (layer >= 0 && !directoryRole(dirs[layer])) layer--
    const depth = layer > 0 ? layer + 1 : Math.min(dirs.length, 2)
    const keys = new Set([dirs[0] || '.', dirs.slice(0, depth).join('/') || '.'])
    for (const key of keys) {
      if (!byDir.has(key)) byDir.set(key, [])
      byDir.get(key)!.push(file)
    }
    const role = fileRole(file)
    if (role) {
      const rank = ['项目说明','服务启动与接口注册','Java 启动入口','界面挂载入口','候选入口','请求处理','依赖与构建配置','界面组件','测试用例'].indexOf(role)
      entries.push({ file, role, rank: (rank < 0 ? 10 : rank) * 100 + parts.length })
    }
  }
  entries.sort((a,b) => a.rank - b.rank || a.file.path.localeCompare(b.file.path))
  const seen = new Set<string>()
  const starts = entries.filter(({role}) => !seen.has(role) && seen.add(role)).slice(0, 4)
  if (!starts.length && files.length) starts.push({file:files[0],role:'浏览源码',rank:0})
  const dirs = [...byDir].filter(([path]) => path !== '.').map(([path, members]) => ({
    path, count: members.length, description: directoryGuide(path, members),
    sample: members.find(f => fileRole(f))?.path || members[0].path,
  })).sort((a,b) => b.count - a.count || a.path.localeCompare(b.path))
  const readme = starts.find(item=>item.role==='项目说明')?.file
  const intro = readme?.text.split('\n',35).map(line=>line.trim()).find(
    line => /^[\p{L}\p{N}]/u.test(line) && line.length > 6 && !line.includes(']('))
  return { starts, dirs, intro:intro?.replace(/[*_`]/g,'').slice(0,185) }
}
