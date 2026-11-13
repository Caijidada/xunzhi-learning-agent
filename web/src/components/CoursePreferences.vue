<script setup lang="ts">
import {ref,watch} from 'vue'
import {api} from '../api'
const props=defineProps<{courseId:string}>()
const form=ref({goal:'',prior_knowledge:'',preferred_style:''}),notice=ref(''),busy=ref(false)
watch(()=>props.courseId,async()=>{try{const c=await api<{preferences?:typeof form.value}>('/courses/'+props.courseId);form.value=c.preferences??{goal:'',prior_knowledge:'',preferred_style:''}}catch(e){notice.value=String(e)}},{immediate:true})
async function save(){busy.value=true;try{await api('/courses/'+props.courseId+'/preferences',{method:'PUT',body:JSON.stringify(form.value)});notice.value='已保存，后续讲义与答疑将参考你的目标，已有讲义保持不变。'}catch(e){notice.value=String(e)}finally{busy.value=false}}
</script>
<template><details class="source-appendix"><summary>我的学习目标与基础</summary><form @submit.prevent="save"><label>希望学会什么<textarea v-model="form.goal" maxlength="1500" /></label><label>已经了解哪些知识<textarea v-model="form.prior_knowledge" maxlength="1500" /></label><label>偏好的讲解方式<textarea v-model="form.preferred_style" maxlength="500" placeholder="例如先给例子，再解释原理；不必每节都有动画" /></label><button class="button subtle" :disabled="busy">保存学习目标</button><p role="status">{{notice}}</p></form></details></template>
<style scoped>label{display:grid;gap:6px;margin:12px 0}textarea{border:1px solid #d8e2d2;border-radius:10px;padding:10px;background:#fafcf8;color:inherit;font:inherit;min-height:70px}</style>
