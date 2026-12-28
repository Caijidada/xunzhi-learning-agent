import { scanFolder } from './scan'
import { createIndex, type Anchor, type ProjectFile } from './retrieval'
import { projectGuide } from './guide'
import { importLinks } from './imports'
import type { LocalAction } from './research'
import { buildFlows } from './flow'

export type Work =
  | { kind: 'lookup'; tool:LocalAction; reply:MessagePort }
  | { kind: 'scan'; files: File[]; paths: string[] }
  | { kind: 'search'; query: string; focus?: Anchor; currentPath?: string; target?: Anchor; seq: number }

let index: ReturnType<typeof createIndex>
let edges: ReturnType<typeof buildFlows>['edges'] = []
self.onmessage = async ({ data }: MessageEvent<Work>) => {
  try {
    if (data.kind === 'lookup') {
      const {tool,reply} = data
      try {
        const sources = tool.action === 'rank'
          ? index.search(tool.query, tool.focus, tool.currentPath, tool.target, tool.rewrite)
          : index.lookup(tool.action, tool.query, edges)
        reply.postMessage({sources})
      } catch {
        reply.postMessage({error:'本地查找失败，请重新选择代码。'})
      } finally {
        reply.close()
      }
      return
    }
    if (data.kind === 'scan') {
      // A File's relative path isn't preserved by every structured-clone implementation.
      data.files.forEach((file, index) => {
        if (file.webkitRelativePath !== data.paths[index])
          Object.defineProperty(file, 'webkitRelativePath', {value:data.paths[index]})
      })
      const project = await scanFolder(data.files, (done, total) =>
        self.postMessage({ kind: 'progress', done, total }))
      if (!project.files.length) {
        self.postMessage({kind:'empty', skipped:project.skipped})
        return
      }
      index = createIndex(project.files)
      const guide = projectGuide(project.files)
      // The UI receives a single snapshot. Token sets and all searching stay off the main thread.
      const links = importLinks(project.files)
      self.postMessage({kind:'ready', project, guide, links, overview:index.overview()})
      try {
        const flows = buildFlows(project.files,links)
        edges = flows.edges
        self.postMessage({kind:'flows', flows})
      } catch {
        // An unsupported project must not prevent reading the source or asking questions.
        self.postMessage({kind:'flows', flows:{edges:[], starts:[], truncated:true}})
      }
    } else {
      const sources = index.search(data.query, data.focus, data.currentPath, data.target)
      self.postMessage({kind:'hits', sources, seq:data.seq})
    }
  } catch (e) {
    self.postMessage({kind:'error', message:e instanceof RangeError ? e.message : '分析失败，请尝试选择更小的源码目录。',
      seq: data.kind === 'search' ? data.seq : undefined})
  }
}

export type ProjectSnapshot = {
  name: string; files: ProjectFile[]; skipped: Record<string,number>
}
