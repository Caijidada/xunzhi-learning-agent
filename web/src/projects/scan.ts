import ignore from 'ignore'

const MAX_FILES = 1500
const MAX_BYTES = 16 * 1024 * 1024
const FILE_LIMIT = 256 * 1024
const excludedDirs = new Set([
  'node_modules', 'vendor', 'venv', '__pycache__', 'site-packages', 'bower_components',
  'dist', 'build', 'target', 'out', 'coverage', 'obj', 'bin', 'generated', 'pods',
])
const sensitiveName = /(?:^|[._-])(?:credentials?|secrets?|passwords?|passwd|tokens?|api[_-]?keys?|private[_-]?keys?|id_rsa|id_ed25519|service[_-]?accounts?|keystore)(?:[._-]|$)/i
const sourceName = /\.(?:pyi?|java|kts?|scala|groovy|gradle|vue|svelte|[cm]?[jt]sx?|html?|css|s[ac]ss|less|go|rs|php|rb|swift|c|cc|cpp|cs|h|hpp|m|mm|lua|dart|exs?|erl|fs|r|jl|sh|bash|sql|proto|graphql|gql|clj|hs)$/i
const manifestName = /^(?:package\.json|tsconfig(?:\..+)?\.json|pyproject\.toml|requirements(?:-[\w-]+)?\.txt|pom\.xml|cargo\.toml|go\.mod|dockerfile|makefile|gemfile|composer\.json|pubspec\.yaml|build\.gradle(?:\.kts)?)$/i
const entryName = /^(?:readme(?:\.\w+)?|(?:main|index|app|server|manage|__main__)\.\w+|\w*Application\.java)$/i

// A conservative first pass, not a guarantee that arbitrary source code is public.
const keyPattern = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\b(?:sk-(?:proj-|ant-)?|gh[pousr]_|github_pat_|xox[baprs]-|AIza)[\w-]{16,}|:\/\/[^\s/:@]+:[^\s/@]+@/i
const credentialPattern = /\b(?:[\w-]*[_-])?(?:api[_-]?key|access[_-]?key|access[_-]?token|auth[_-]?token|password|passwd|secret(?:[_-]?key)?|token|client[_-]?secret)["']?\s*[:=]\s*(?:["'`][^"'\x60\n]{4,}["'`]|[a-z\d_+/=-]{12,}(?=\s|$|[,;}#]))|\b(?:Bearer|Basic)\s+[\w.~+/-]{16,}/i

type Candidate = {file: File, path: string, priority: number}
type ScanResult = {
  name: string
  files: {path: string, text: string}[]
  skipped: Record<string, number>
}

function blockedFolder(part: string) {
  return part.startsWith('.') || excludedDirs.has(part.toLowerCase()) || sensitiveName.test(part)
}

function priority(path: string, name: string) {
  if (entryName.test(name)) return 0
  if (manifestName.test(name)) return 1
  if (/(?:^|\/)(?:tests?|__tests__|examples?|fixtures)(?:\/|$)/i.test(path)) return 4
  if (sourceName.test(name)) return 2
  return 3
}

async function decode(file: File) {
  const content = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer())
  return content.replace(/\r\n?/g, '\n')
}

export async function scanFolder(files: File[], onProgress?: (done: number, total: number) => void): Promise<ScanResult> {
  const name = files[0]?.webkitRelativePath?.split('/')[0] ?? ''
  const result: ScanResult = {name, files: [], skipped: {}}
  const candidates: Candidate[] = []
  const ignoreFiles = new Map<string, File>()
  const seen = new Set<string>()
  let done = 0
  function count(reason?: string) {
    if (reason) result.skipped[reason] = (result.skipped[reason] ?? 0) + 1
    done++
    if (done === files.length || done % 50 === 0) onProgress?.(done, files.length)
  }

  for (const file of files) {
    const [root, ...parts] = (file.webkitRelativePath ?? '').split('/')
    const base = parts.at(-1)
    const path = parts.join('/')
    if (!name || root !== name || !base || path.length > 500 || parts.some(p => !p || p.trim() !== p || p.startsWith('~') || p === '.' || p === '..')
        || /[\\:\x00-\x1f\x7f]/.test(file.webkitRelativePath) || seen.has(path)) {
      count('无效或重复路径')
      continue
    }
    seen.add(path)
    if (blockedFolder(root) || parts.slice(0, -1).some(blockedFolder)) {
      count('隐藏目录、依赖或构建产物')
    } else if (base === '.gitignore') {
      ignoreFiles.set(path.slice(0, -base.length), file)
      count('忽略规则')
    } else if (base.startsWith('.') || sensitiveName.test(base)) {
      count('隐藏或敏感文件')
    } else if (/\.(?:min|bundle)\.[^.]+$|(?:^|[.-])lock\b/i.test(base)
        || !(sourceName.test(base) || manifestName.test(base) || /^readme$|\.(?:md|mdx|rst)$/i.test(base))) {
      count('非源码或生成文件')
    } else if (file.size > FILE_LIMIT) {
      count('单文件过大')
    } else {
      candidates.push({file, path, priority: priority(path, base)})
    }
  }

  // Load rules only for directories containing candidates. A nested rule may
  // unignore an individual file, but cannot revive an excluded parent folder.
  const rules = new Map<string, ReturnType<typeof ignore> | null>()
  const excluded = new Set<string>()
  async function ignored(path: string) {
    let blocked = false
    let pos = 0
    while (pos < path.length) {
      const dir = path.slice(0, pos)
      if (excluded.has(dir)) return true
      const file = ignoreFiles.get(dir)
      if (file) {
        if (!rules.has(dir)) {
          try {
            rules.set(dir, file.size > FILE_LIMIT ? null : ignore().add(await decode(file)))
          } catch {
            rules.set(dir, null)
          }
        }
        const rule = rules.get(dir)
        if (!rule) return true
        const relative = path.slice(pos)
        const decision = rule.test(relative)
        if (decision.ignored) {
          blocked = true
          for (let i = relative.indexOf('/'); i >= 0; i = relative.indexOf('/', i + 1)) {
            if (rule.ignores(relative.slice(0, i + 1))) {
              excluded.add(dir + relative.slice(0, i + 1))
              return true
            }
          }
        } else if (decision.unignored) blocked = false
      }
      const next = path.indexOf('/', pos)
      if (next === -1) break
      pos = next + 1
    }
    return blocked
  }

  candidates.sort((a, b) => a.priority - b.priority || a.path.length - b.path.length || a.path.localeCompare(b.path))
  let bytes = 0
  for (const {file, path} of candidates) {
    if (result.files.length >= MAX_FILES || bytes + file.size > MAX_BYTES) {
      count('超出项目容量')
      continue
    }
    try {
      if (await ignored(path)) {
        count('.gitignore 已排除')
        continue
      }
      const text = await decode(file)
      if (!text.trim() || /[\x00-\x08\x0b\x0e-\x1f]/.test(text) || text.split('\n').some(line => line.length > 4000)) {
        count('空文件、二进制或超长行')
      } else if (keyPattern.test(text) || credentialPattern.test(text)) {
        count('疑似包含密钥')
      } else {
        result.files.push({path, text})
        bytes += file.size
        count()
      }
    } catch {
      count('无法读取或非 UTF-8')
    }
  }
  return result
}
