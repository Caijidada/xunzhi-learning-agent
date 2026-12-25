import { Graph, layout, type Point } from '@dagrejs/dagre'
import type { Arc, Unit } from './architecture'

export const box = { width:178, height:64 }
export function diagram(nodes:Unit[],arcs:Arc[],wide=false) {
  // Use private IDs so arbitrary project paths cannot collide with graph internals.
  const ids=new Map(nodes.map((n,i)=>[n.id,'unit'+i]))
  const g=new Graph().setGraph({rankdir:wide?'LR':'TB',ranksep:52,nodesep:22,edgesep:18,marginx:20,marginy:20})
  for(const node of nodes) g.setNode(ids.get(node.id)!,{...box})
  for(const arc of arcs) g.setEdge(ids.get(arc.source)!,ids.get(arc.target)!,{})
  layout(g)
  const positions=nodes.map(node=>{
    const {x,y} = g.node(ids.get(node.id)!)
    return {node,left:x-box.width/2,top:y-box.height/2}
  })
  const routes=arcs.map(arc=>{
    const points:Point[] = g.edge(ids.get(arc.source)!,ids.get(arc.target)!).points
    const path=points.map(({x,y},i)=>(i?'L':'M')+x+','+y).join(' ')
    return {arc,path}
  })
  return {positions,routes,width:g.graph().width as number,height:g.graph().height as number}
}
