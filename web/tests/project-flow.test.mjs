import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleFolder } from '../src/projects/example.ts'
import { importLinks } from '../src/projects/imports.ts'
import { buildFlows } from '../src/projects/flow.ts'
import { traceFlow } from '../src/projects/flowTrace.ts'

function analyze(dict) {
  const files = Object.entries(dict).map(([path,text])=>({path,text}))
  return structuredClone(buildFlows(files,importLinks(files)))
}
const at = (path,start,end=start) => ({path,start,end})

test('walk the bundled Vue button through the client and POST handler to inventory, then backwards', async () => {
  const files = await Promise.all(sampleFolder().map(async f=>({
    path:f.webkitRelativePath.split('/').slice(1).join('/'), text:await f.text(),
  })))
  const graph = structuredClone(buildFlows(files,importLinks(files)))
  const view = 'web/Bookshelf.vue', api = 'web/api.ts', server = 'server/main.py', service = 'server/service.py'
  assert.equal(graph.truncated,false)
  assert.deepEqual(graph.starts[0].anchor,at(view,13))
  const trace = traceFlow(graph,graph.starts[0].anchor,'forward')
  assert.deepEqual(trace.map(e=>[e.kind,e.from,e.to]),[
    ['event',at(view,13),at(view,6,9)],
    ['call',at(view,7),at(api,1,6)],
    ['http',at(api,2,4),at(server,7,8)],
    ['call',at(server,8),at(service,3,8)],
  ])
  assert.deepEqual(traceFlow(graph,at(service,7),'backward'),trace.slice().reverse())
  assert.deepEqual(traceFlow(graph,at(view,6),'forward',2),trace.slice(1,3))
  assert.deepEqual(traceFlow(graph,at(api,2),'forward'),trace.slice(2))
  assert.deepEqual(traceFlow(graph,at(service,6),'forward'),[])
})

test('follow TSX event, named alias, dynamic URL, Spring mappings and imported Java method', () => {
  const graph = analyze({
    'web/Lookup.tsx': 'import { find as lookup } from "./api"\nexport const Lookup = () => <button onClick={lookup}>Go</button>',
    'web/api.ts': 'export const find = (id: number) => axios.get(\x60/orders/$' + '{id}?details=true\x60)',
    'app/Orders.java': [
      'package app;', 'import svc.OrderService;', '@RestController', '@RequestMapping("/orders")',
      'public class Orders {', ' private final OrderService svc;', ' @GetMapping(path = "/{id}")',
      ' public Order find(@PathVariable Long id) {', '   return this.svc.get(id);', ' }', '}',
    ].join('\n'),
    'svc/OrderService.java': [
      'package svc;', 'public class OrderService {', ' public Order get(Long id) { return lookup(id); }',
      ' private Order lookup(Long id) { return null; }','}',
    ].join('\n'),
  })
  assert.deepEqual(traceFlow(graph,at('web/Lookup.tsx',2),'forward').map(e=>[e.kind,e.to.path,e.to.start]),[
    ['event','web/api.ts',1], ['http','app/Orders.java',8], ['call','svc/OrderService.java',3],
    ['call','svc/OrderService.java',4],
  ])
})

test('Flask and inline Express routes use matching HTTP methods and path segments', () => {
  const graph = analyze({
    'app.py': '@app.route("/cart/<int:num>", methods=["DELETE"])\ndef remove(num): pass',
    'router.ts': 'function list() {}\napp.get("/cart", async (req,res) => { list() })',
    'api.ts': 'axios.delete("/cart/" + id)\nfetch("/cart")\nfetch("/cart/" + id)',
  })
  assert.deepEqual(graph.edges.filter(e=>e.kind==='http').map(e=>[e.from.start,e.to.path]),[
    [1,'app.py'], [2,'router.ts'],
  ])
  assert.deepEqual(traceFlow(graph,at('api.ts',2),'forward').map(e=>e.kind),['http','call'])
})

test('route ambiguity, external origins, dynamic methods, string literals and comments cannot form HTTP edges', () => {
  const graph = analyze({
    'a.py': '@app.get("/item/{id}")\ndef read(id): pass\n@app.get("/cart")\ndef cart(): pass',
    'b.py': '@app.get("/item/{title}")\ndef read(title): pass',
    'api.ts': [
      "axios.get('/item/' + id)", "fetch('https://elsewhere.test/cart')",
      "fetch('/cart', { method })", "fetch('/cart', { ...options })",
      "fetch('/cart', {[key]: 'POST'})",
      "// fetch('/cart')", "const fake = \"fetch('/cart')\"",
      "fetch('/cart', {method:'POST'})", "fetch(url)",
    ].join('\n'),
    'shadow.ts': "function fetch(path) {return path}\nfetch('/cart')",
    'comment.ts': "/*\nimport { run } from './run'\n*/\nrun()",
    'run.ts': 'export function run() {}',
  })
  assert.equal(graph.edges.some(e=>e.kind==='http' || e.from.path==='comment.ts'),false)
})

test('do not guess methods by global names, overloads or member methods on unrelated values', () => {
  const graph = analyze({
    'data.py':'def save(): pass',
    'worker.py':'def main():\n    save()',
    'notify.ts':'function send() {}\nforeign.send()',
    'Page.java':'package app;\npublic class Page {\n private Service s;\n public void process() {s.save(0);}\n}',
    'Service.java':'package app;\npublic class Service {\nvoid save(int id) {}\nvoid save(String id) {}\n}',
  })
  assert.deepEqual(graph.edges,[])
})

test('stay on the selected branch, terminate cycles, and keep import-only evidence separate', () => {
  const graph = analyze({
    'run.py':'from .service import work as task\ndef run():\n    task()\ndef other():\n    sibling()\ndef sibling(): pass',
    'service.py':'def work():\n    helper()\ndef helper():\n    work()',
  })
  assert.deepEqual(traceFlow(graph,at('run.py',1),'forward').map(e=>e.kind),['import'])
  const chain = traceFlow(graph,at('run.py',2),'forward',100)
  assert.deepEqual(chain.map(e=>e.label),['task()','helper()','work()'])
  assert.equal(new Set(chain).size,chain.length)
  assert.deepEqual(traceFlow(graph,at('run.py',4),'forward').map(e=>e.label),['sibling()'])
  assert.deepEqual(traceFlow(graph,at('missing.ts',1),'forward'),[])
})

test('mark the bounded parser pass as partial and retain remaining import evidence', () => {
  const files = Object.fromEntries(Array.from({length:500},(_,i) => [i+'.ts','export function ping() {}']))
  const graph = analyze({...files,'extra.ts':"import {ping} from './0'\nping()"})
  assert.equal(graph.truncated,true)
  assert.deepEqual(graph.edges.map(e=>e.kind),['import'])
})
