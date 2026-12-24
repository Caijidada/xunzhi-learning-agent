import type { ProjectFile, Anchor } from './retrieval'

type Link = Anchor & { direction:'imports'|'usedBy'; symbol?:string }
const jsExtensions = ['', '.ts', '.js', '.tsx', '.jsx', '.vue', '/index.ts', '/index.js']
const pyExtensions = ['.py','/__init__.py']

function relativePath(folder:string, route:string) {
  const parts = folder ? folder.split('/') : []
  for (const part of route.split('/')) {
    if (part === '..') {
      if (!parts.length) return
      parts.pop()
    } else if (part !== '.' && part) parts.push(part)
  }
  return parts.join('/')
}

// Deliberately recognize only simple import declarations. Never infer a runtime call from a name.
export function importLinks(files:ProjectFile[]) {
  const links = new Map<string,Link[]>()
  const paths = new Set(files.map(f=>f.path))
  const java = new Map<string,string|null>()
  const definitions = new Map<string, Map<string,number>>()
  for (const {path,text} of files) {
    links.set(path,[])
    if (path.endsWith('.java')) {
      const pkg = text.match(/^\s*package\s+([\w.]+)\s*;/m)?.[1]
      const key = pkg + '.' + path.split('/').pop()!.slice(0,-5)
      if (pkg) java.set(key,java.has(key) ? null : path)
    }
    const defs = new Map<string,number>()
    text.split('\n').forEach((line,i)=>{
      const id = line.match(/^\s*(?:(?:public|private|abstract|final|export|default|async)\s+)*(?:function|class|def|const|interface|enum|record)\s+([\w$]+)/)?.[1]
      if (id) defs.set(id, i + 1)
    })
    definitions.set(path,defs)
  }
  function resolve(prefix:string|undefined, extensions:string[]) {
    if (!prefix) return
    for (const suffix of extensions) if (paths.has(prefix + suffix)) return prefix + suffix
  }
  for (const {path,text} of files) {
    const folder = path.split('/').slice(0,-1).join('/')
    const seen = new Set<string>()
    text.split('\n').forEach((line,i)=>{
      let dest:string|undefined
      let symbol:string|undefined
      if (/\.(?:[cm]?[jt]sx?|vue|svelte)$/i.test(path)) {
        const match = line.match(/^\s*(?:import|export)\s+(?:(.*?)\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/)
        if (!match) return
        dest = resolve(relativePath(folder,match[2]),jsExtensions)
        symbol = match[1]?.match(/\{\s*([\w$]+)/)?.[1]
      } else if (path.endsWith('.py')) {
        const match = line.match(/^\s*from\s+(\.*)([\w.]+)\s+import\s+(\w+)/)
        if (!match) return
        const prefix = match[1] ? '../'.repeat(match[1].length-1) : ''
        dest = resolve(relativePath(match[1] ? folder : '',prefix + match[2].replaceAll('.','/')),pyExtensions)
        symbol = match[3]
      } else if (path.endsWith('.java')) {
        const name = line.match(/^\s*import\s+([\w.]+)\s*;/)?.[1]
        if (name) {
          dest = java.get(name) || undefined
          symbol = name.split('.').pop()
        }
      }
      if (!dest || dest===path || seen.has(dest)) return
      seen.add(dest)
      const start = symbol && definitions.get(dest)?.get(symbol)
      links.get(path)!.push({path:dest,start:start||1,end:start||1,direction:'imports',symbol:start?symbol:undefined})
      links.get(dest)!.push({path,start:i+1,end:i+1,direction:'usedBy'})
    })
  }
  return links
}
