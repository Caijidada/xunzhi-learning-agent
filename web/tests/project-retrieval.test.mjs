import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createIndex } from '../src/projects/retrieval.ts'

function verify(snippets, files) {
  assert.ok(snippets.length <= 12)
  assert.ok(snippets.reduce((sum, s) => sum + s.text.length, 0) <= 24000)
  snippets.forEach(({ id, path, start, end, text }, index) => {
    const lines = files.find(file => file.path === path).text.split('\n')
    assert.equal(id, 's' + (index + 1))
    assert.ok(start >= 1 && start <= end && end <= lines.length)
    assert.ok(text.length <= 4000)
    assert.equal(text, lines.slice(start - 1, end).join('\n'))
  })
}

test('overview includes documentation, entry points and distinct modules within a bounded context', () => {
  const files = [
    ...Array.from({ length: 25 }, (_, i) => ({ path: 'tests/test' + i + '.py', text: '# test' })),
    { path: 'README.md', text: '项目说明' },
    { path: 'app/main.py', text: 'def main():\n    run()' },
    { path: 'web/src/main.ts', text: 'createApp(App).mount("#app")' },
    { path: 'src/main/java/AppApplication.java', text: 'class AppApplication {}' },
    { path: 'app/services/order.py', text: 'class Orders: pass' },
    { path: 'web/src/views/Welcome.vue', text: '<template>欢迎</template>' },
  ]
  const result = createIndex(files).overview()
  verify(result, files)
  for (const file of files.slice(25)) assert.ok(result.some(hit => hit.path === file.path))
})

test('selected lines are always s1, preserving whitespace, with the referenced definition nearby', () => {
  const files = [
    { path: 'views/Home.vue', text: '<script>\n\tconst result = await fetchOrders()  \n\n</script>' },
    { path: 'service.ts', text: 'export async function fetchOrders() { return [] }' },
    { path: 'other.ts', text: 'const result = await fetchUsers()' },
  ]
  const index = createIndex(files)
  const focus = { path: 'views/Home.vue', start: 2, end: 3 }
  const result = index.search('它的实现在哪里？', focus)
  verify(result, files)
  assert.deepEqual(result[0], { ...focus, text: '\tconst result = await fetchOrders()  \n', id: 's1' })
  assert.ok(result.slice(1, 3).some(hit => hit.path === 'service.ts'))
  assert.throws(() => index.search('解释', { ...focus, end: 6 }), RangeError)
  assert.throws(() => index.search('解释', { ...focus, start: 3 }), RangeError)
  assert.throws(() => index.search('解释', { ...focus, path: 'missing.vue' }), RangeError)
})

test('symbol matching finds definitions and callers across languages and avoids partial matches', () => {
  const files = [
    { path: 'orders.py', text: 'def save_order(order):\n    save(order)' },
    { path: 'service.py', text: 'from orders import save_order\nsave_order(order)' },
    { path: 'similar.py', text: 'def save_order_log(order): pass' },
    { path: 'LoginController.java', text: 'public LoginResult signIn(User user) { return auth.login(user); }' },
    { path: 'Auth.java', text: 'public LoginResult login(User user) { return new LoginResult(user); }' },
  ]
  const index = createIndex(files)
  const result = index.search('Where is save_order called?')
  verify(result, files)
  assert.deepEqual(result.map(s => s.path), ['orders.py', 'service.py'])
  assert.deepEqual(index.search('用户登录在哪里实现？').map(s => s.path).sort(), ['Auth.java', 'LoginController.java'])
  assert.equal(index.search('login 方法在哪里实现？')[0].path, 'Auth.java')
})

test('large projects preserve real line numbers and both budgets including the focus', () => {
  const files = Array.from({ length: 35 }, (_, i) => ({
    path: 'src/module' + i + '.ts',
    text: Array.from({ length: 80 }, (_, j) => '// number ' + j + ' ' + 'x'.repeat(100)).join('\n') +
      '\nexport function factory() {}\n' + 'y'.repeat(4000) + '\nend',
  }))
  const index = createIndex(files)
  const focus = { path: files[1].path, start: 82, end: 82 }
  const result = index.search('factory', focus)
  verify(result, files)
  assert.equal(result[0].text.length, 4000)
  assert.ok(result[1].start > 1 && result[1].text.includes('function factory'))
  assert.throws(() => index.search('factory', { ...focus, end: 83 }), RangeError)
  verify(index.overview(), files)
  assert.deepEqual(createIndex([]).search('项目入口'), [])
})

test('questions about a flow keep the resolved endpoint ahead of competing keyword hits for just this search', () => {
  const files = [
    {path:'api.ts',text:'fetch("/books")'},
    ...Array.from({length:20},(_,i)=>({path:'books'+i+'.ts',text:'function books() {}'})),
    {path:'main.py',text:'# header\n'.repeat(80)+'def list_all(): pass'},
  ]
  const index = createIndex(files)
  const focus = {path:'api.ts',start:1,end:1}
  const target = {path:'main.py',start:81,end:81}
  const hits = index.search('books',focus,focus.path,target)
  verify(hits,files)
  assert.equal(hits[0].path, focus.path)
  assert.equal(hits[1].path, target.path)
  assert.match(hits[1].text,/list_all/)
  assert.ok(!index.search('books',focus).some(hit=>hit.path===target.path))
})

test('an open file provides context for a short follow-up without forcing a false line selection', () => {
  const files = [
    {path:'README.md',text:'Overview'},
    {path:'web/api.ts',text:'export function borrowBook() { return fetch("/borrow") }'},
  ]
  const results = createIndex(files).search('这个文件做什么？', undefined, 'web/api.ts')
  assert.equal(results[0].path,'web/api.ts')
  verify(results,files)
})

test('implementation wins over repeated terms in documentation and tests unless explicitly requested', () => {
  const index = createIndex([
    { path: 'README.md', text: 'reconcileInvoice '.repeat(30) },
    { path: 'src/reconcile.spec.ts', text: 'test("reconcileInvoice", () => reconcileInvoice())' },
    { path: 'billing/invoice.ts', text: 'export function reconcileInvoice() { return ledger.close() }' },
  ])
  assert.equal(index.search('reconcileInvoice')[0].path, 'billing/invoice.ts')
  assert.equal(index.search('reconcileInvoice 的测试用例')[0].path, 'src/reconcile.spec.ts')
  assert.equal(index.search('README 怎么介绍 reconcileInvoice')[0].path, 'README.md')
})

test('ranking favors a rare term and keeps method boundaries and exact line offsets', () => {
  const files = Array.from({length:15}, (_,i)=>({path:'app/log'+i+'.js',text:'event '.repeat(25)}))
  files.push({path:'app/ledger.js', text:'// event\n'.repeat(32)+'api.reconcile = function () {\n  const checksum = event()\n'+'  close()\n'.repeat(15)+'}'})
  const hits = createIndex(files).search('checksum event')
  verify(hits,files)
  assert.equal(hits[0].path,'app/ledger.js')
  assert.equal(hits[0].start,33)
})

test('unrelated text never falls back to an overview or the open file', () => {
  const index = createIndex([
    {path:'README.md', text:'This example calls an external weather API.'},
    {path:'app/main.py',text:'def issue_request():\n    return queue.pop()'},
    {path:'test/test_service.py',text:'def test_topic(): pass'},
  ])
  assert.deepEqual(index.search('今天北京天气怎么样？'), [])
  assert.deepEqual(index.search('请问电子签章的时间戳在哪里？',undefined,'app/main.py'), [])
  assert.deepEqual(index.search('负责转发到 MissingBroker 的请求在哪？'), [])
  assert.ok(index.search('这个项目从哪里启动？').length)
  assert.ok(index.search('这个文件做什么？',undefined,'app/main.py').length)
})

test('model terms bridge vocabulary gaps without overriding exact selections or missing products', () => {
  const index = createIndex([{path:'worker.py', text:'limit = Semaphore(2)\nqueue = Queue()'}])
  const terms = {terms:['semaphore','queue','limit'],anchors:[]}
  const ask = (hint,focus)=>index.search('同一时间能处理多少条消息？',focus,undefined,undefined,hint)
  assert.equal(ask(terms)[0].path,'worker.py')
  assert.deepEqual(ask({terms:[],anchors:[]}),[])
  assert.deepEqual(ask({...terms,anchors:['missingbroker']}),[])
  const focus = {path:'worker.py',start:2,end:2}
  assert.equal(ask({terms:[],anchors:[]},focus)[0].text,'queue = Queue()')
})

test('a broad payment keyword alone cannot establish a particular integration',()=>{
  const index = createIndex([{path:'shop.ts', text:'// 支付\nexport const payment = cash()'}])
  assert.deepEqual(index.search('支付宝验签'),[])
  assert.equal(index.search('支付')[0].path,'shop.ts')
})
