// The default command never opens the held-out questions or calls a model.
import './prepare.mjs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { scanFolder } from '../../src/projects/scan.ts'
import { createIndex } from '../../src/projects/retrieval.ts'

const args = new Set(process.argv.slice(2))
for (const arg of args) if (!['--final', '--replay', '--live'].includes(arg)) throw Error('Unknown flag: ' + arg)
const final = args.has('--final')
const live = args.has('--live')
const split = final ? 'sealed' : 'dev'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const output = join(root, 'artifacts', 'retrieval-results')
mkdirSync(output, { recursive: true })
const load = name => JSON.parse(readFileSync(new URL(name + '.json', import.meta.url), 'utf8'))
const corpora = load('corpora')
const rev = corpora.xunzhi.commit
const repoDir = name => join(root, 'artifacts', 'retrieval-corpora', name)
const baselinePath = join(repoDir('xunzhi'), 'web/src/projects/retrieval.ts')
// prepare.mjs verifies the exact public Xunzhi commit, including the old ranker.
// Only import this project's known baseline. External corpora are strictly data.
if (rev !== '9582e4237a2666a4d1d4d9eb62e2a0a6a25432a1') throw Error('Unrecognized baseline')
const {createIndex: oldIndex} = await import(pathToFileURL(baselinePath))
const lock = join(output, 'sealed.lock')
if (final && existsSync(lock)) throw Error('Final split already evaluated. See artifacts/retrieval-results/sealed.json')
if (final) {
  const hash = createHash('sha256').update(readFileSync(new URL('sealed.json', import.meta.url))).digest('hex')
  if (hash !== '6ca913bf377ca73149f00989d74c85b9ceb7052e557618b48e3bf94a82d50de8') throw Error('Held-out split changed')
}
if (live && args.has('--replay')) throw Error('Use --live or --replay, not both')
if (final || live) {
  // Serialize paid requests before any provider call. Never remove the final results lock.
  const busy = join(output, split + '.running')
  writeFileSync(busy, String(process.pid), {flag:'wx'})
  process.on('exit', ()=>unlinkSync(busy))
  if (final && existsSync(lock)) throw Error('Already evaluated')
}
const positive = load(split)
const negative = final ? [] : load('negatives')
const cases = [...positive, ...negative]
if (positive.length !== (final ? 20 : 40) || negative.length !== (final ? 0 : 10)
    || new Set(cases.map(c => c.id)).size !== cases.length || new Set(cases.map(c => c.query)).size !== cases.length)
  throw Error('Unexpected case counts or duplicates')

const indexes = {}
for (const name of Object.keys(corpora)) {
  const dir = repoDir(name)
  const input = readdirSync(dir, {recursive:true, withFileTypes:true}).filter(item => item.isFile()).map(item => {
    const path = join(item.parentPath, item.name)
    const f = new File([readFileSync(path)], item.name)
    return Object.assign(f, {webkitRelativePath: name + '/' + relative(dir,path).replaceAll('\\','/')})
  })
  const {files} = await scanFolder(input)
  indexes[name] = {baseline: oldIndex(files), local: createIndex(files), files}
}
for (const item of cases) {
  const {repo, query, targets} = item
  if (!indexes[repo] || !query?.trim() || !!targets.length !== positive.includes(item)) throw Error('Invalid question ' + item.id)
  for (const {path,line} of targets) {
    const file = indexes[repo].files.find(f => f.path === path)
    if (!Number.isInteger(line) || !file?.text.split('\n')[line-1]?.trim()) throw Error('Inaccessible target ' + item.id)
  }
}
const cache = join(output, split + '-rewrites.json')
if (live) {
  const python = process.env.PYTHON || (existsSync(join(root,'.venv/bin/python')) ? join(root,'.venv/bin/python') : 'python3')
  execFileSync(python, ['-m','scripts.eval_project_rewrite',split], {
    cwd:root, input: JSON.stringify(cases.map(({id,query})=>({id,query}))), stdio:['pipe','inherit','inherit'],
  })
}
const rewrites = live || args.has('--replay') ? JSON.parse(readFileSync(cache, 'utf8')) : null
if (rewrites) {
  for (const {id,query} of cases) {
    if (rewrites[id]?.digest !== createHash('sha256').update(query).digest('hex')) throw Error('Stale rewrite: ' + id)
  }
  const values = Object.values(rewrites)
  const metrics = values.map(v=>v.metrics).filter(Boolean)
  const sum = field=>metrics.reduce((a,b)=>a+(b[field]??0),0)
  console.log({attempts:metrics.length, fallback:values.filter(v=>v.error).length,
    tokens:sum('input_tokens')+sum('output_tokens'), avgMs:Math.round(sum('duration_ms')/metrics.length),
    estimatedCost:metrics.every(v=>v.estimated_cost!=null)?sum('estimated_cost'):null})
}
if (final) writeFileSync(lock, new Date().toISOString(), {flag:'wx'})
const report = {}
for (const mode of ['baseline', 'local', ...(rewrites ? ['rewrite'] : [])]) {
  const rows = cases.map(({id,repo,query,targets,multi})=>{
    const index = indexes[repo][mode === 'baseline' ? 'baseline' : 'local']
    const expansion = mode === 'rewrite' ? rewrites[id] : undefined
    const t = performance.now()
    const hits = index.search(query, undefined, undefined, undefined, expansion?.error ? undefined : expansion)
    const ms = +(performance.now() - t).toFixed(2)
    const ranks = targets.map(target=> hits.findIndex(hit => hit.path === target.path &&
      hit.start <= target.line && hit.end >= target.line) + 1)
    return {id,repo,multi:!!multi,negative:!targets.length,rank:ranks.some(Boolean) ? Math.min(...ranks.filter(Boolean)) : null,
      all:!!ranks.length && ranks.every(Boolean),count:hits.length,ms,
      hits:hits.map(s=>[s.path,s.start,s.end]), rewrite:expansion?.metrics}
  })
  const summary = {}
  for (const group of ['overall',...Object.keys(corpora),'multi']) {
    const subset = rows.filter(r=> !r.negative && (group === 'overall' || (group === 'multi' ? r.multi : group === r.repo)))
    if (!subset.length) continue
    summary[group] = {n:subset.length, ...Object.fromEntries([1,3,5,12].map(k=>['hit@'+k,subset.filter(r=>r.rank && r.rank<=k).length])),
      all12:subset.filter(r=>r.all).length, empty:subset.filter(r=>!r.count).length}
  }
  const refused = rows.filter(r=>r.negative && !r.count).length
  console.log(mode, split, negative.length ? 'no-hit ' + refused + '/' + negative.length : '')
  console.table(summary)
  report[mode] = {summary, refused, rows}
}
const result = join(output,split+'.json')
writeFileSync(result, JSON.stringify({rev, split, corpora, report}, null, 2))
console.log(result)
