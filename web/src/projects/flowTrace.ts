import type { Anchor } from './retrieval'

export type FlowEdge = {
  from: Anchor
  to: Anchor
  kind: 'event' | 'call' | 'http' | 'import' | 'link'
  label: string
  detail: string
  /** Range of the method containing the call site, if known. */
  owner?: Anchor
}
export type FlowStart = { anchor: Anchor; label: string; kind: string }
export type FlowIndex = { edges: FlowEdge[]; starts: FlowStart[]; truncated?: boolean }

function overlaps(a: Anchor, b: Anchor) {
  return a.path === b.path && a.start <= b.end && a.end >= b.start
}

// Keep source direction even in a backward trace. A reverse hop uses the
// enclosing function of the call site to find *its* caller, never a sibling.
export function traceFlow(index: FlowIndex, focus: Anchor, direction: 'forward' | 'backward', limit = 12) {
  const forward = direction === 'forward'
  const trace: FlowEdge[] = []
  const seen = new Set<string>()
  let current = focus
  while (trace.length < Math.min(64, limit)) {
    const key = current.path + ':' + current.start + ':' + current.end
    if (seen.has(key)) break
    seen.add(key)
    let candidate: FlowEdge | undefined
    let rank = -Infinity
    for (const edge of index.edges) {
      if (trace.includes(edge)) continue
      const source = forward ? edge.from : edge.to
      const direct = overlaps(source, current)
      if (!direct && !(forward && !trace.length && edge.owner && overlaps(edge.owner, current))) continue
      // Imports are evidence of a dependency only. Never append one to an
      // apparent business flow or treat two imports as sequential calls.
      if (trace.length && edge.kind === 'import') continue
      // If a range includes a nested function, don't enter the inner scope
      // just because it occurs before the actual calls of the outer one.
      if (forward && trace.length && edge.owner && edge.owner.start !== current.start) continue
      const priority = edge.kind === 'import' ? 0 : edge.kind === 'event' ? 6 : edge.kind === 'http' ? 5 : 3
      const test = /(?:^|\/)(?:tests?|__tests__)\/|(?:^|\/)test_|(?:Test|\.test|\.spec)\./.test(edge.from.path)
      const score = (direct ? 100 : 0) + priority * 5 - (test ? 20 : 0)
      if (score > rank) {
        rank = score
        candidate = edge
      }
    }
    if (!candidate) break
    trace.push(candidate)
    if (candidate.kind === 'import') break
    current = forward ? candidate.to : candidate.owner ?? candidate.from
  }
  return trace
}
