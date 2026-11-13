<script setup lang="ts">
import { ref,onMounted } from 'vue'
import { api } from '../api'
const emit=defineEmits<{close:[];saved:[]}>()
type Config={model:string;base_url:string;timeout:number;has_key:boolean;configured:boolean;api_key?:string}
const configs=ref<Record<string,Config>>({}),notice=ref(''),pending=ref(false)
const backups=ref<string[]>([]),restoreName=ref('')
async function listBackups(){try{backups.value=(await api<{backups:string[]}>('/data/backups')).backups}catch(e){notice.value=String(e)}}
async function restoreBackup(){if(!restoreName.value||!window.confirm('恢复会替换当前学习记录，并先备份当前数据。继续吗？'))return;pending.value=true;try{await api('/data/restore/'+encodeURIComponent(restoreName.value),{method:'POST'});window.location.reload()}catch(e){notice.value=String(e)}finally{pending.value=false}}
const usage=ref<{calls:{id:number;role:string;model:string;status:string;duration_ms:number}[];cost_note:string}|null>(null)
async function loadUsage(){try{usage.value=await api('/data/usage')}catch(e){notice.value=String(e)}}
async function backup(){try{const r=await api<{filename:string;scope:string}>('/data/backup',{method:'POST'});notice.value='已备份：'+r.filename+'（'+r.scope+'）'}catch(e){notice.value=String(e)}}
const labels:Record<string,string>={planner:'课程规划',lesson:'讲义生成',tutor:'辅导答疑',reviewer:'内容审校'}
onMounted(async()=>{try{configs.value=await api('/model-settings')}catch(e){notice.value=String(e)}})
async function save(role:string,test=false){pending.value=true;notice.value='';try{
 const c=configs.value[role]!;configs.value=await api('/model-settings/'+role,{method:'PUT',body:JSON.stringify({model:c.model,base_url:c.base_url,timeout:c.timeout,...(c.api_key?{api_key:c.api_key}:{})})});emit('saved')
 if(test){const r=await api<{ok:boolean}>('/model-settings/'+role+'/test',{method:'POST'});notice.value=r.ok?'连接和结构化输出测试通过':'模型未返回预期结果'}else notice.value='已保存，新任务立即生效'
}catch(e){notice.value=String(e)}finally{pending.value=false}}
</script>
<template><div class="modal-backdrop" @click.self="emit('close')"><section class="modal model-config" role="dialog" aria-modal="true" aria-label="模型设置"><button class="modal-close text-btn" @click="emit('close')">关闭</button><h2>选择你的学习伙伴</h2><p>支持 Chat Completions 兼容接口。资料保存在本机，生成时相关片段会发送给你选择的服务商。</p><p role="status">{{notice}}</p><fieldset v-for="(c,role) in configs" :key="role" :disabled="pending"><legend>{{labels[role]}}</legend><label>模型名称<input v-model="c.model" /></label><label>服务地址<input v-model="c.base_url" type="url" /></label><label>密钥<input v-model="c.api_key" type="password" autocomplete="new-password" :placeholder="c.has_key?'已保存，留空保留':'填写模型密钥'" /></label><label>超时（秒）<input v-model.number="c.timeout" type="number" min="5" max="600" /></label><div class="actions"><button class="button subtle" @click="save(String(role))">保存</button><button class="button primary" @click="save(String(role),true)">保存并测试连接</button></div></fieldset><div class="actions"><button class="button subtle" @click="backup">备份学习数据库</button><button class="button subtle" @click="listBackups">恢复备份</button><button class="button subtle" @click="loadUsage">查看调用记录</button></div><div v-if="backups.length"><label>选择恢复点<select v-model="restoreName"><option value="">请选择</option><option v-for="name in backups" :key="name">{{name}}</option></select></label><button class="button subtle" :disabled="pending||!restoreName" @click="restoreBackup">恢复此备份</button></div><div v-if="usage"><p>{{usage.cost_note}}</p><ul><li v-for="call in usage.calls" :key="call.id">{{labels[call.role]}} · {{call.model}} · {{call.status}} · {{call.duration_ms}} ms</li></ul></div><small>连接测试会产生一次小型模型调用。已有讲义不变，续做任务沿用原模型配置。</small></section></div></template>
<style scoped>.model-config{max-width:720px;max-height:85vh;overflow:auto}fieldset{border:1px solid #dbe3d5;border-radius:14px;margin:18px 0;padding:18px}legend{font-weight:650;color:#355e4d}label{display:grid;gap:5px;margin:10px 0;font-size:14px}input{padding:10px;border:1px solid #cbd7c5;border-radius:9px;background:#fafcf8;color:#20372e;font:inherit}.actions{display:flex;gap:10px;margin-top:16px}small{color:#62755c}</style>
