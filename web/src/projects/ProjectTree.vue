<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronRight, FileCode2, FileText, Folder, FolderOpen } from '@lucide/vue'
import type { Branch } from './guide'

const props = defineProps<{ nodes: Branch[]; active: string; filtering: boolean; depth?: number }>()
const emit = defineEmits<{ open:[path:string] }>()
const expanded = ref(new Set<string>())
const depth = computed(() => props.depth || 0)
watch(() => props.active, path => {
  for (const node of props.nodes) if (path.startsWith(node.path + '/')) expanded.value.add(node.path)
}, { immediate:true })
function toggle(node: Branch) {
  if (expanded.value.has(node.path)) expanded.value.delete(node.path)
  else expanded.value.add(node.path)
}
const isOpen = (node: Branch) => props.filtering || expanded.value.has(node.path)
</script>

<template>
  <ul class="files">
    <li v-for="node in nodes" :key="node.path" :style="{'--depth':Math.min(depth,10)}">
      <template v-if="node.children.length">
        <button :title="node.path" :aria-expanded="isOpen(node)" @click="toggle(node)">
          <ChevronRight :size="13" :class="{expanded:isOpen(node)}" />
          <component :is="isOpen(node) ? FolderOpen : Folder" :size="15" class="folder" />
          <span>{{node.name}}</span><small>{{node.count}}</small>
        </button>
        <ProjectTree v-if="isOpen(node)" :nodes="node.children" :active="active"
          :depth="depth+1" :filtering="filtering" @open="emit('open',$event)" />
      </template>
      <button v-else class="file" :class="{current:node.path===active}" :aria-current="node.path===active?'location':undefined"
        :title="node.path" @click="emit('open',node.path)">
        <component :is="/\.mdx?$/i.test(node.path) ? FileText : FileCode2" :size="15" />
        <span>{{node.name}}</span>
      </button>
    </li>
  </ul>
</template>

<style scoped>
.files{list-style:none;padding:0;margin:0;min-width:0}
.files button{display:flex;align-items:center;gap:6px;width:100%;padding:8px 8px 8px calc(7px + var(--depth)*12px);border-radius:7px;font-size:13px;text-align:left;color:#43594f}
.files .file{padding-left:calc(26px + var(--depth)*12px);color:#526459}
.files button:hover{background:#eff2eb}
.files button.current{background:#e2ede1;color:var(--green);font-weight:600}
.files span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.files svg,small{color:#859488}
.files .folder{color:#9b855d}
.files small{margin-left:auto;font-size:11px}
.expanded{transform:rotate(90deg)}
</style>
