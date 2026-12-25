import type { FlowEdge, FlowIndex } from './flowTrace'
import type { ProjectFile } from './retrieval'

export type Scale = 'folder' | 'file'
export type Unit = { id:string; title:string; members:string[]; degree:number; internal:number }
export type Arc = { source:string; target:string; evidence:FlowEdge[] }
export type Architecture = { nodes:Unit[]; arcs:Arc[]; scale:Scale; partial:boolean }

export function groupFor(path:string, scale:Scale) {
  return scale === 'file' ? path : path.slice(0, Math.max(0,path.lastIndexOf('/'))) || '.'
}

/** Only observed relationships produce arrows. Folder edges retain both source locations. */
export function architecture(files:ProjectFile[], index:FlowIndex, scale:Scale):Architecture {
  const nodes = new Map<string,Unit>()
  for(const {path} of files) {
    const id = groupFor(path, scale)
    const node = nodes.get(id) || {id,title:id==='.'?'根目录':id.slice(id.lastIndexOf('/')+1),members:[],degree:0,internal:0} as Unit
    node.members.push(path)
    nodes.set(id, node)
  }
  const grouped = new Map<string,Arc>()
  for(const edge of index.edges) {
    const source = groupFor(edge.from.path, scale)
    const target = groupFor(edge.to.path, scale)
    const a = nodes.get(source), b = nodes.get(target)
    if (!a || !b) continue
    if (a===b) { a.internal++; continue }
    const key = source+'\0'+target
    const arc = grouped.get(key)
    if(arc) arc.evidence.push(edge)
    else {
      grouped.set(key,{source,target,evidence:[edge]})
      a.degree++
      b.degree++
    }
  }
  const sorted = Array.from(nodes.values()).sort((a,b)=>b.degree-a.degree || b.internal-a.internal
    || b.members.length-a.members.length || a.id.localeCompare(b.id))
  return {nodes:sorted,arcs:[...grouped.values()],scale,partial:!!index.truncated}
}

/** A bounded neighbourhood keeps dense repositories legible. Every node is still searchable. */
export function neighborhood(graph:Architecture, focus='', limit=14) {
  const root = graph.nodes.find(n=>n.id===focus)
  const visible = new Set<string>()
  if(root) {
    visible.add(root.id)
    const adjacent = new Set<string>()
    for(const arc of graph.arcs) {
      if(arc.source === root.id) adjacent.add(arc.target)
      if(arc.target === root.id) adjacent.add(arc.source)
    }
    for (const node of graph.nodes)
      if(visible.size<limit && adjacent.has(node.id)) visible.add(node.id)
  } else for(const node of graph.nodes.slice(0,limit)) visible.add(node.id)
  const nodes = graph.nodes.filter(n=>visible.has(n.id))
  const all = graph.arcs.filter(a=>visible.has(a.source) && visible.has(a.target))
  const rank = (a:Arc) => Number(a.source===focus || a.target===focus)*1000 + Math.min(999,a.evidence.length)
  const arcs = all.sort((a,b)=>rank(b)-rank(a)).slice(0,32)
  return {nodes,arcs,hiddenNodes:graph.nodes.length-nodes.length,hiddenArcs:graph.arcs.length-arcs.length}
}
