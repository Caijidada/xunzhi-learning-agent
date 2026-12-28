<script setup lang="ts">
import { FileCode2 } from '@lucide/vue'
import type { Anchor, Snippet } from './retrieval'
import type { Answer } from './useProject'
defineProps<{ response:Answer; sources:Snippet[] }>()
const emit = defineEmits<{ jump:[location:Anchor] }>()
</script>
<template>
  <section v-for="(block,i) in response.blocks" :key="i" class="explanation">
    <h3>{{ block.title }}</h3>
    <p>{{ block.body }}</p>
    <details v-if="response.claims?.[i]" class="proof">
      <summary>查看核对原文 · {{response.claims[i].source_id}}</summary>
      <code>{{response.claims[i].quote}}</code>
    </details>
    <div class="refs">
      <button v-for="s in sources.filter(source=>block.source_ids.includes(source.id))"
        :key="s.id" :title="s.path" @click="emit('jump',s)">
        <FileCode2 :size="13"/><span>{{ s.path }} · L{{s.start}}{{s.end!==s.start?'–'+s.end:''}}</span>
      </button>
    </div>
  </section>
</template>
<style scoped>
.explanation{margin:14px 0 20px}
h3{font-size:14px;line-height:1.55;margin:0 0 5px}
p{font-size:13px;line-height:1.85;white-space:pre-wrap;margin:0 0 9px;color:#395347}
h3,p,button{overflow-wrap:anywhere}
.proof{font-size:12px;color:#49674d;margin-bottom:8px}
.proof summary{cursor:pointer}
.proof code{display:block;padding:8px;background:#eff4eb;white-space:pre-wrap;overflow-wrap:anywhere}
.refs{display:flex;flex-wrap:wrap;gap:5px}
button{display:flex;align-items:baseline;gap:5px;min-width:0;max-width:100%;border:1px solid #dce7d8;background:#eff4eb;color:#39634d;font-size:11px;line-height:1.6;border-radius:6px;text-align:left;padding:3px 7px}
button:hover{border-color:#769b7e}
</style>
