<script setup lang="ts">
import {ref,onUnmounted,watch} from 'vue'
import {api} from '../api'
const props=defineProps<{jobId:string;status:string}>()
const rows=ref<{id:number;role:string;model:string;status:string;duration_ms:number|null}[]>([]),error=ref('')
const labels:Record<string,string>={planner:'规划与查证',lesson:'讲义编写',reviewer:'内容审校'}
const states:Record<string,string>={running:'进行中',completed:'已返回结果',failed:'失败',cancelled:'已停止'}
let timer:ReturnType<typeof setTimeout>|undefined,disposed=false,version=0
async function refresh(){const id=props.jobId,v=++version;try{const result=await api<{stages:typeof rows.value}>('/jobs/'+id+'/stages');if(!disposed&&v===version){rows.value=result.stages;error.value=''}}catch{if(!disposed)error.value='暂时无法读取步骤状态'}finally{if(!disposed&&id===props.jobId&&['running','queued'].includes(props.status))timer=setTimeout(refresh,2000)}}
watch(()=>props.jobId,()=>{clearTimeout(timer);rows.value=[];refresh()},{immediate:true})
watch(()=>props.status,()=>{if(!['running','queued'].includes(props.status)){clearTimeout(timer);refresh()}})
onUnmounted(()=>{disposed=true;clearTimeout(timer)})
</script>
<template><details class="source-appendix"><summary>查看协作步骤</summary><p v-if="error" role="status">{{error}}</p><p v-if="!rows.length">任务尚未开始调用模型。</p><ol><li v-for="row in rows" :key="row.id">{{labels[row.role]??row.role}} · {{row.model}} · {{states[row.status]??row.status}} <span v-if="row.duration_ms!=null">{{(row.duration_ms/1000).toFixed(1)}} 秒</span></li></ol><small>展示执行状态，不代表模型已通过语义验证。</small></details></template>
