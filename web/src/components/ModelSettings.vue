<script setup lang="ts">
import { ref,onMounted } from 'vue'
import { api } from '../api'
const emit=defineEmits<{close:[];saved:[]}>()
type Config={model:string;base_url:string;timeout:number;has_key:boolean;configured:boolean;api_key?:string}
const configs=ref<Record<string,Config>>({}),notice=ref(''),pending=ref(false)
const labels:Record<string,string>={planner:'课程规划',lesson:'讲义生成',tutor:'辅导答疑',reviewer:'内容审校'}
onMounted(async()=>{try{configs.value=await api('/model-settings')}catch(e){notice.value=String(e)}})
async function save(role:string,test=false){pending.value=true;notice.value='';try{
 const c=configs.value[role]!;configs.value=await api('/model-settings/'+role,{method:'PUT',body:JSON.stringify({model:c.model,base_url:c.base_url,timeout:c.timeout,...(c.api_key?{api_key:c.api_key}:{})})});emit('saved')
 if(test){const r=await api<{ok:boolean}>('/model-settings/'+role+'/test',{method:'POST'});notice.value=r.ok?'连接和结构化输出测试通过':'模型未返回预期结果'}else notice.value='已保存，新任务立即生效'
}catch(e){notice.value=String(e)}finally{pending.value=false}}
</script>
<template><div class="modal-backdrop" @click.self="emit('close')"><section class="modal model-config" role="dialog" aria-modal="true" aria-label="模型设置"><button class="modal-close text-btn" @click="emit('close')">关闭</button><h2>选择你的学习伙伴</h2><p>支持 Chat Completions 兼容接口。资料保存在本机，生成时相关片段会发送给你选择的服务商。</p><p role="status">{{notice}}</p><fieldset v-for="(c,role) in configs" :key="role" :disabled="pending"><legend>{{labels[role]}}</legend><label>模型名称<input v-model="c.model" /></label><label>服务地址<input v-model="c.base_url" type="url" /></label><label>密钥<input v-model="c.api_key" type="password" autocomplete="new-password" :placeholder="c.has_key?'已保存，留空保留':'填写模型密钥'" /></label><label>超时（秒）<input v-model.number="c.timeout" type="number" min="5" max="600" /></label><div class="actions"><button class="button subtle" @click="save(String(role))">保存</button><button class="button primary" @click="save(String(role),true)">保存并测试连接</button></div></fieldset><small>连接测试会产生一次小型模型调用。已有讲义不变，续做任务沿用原模型配置。</small></section></div></template>
<style scoped>.model-config{max-width:720px;max-height:85vh;overflow:auto}fieldset{border:1px solid #dbe3d5;border-radius:14px;margin:18px 0;padding:18px}legend{font-weight:650;color:#355e4d}label{display:grid;gap:5px;margin:10px 0;font-size:14px}input{padding:10px;border:1px solid #cbd7c5;border-radius:9px;background:#fafcf8;color:#20372e;font:inherit}.actions{display:flex;gap:10px;margin-top:16px}small{color:#62755c}</style>
