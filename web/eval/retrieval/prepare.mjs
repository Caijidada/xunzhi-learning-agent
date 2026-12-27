import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const corpora = JSON.parse(readFileSync(new URL('corpora.json', import.meta.url), 'utf8'))
const git = (...args) => execFileSync('git', args, { cwd: root, maxBuffer: 32 * 1024 ** 2 })
const has = (args, commit) =>
  spawnSync('git', [...args, 'cat-file', '-e', commit + '^{commit}'], { cwd: root, stdio: 'ignore' }).status === 0

// Read pinned objects, never local uncommitted changes. No checkout, submodules,
// hooks from downloaded projects, dependency installation or code execution.
function repository(name, { url, commit }) {
  if (name === 'xunzhi' && has([], commit)) return []
  const path = join(root, 'artifacts', 'retrieval-sources', name + '.git')
  const args = ['--git-dir', path]
  if (!existsSync(path)) git('init', '--bare', '--quiet', path)
  if (!has(args, commit)) git(...args, 'fetch', '--no-tags', '--depth=1', url, commit)
  return args
}

for (const [name, spec] of Object.entries(corpora)) {
  const args = repository(name, spec)
  const dir = join(root, 'artifacts', 'retrieval-corpora', name)
  const entries = git(...args, 'ls-tree', '-rz', spec.commit).toString().split('\0')
  const blobs = new Map()
  for (const entry of entries) {
    const match = /^100(?:644|755) blob ([a-f0-9]+)\t(.+)$/.exec(entry)
    if (!match) continue
    const [, id, path] = match
    if (!/\.(?:py|[cm]?[jt]sx?|vue|md|mdx|rst|html?|css|scss|less|java|sql|sh|gitignore)$|(?:^|\/)(?:pom\.xml|package\.json|requirements\.txt|tsconfig(?:\.\w+)?\.json|Makefile|Dockerfile)$/i.test(path)) continue
    if (path.split('/').some(p => !p || p === '.' || p === '..' || p.includes('\\'))) throw Error('Invalid Git path')
    blobs.set(path, id)
  }
  // Fail closed if an old snapshot contains extra files. Never delete user data.
  mkdirSync(dir, { recursive: true })
  for (const item of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const path = relative(dir, join(item.parentPath, item.name)).split(sep).join('/')
    if (item.isSymbolicLink() || (!item.isDirectory() && !blobs.has(path))) throw Error('Unexpected corpus entry: ' + path)
  }
  const batch = execFileSync('git', [...args, 'cat-file', '--batch'], {
    cwd: root, input: [...blobs.values()].join('\n') + '\n', maxBuffer: 32 * 1024 ** 2,
  })
  let pos = 0
  for (const [path, id] of blobs) {
    const newline = batch.indexOf(10, pos)
    const [hash, kind, length] = batch.toString('utf8', pos, newline).split(' ')
    if (hash !== id || kind !== 'blob') throw Error('Missing object: ' + path)
    const bytes = batch.subarray(newline + 1, newline + 1 + Number(length))
    pos = newline + 2 + bytes.length
    const dest = join(dir, path)
    if (existsSync(dest)) {
      if (!readFileSync(dest).equals(bytes)) throw Error('Modified corpus file: ' + dest)
    } else {
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, bytes, { flag: 'wx' })
    }
  }
  console.log(name, spec.commit.slice(0, 8), blobs.size, 'files')
}
