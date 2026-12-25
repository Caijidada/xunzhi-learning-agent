import {test} from 'node:test'
import assert from 'node:assert/strict'
import {architecture,neighborhood} from '../src/projects/architecture.ts'

const files = ['web/a.ts','web/b.ts','server/a.ts','README.md'].map(path=>({path,text:''}))
function edge(a,b,kind='call') {
  return {from:{path:files[a].path,start:2,end:2},to:{path:files[b].path,start:5,end:7},kind,label:'f',detail:''}
}
const index = {edges:[edge(0,1),edge(0,2,'http'),edge(1,2),edge(2,0,'import')],starts:[]}

test('aggregate folders without losing direction, source lines or isolated files',()=>{
  const graph = architecture(files,index,'folder')
  assert.equal(graph.nodes.length,3)
  assert.equal(graph.nodes.find(n=>n.id==='web').internal,1)
  assert.equal(graph.nodes.find(n=>n.id==='.').degree,0)
  assert.deepEqual(graph.arcs.map(a=>[a.source,a.target,a.evidence.length]),[['web','server',2],['server','web',1]])
  assert.equal(graph.arcs[0].evidence[0].to.start,5)
})
test('file view distinguishes identical basenames and can focus an isolated file',()=>{
  const graph = architecture(files,index,'file')
  assert.equal(graph.nodes.filter(n=>n.title==='a.ts').length,2)
  assert.equal(neighborhood(graph,'README.md').arcs.length,0)
  assert.equal(neighborhood(graph,'server/a.ts').nodes.length,3)
  assert.equal(neighborhood(graph,'server/a.ts',2).nodes.some(n=>n.id==='server/a.ts'),true)
})
test('limit the displayed graph without fabricating connections or dropping hidden nodes from search',()=>{
  const files = Array.from({length:100},(_,i)=>({path:i+'/index.py',text:''}))
  const edges = files.slice(1).map(f=>({from:{path:files[0].path},to:{path:f.path}}))
  const graph = architecture(files,{edges,starts:[],truncated:true},'file')
  const limited = neighborhood(graph,'99/index.py')
  assert.equal(graph.partial,true)
  assert.equal(limited.hiddenNodes,98)
  assert.equal(limited.hiddenArcs,98)
  assert.equal(limited.arcs[0].target,'99/index.py')
  assert.equal(neighborhood(graph).nodes.length,14)
})

import {diagram,box} from '../src/projects/architectureLayout.ts'
test('Dagre routes reciprocal arrows and keeps boxes separate in a dense view',()=>{
  const graph=architecture(files,index,'file')
  for(const wide of [true,false]) {
    const {positions,routes,width,height}=diagram(graph.nodes,graph.arcs,wide)
    assert.equal(routes.length,4)
    assert.ok(routes.every(({path})=>/^M.*L/.test(path)&&!path.includes('NaN')))
    for(const a of positions) {
      assert.ok(a.left>=0 && a.top>=0 && a.left+box.width<=width && a.top+box.height<=height)
      for(const b of positions) if(a!==b) assert.ok(Math.abs(a.left-b.left)>=box.width || Math.abs(a.top-b.top)>=box.height)
    }
  }
})
