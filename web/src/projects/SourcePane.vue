<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Compartment, EditorState, StateEffect, StateField } from '@codemirror/state'
import { Decoration, EditorView, keymap, lineNumbers } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { tags } from '@lezer/highlight'
import type { Anchor, ProjectFile } from './retrieval'

const props = defineProps<{ file: ProjectFile }>()
const emit = defineEmits<{ select: [value: Anchor | null]; position:[line:number] }>()
const host = ref<HTMLElement>()
let editor: EditorView | undefined
let pivot = 1

const syntax = new Compartment()
async function language(path: string) {
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (/^pyi?$/.test(ext)) return (await import('@codemirror/lang-python')).python()
  if (ext === 'java') return (await import('@codemirror/lang-java')).java()
  if (ext === 'json') return (await import('@codemirror/lang-json')).json()
  if (/^(?:vue|svelte|html?)$/.test(ext)) return (await import('@codemirror/lang-html')).html()
  if (/^[cm]?[jt]sx?$/.test(ext)) return (await import('@codemirror/lang-javascript')).javascript({ typescript: ext.includes('ts'), jsx: ext.endsWith('x') })
  return []
}

// Keep the referenced lines visible when the browser selection moves to the chat input.
const focusLines = StateEffect.define<Anchor | null>()
const picked = StateField.define<Anchor | null>({
  create: () => null,
  update(previous, tr) {
    for (const effect of tr.effects) if (effect.is(focusLines)) return effect.value
    if (!tr.selection) return previous
    const { from, to, empty } = tr.selection.main
    if (empty) return null
    const doc = tr.newDoc
    return { path: props.file.path, start: doc.lineAt(from).number, end: doc.lineAt(to - 1).number }
  },
})
const mark = Decoration.line({ class: 'cm-source-picked' })
const highlight = EditorView.decorations.of(view => {
  const anchor = view.state.field(picked)
  if (!anchor) return Decoration.none
  const doc = view.state.doc
  const first = Math.max(doc.lineAt(view.viewport.from).number, anchor.start)
  const last = Math.min(doc.lineAt(view.viewport.to).number, anchor.end)
  const lines = []
  for (let i = first; i <= last; i++) lines.push(mark.range(doc.line(i).from))
  return Decoration.set(lines)
})

function clamp(line: number) {
  return Math.max(1, Math.min(editor?.state.doc.lines ?? 1, Math.trunc(line) || 1))
}
function select(start: number, end: number, scroll: boolean) {
  if (!editor) return
  const range = { path: props.file.path, start: clamp(Math.min(start, end)), end: clamp(Math.max(start, end)) }
  const anchor = editor.state.doc.line(range.start).from
  const effects: StateEffect<unknown>[] = [focusLines.of(range)]
  if (scroll) effects.push(EditorView.scrollIntoView(anchor, { y: 'start', yMargin: 52 }))
  editor.dispatch({ selection: { anchor }, effects })
}
function jump(start: number, end: number) {
  pivot = clamp(start)
  select(start, end, true)
}
function clear() {
  if (editor) editor.dispatch({ selection: { anchor: editor.state.selection.main.head }, effects: focusLines.of(null) })
}
function find() {
  if (editor) openSearchPanel(editor)
}
function position() {
  if (!editor) return 1
  const y = Math.max(0, editor.scrollDOM.getBoundingClientRect().top - editor.documentTop)
  return editor.state.doc.lineAt(editor.lineBlockAtHeight(y).from).number
}
function restore(line: number) {
  if (!editor) return
  const from = editor.state.doc.line(clamp(line)).from
  editor.dispatch({ effects: EditorView.scrollIntoView(from, { y: 'start', yMargin: 0 }) })
}
defineExpose({ jump, clear, find, position, restore })

const colors = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier, tags.controlKeyword], color: '#88538b' },
  { tag: [tags.string, tags.regexp, tags.special(tags.string)], color: '#986017' },
  { tag: [tags.number, tags.bool, tags.null], color: '#995039' },
  { tag: [tags.typeName, tags.className, tags.tagName], color: '#006850' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#195e96' },
  { tag: [tags.attributeName, tags.propertyName], color: '#32677b' },
  { tag: tags.comment, color: '#72816d', fontStyle: 'italic' },
])

onMounted(() => {
  editor = new EditorView({
    parent: host.value,
    doc: props.file.text,
    extensions: [
      EditorState.readOnly.of(true), EditorView.editable.of(false),
      EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': props.file.path + ' 只读源码' }),
      EditorState.phrases.of({
        Find: '在文件内查找', next: '下一个', previous: '上一个', all: '全部',
        'match case': '区分大小写', regexp: '正则', 'by word': '整词', close: '关闭',
      }),
      syntax.of([]), syntaxHighlighting(colors), picked, highlight,
      search({ top: true }), keymap.of(searchKeymap),
      EditorView.domEventHandlers({
        scroll(_event, view) {
          if (view.scrollDOM.clientHeight) emit('position', position())
        },
      }),
      lineNumbers({ domEventHandlers: {
        mousedown(view, block, event) {
          if (!(event instanceof MouseEvent) || event.button !== 0) return false
          const line = view.state.doc.lineAt(block.from).number
          if (!event.shiftKey || !view.state.field(picked)) pivot = line
          select(pivot, line, false)
          return true
        },
      } }),
      EditorView.updateListener.of(update => {
        const next = update.state.field(picked)
        if (next === update.startState.field(picked) && !update.selectionSet) return
        if (next && !update.state.selection.main.empty) pivot = next.start
        emit('select', next)
      }),
    ],
  })
  language(props.file.path).then(extension => {
    editor?.dispatch({effects:syntax.reconfigure(extension)})
  }).catch(() => { /* Source stays readable if the optional grammar failed to load. */ })
})

// Context-menu paste and some IMEs update a search field without firing keyup.
function syncSearch(e:Event) {
  const field = e.target
  if (field instanceof HTMLInputElement && field.matches('.cm-search input[name=search]'))
    field.dispatchEvent(new Event('change'))
}
onBeforeUnmount(() => { editor?.destroy(); editor = undefined })
</script>

<template><div ref="host" class="source-pane" @input="syncSearch"></div></template>

<style scoped>
.source-pane { height: 100%; min-height: 0; min-width: 0; overflow: hidden; background: #fffefb; }
.source-pane :deep(.cm-editor) { height: 100%; color: #243c34; font-size: 13px; }
.source-pane :deep(.cm-editor.cm-focused) { outline: 0; }
.source-pane :deep(.cm-scroller) {
  overflow: auto; overscroll-behavior: contain; line-height: 1.75;
  font-family: 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
}
.source-pane :deep(.cm-content) { padding-block: 12px; }
.source-pane :deep(.cm-line) { padding-inline: 14px 24px; }
.source-pane :deep(.cm-gutters) { background: #f6f8f3; color: #788979; border-right: 1px solid #e2e9df; }
.source-pane :deep(.cm-lineNumbers .cm-gutterElement) { padding-inline: 12px; cursor: pointer; min-width: 3.7em; }
.source-pane :deep(.cm-lineNumbers .cm-gutterElement:hover) { color: #225641; background: #e2eedf; }
.source-pane :deep(.cm-source-picked) { background: #e4f1e1; box-shadow: inset 3px 0 #4a8767; }
.source-pane :deep(.cm-content ::selection) { background: #b5d9bf; }
.source-pane :deep(.cm-panels) { background: #f2f6ef; color: #315b47; border-color: #d8e4d6; }
.source-pane :deep(.cm-search) { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 8px 28px 8px 10px; }
.source-pane :deep(.cm-search .cm-textfield), .source-pane :deep(.cm-search .cm-button) {
  max-width: 100%; padding: 5px 8px; background: #fffefb; color: inherit;
  border: 1px solid #ccdaca; border-radius: 6px; font: inherit;
}
.source-pane :deep(.cm-searchMatch) { background: #f6e9b7; }
.source-pane :deep(.cm-searchMatch-selected) { background: #ecc675; }
</style>
