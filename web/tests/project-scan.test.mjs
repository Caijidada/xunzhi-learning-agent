import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scanFolder } from '../src/projects/scan.ts'

function entry(path, content = 'example', root = '学习项目') {
  const file = new File([content], path.split('/').at(-1))
  Object.defineProperty(file, 'webkitRelativePath', {value: root + '/' + path})
  return file
}

test('honors root and nested gitignore relative to each directory, including negation', async () => {
  const files = [
    entry('.gitignore', 'private/\n*.java\n!Start.java\n/docs/\n'),
    entry('src/.gitignore', '!允许.java\nlocal*.ts\n'),
    entry('private/.gitignore', '!hidden.ts'),
    entry('private/hidden.ts'), entry('src/隐藏.java'), entry('src/允许.java', 'class 示例 {\r\n}\r'),
    entry('src/local1.ts'), entry('src/docs/index.md'), entry('docs/index.md'), entry('Start.java'),
  ]
  let progress
  const snapshot = await scanFolder(files, (done, total) => { progress = [done, total] })
  assert.equal(snapshot.name, '学习项目')
  assert.deepEqual(snapshot.files.map(f => f.path).sort(), ['Start.java', 'src/docs/index.md', 'src/允许.java'])
  assert.equal(snapshot.files.find(f => f.path === 'src/允许.java').text, 'class 示例 {\n}\n')
  assert.deepEqual(progress, [files.length, files.length])
  assert.equal(Object.values(snapshot.skipped).reduce((a, b) => a + b, 0), files.length - 3)
})

test('rejects excluded file names before reading, and rejects suspect file contents', async () => {
  const excluded = [
    '.env', '.env.local', '.git/config.py', 'venv/app.py', 'node_modules/index.js', 'dist/main.ts',
    'server/target/Build.java', 'credentials.py', 'config/private-key.ts', 'secrets/app.ts',
    'bundle.min.js', 'package-lock.json', 'a/../escape.ts', '../x.py', 'a\\bad.py', 'x/key.pem',
  ].map(name => entry(name))
  let reads = 0
  for (const f of excluded) f.arrayBuffer = () => { reads++; throw new Error('unexpected read') }
  const result = await scanFolder([
    ...excluded, entry('src/键.vue', 'const apiKey = "fake_credential"'),
    entry('config.py', 'token = "example-token"'), entry('a.js', 'sk-' + 'a'.repeat(22)),
    entry('auth.js', 'const auth = "https://dev:private@localhost"'),
    entry('readme.md', '-----BEGIN RSA PRIVATE KEY-----'),
    entry('module.ts', 'code\x00more'), entry('bad.ts', new Uint8Array([0xff])),
    entry('app.py', 'x'.repeat(4001)), entry('main.py', 'print(1)', '其他项目'),
    entry('src/App.vue', '<template>内容</template>'),
  ])
  assert.equal(reads, 0)
  assert.deepEqual(result.files.map(f => f.path), ['src/App.vue'])
  assert.ok(!JSON.stringify(result.skipped).includes('fake_credential'))
})

test('unreadable ignore rules exclude the affected directory', async () => {
  const { files } = await scanFolder([
    entry('api/.gitignore', new Uint8Array([0xff])), entry('api/index.ts'), entry('ui/main.ts'),
  ])
  assert.deepEqual(files.map(f => f.path), ['ui/main.ts'])
})

test('prioritizes source and entrypoints over documentation under file and byte limits', async () => {
  const { files } = await scanFolder([
    ...Array.from({length: 1502}, (_, i) => entry('docs/' + i + '.md')),
    entry('main.py'), entry('docs/Z.java'), entry('package.json'),
  ])
  assert.equal(files.length, 1500)
  assert.deepEqual(files.slice(0, 3).map(f => f.path), ['main.py', 'package.json', 'docs/Z.java'])
  const content = ('x'.repeat(1023) + '\n').repeat(256)
  const snapshot = await scanFolder([
    entry('too-big.py', content + '!'), ...Array.from({length: 65}, (_, i) => entry(i + '.py', content)),
  ])
  assert.equal(snapshot.files.length, 64)
  assert.equal(snapshot.skipped['单文件过大'], 1)
  assert.equal(snapshot.skipped['超出项目容量'], 1)
})
