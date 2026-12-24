import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileTree, projectGuide } from '../src/projects/guide.ts'

test('the guide identifies actual entry files and distinguishes similarly named classes', () => {
  const files = [
    {path:'src/main/java/books/App.java', text:'@SpringBootApplication\nclass App {}'},
    {path:'src/main/java/books/controller/Borrow.java',text:'@RestController class Borrow {}'},
    {path:'src/test/BorrowTest.java',text:'class BorrowTest {}'},
    {path:'ui/src/main.ts',text:'createApp(UI).mount("#app")'},
    {path:'README.md',text:'# 读书\n\n这是借书项目。'},
    {path:'constructor/file.ts',text:'export const value = 5'},
  ]
  const guide = projectGuide(files)
  assert.equal(guide.starts[0].file.path,'README.md')
  assert.ok(guide.starts.some(item=>item.role==='Java 启动入口' && item.file.path===files[0].path))
  assert.ok(guide.starts.some(item=>item.role==='界面挂载入口' && item.file.path===files[3].path))
  assert.ok(guide.dirs.some(item=>item.path.endsWith('/controller') && item.description.includes('请求')))
  assert.equal(guide.dirs.find(item=>item.path==='constructor').description,'包含 file.ts')
  const tree = fileTree(files,'borrow.java')
  assert.equal(tree.count,1)
  assert.equal(tree.children[0].name,'src')
})
