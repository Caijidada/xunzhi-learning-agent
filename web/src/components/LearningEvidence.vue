<script setup lang="ts">
import { ref,watch } from 'vue'
import { api } from '../api'
const props=defineProps<{courseId:string}>()
const emit=defineEmits<{source:[id:string]}>()
const concepts=ref<{id:string;concept:string;goal:string;unit_title:string;status:string;source_ids:string[];evidence_ids:string[]}[]>([]),error=ref('')
async function reload(){try{concepts.value=(await api<{concepts:typeof concepts.value}>('/courses/'+props.courseId+'/evidence')).concepts}catch(e){error.value=String(e)}}
watch(()=>props.courseId,reload,{immediate:true})
</script>
<template><details class="source-appendix" @toggle="($event.target as HTMLDetailsElement).open&&reload()"><summary>知识点学习证据</summary><p>练习结果是参考，不等于已掌握；计时与经验值不参与判断。</p><p role="status">{{error}}</p><p v-if="!concepts.length">生成带知识目标的讲义后，这里会显示与练习对应的证据。</p><section v-for="c in concepts" :key="c.id"><h3>{{c.concept}}</h3><p>{{c.unit_title}} · {{c.status}} · {{c.evidence_ids.length}} 条相关记录</p><p>{{c.goal}}</p><button v-for="id in c.source_ids" :key="id" class="text-btn" @click="emit('source',id)">回顾原文</button></section></details></template>
