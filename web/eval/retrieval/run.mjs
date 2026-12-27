// The default command never opens the held-out questions or calls a model.
import './prepare.mjs'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { scanFolder } from '../../src/projects/scan.ts'
import { createIndex } from '../../src/projects/retrieval.ts'

const args = new Set(process.argv.slice(2))
for (const arg of args) if (!['--final'].includes(arg)) throw Error('Unknown flag: ' + arg)
const final = args.has('--final')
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
if (final) writeFileSync(lock, new Date().toISOString(), {flag:'wx'})
const report = {}
for (const mode of ['baseline', 'local']) {
  const rows = cases.map(({id,repo,query,targets,multi})=>{
    const index = indexes[repo][mode === 'baseline' ? 'baseline' : 'local']
    const t = performance.now()
    const hits = index.search(query)
    const ms = +(performance.now() - t).toFixed(2)
    const ranks = targets.map(target=> hits.findIndex(hit => hit.path === target.path &&
      hit.start <= target.line && hit.end >= target.line) + 1)
    return {id,repo,multi:!!multi,negative:!targets.length,rank:ranks.some(Boolean) ? Math.min(...ranks.filter(Boolean)) : null,
      all:!!ranks.length && ranks.every(Boolean),count:hits.length,ms,
      hits:hits.map(s=>[s.path,s.start,s.end])}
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
