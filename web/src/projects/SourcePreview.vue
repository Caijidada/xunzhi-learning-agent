<script setup lang="ts">
import type { Snippet } from './retrieval'
defineProps<{ sources:Snippet[]; history?:{question:string;answer:string}[]; prompt?:string }>()
</script>
<template>
  <div class="preview">
    <p v-if="prompt">{{prompt}}</p>
    <details v-for="(item,i) in history" :key="i">
      <summary>前文 {{i+1}} · {{item.question.slice(0,30)}}</summary>
      <pre>{{item.question}} · {{item.answer}}</pre>
    </details>
    <details v-for="item in sources" :key="item.id+item.path+item.start">
      <summary>{{item.path}} · L{{item.start}}–{{item.end}}</summary>
      <pre>{{item.text}}</pre>
    </details>
  </div>
</template>
<style scoped>
.preview{overflow:auto;max-height:32vh;padding:7px 0;line-height:1.6;font-size:12px;overflow-wrap:anywhere;color:#466651}
summary{cursor:pointer;padding-block:5px}
pre{padding:10px;background:#f3f6f1;overflow:auto;line-height:1.7}
</style>
