<script setup lang="ts">
import {onActivated,ref,watch} from 'vue'
import {MessagePlugin} from 'tdesign-vue-next'
import type {AiSettings,ModelConnectionResult} from '../../../shared/ai-settings'
import {aiSettingsService as api} from '../services/ai-settings'
import {useResource,useMutation} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
import RefreshButton from '../components/RefreshButton.vue'
defineOptions({name:'AiSettingsPage'})
defineEmits<{navigate:[value:string]}>()
const form=ref<AiSettings|null>(null)
const testing=ref(false),testResult=ref<ModelConnectionResult|null>(null)
let testVersion=0
watch(form,()=>{testVersion++;testResult.value=null},{deep:true,flush:'sync'})
async function testConnection(){
 if(!form.value||testing.value)return
 const version=testVersion,input={...form.value}
 testing.value=true;testResult.value=null
 try{const result=await api.test(input);if(version===testVersion)testResult.value=result}
 catch(error){if(version===testVersion)testResult.value={ok:false,model:input.model,elapsedMs:0,message:error instanceof Error?error.message:'连接测试失败，请重试。'}}
 finally{testing.value=false}
}
const {data,loading,error,refresh}=useResource(()=>api.get(),null as AiSettings|null)
watch(data,value=>{if(value)form.value={...value}})
const {busy,actionError,run}=useMutation()
async function save(){
 const input=form.value
 if(input&&await run(async()=>{form.value=await api.save({...input})}))void MessagePlugin.success('模型配置已保存')
}
onActivated(refresh)
</script>
<template>
 <div class="page-heading"><div><h1>模型配置</h1><p class="subtitle">配置个人提升建议的模型与自动生成规则</p></div><RefreshButton :loading="loading" @click="refresh">刷新</RefreshButton></div>
 <ResourceError :error="error || actionError" @retry="refresh"/>
 <section v-if="form" class="model-panel">
  <t-form label-align="top" :disabled="busy" @submit="save">
   <div class="section-heading"><div><h2>模型连接</h2><p>先确认模型能够响应，再开启自动生成。</p></div><t-tag :theme="form.enabled?'success':'default'" variant="light">{{form.enabled?'已启用自动生成':'自动生成已关闭'}}</t-tag></div>
   <div class="form-grid">
    <t-form-item label="服务类型"><t-select v-model="form.provider"><t-option value="openai-compatible" label="OpenAI 兼容接口"/><t-option value="ollama" label="Ollama 服务"/></t-select></t-form-item>
    <t-form-item label="模型名称"><t-input v-model="form.model" :maxlength="100" placeholder="填写实际部署的模型名称"/></t-form-item>
    <t-form-item label="接口基础地址"><t-input v-model="form.endpoint" :maxlength="500" placeholder="填写服务端可访问的基础地址"/></t-form-item>
    <t-form-item label="服务端密钥引用" help="填写服务端环境变量名称，密钥由部署人员配置。"><t-input v-model="form.secretRef" :maxlength="80" placeholder="FITNESS_LLM_API_KEY"/></t-form-item>
   </div>
   <div class="connection-actions"><t-button variant="outline" :loading="testing" :disabled="busy || loading" @click="testConnection">测试连接</t-button><span>测试当前填写内容，不会保存配置</span></div>
   <t-alert v-if="testResult" :theme="testResult.ok?'success':'error'" :message="testResult.message" :description="testResult.elapsedMs ? testResult.model+' · 耗时 '+testResult.elapsedMs+' ms' : undefined" class="connection-result" />
   <div class="section-divider"></div><h2>生成规则</h2>
   <div class="form-grid">
    <t-form-item label="自动生成"><t-switch v-model="form.enabled"/></t-form-item>
    <t-form-item label="发布后等待时长" help="成绩修订后，按修订时间重新等待。"><t-input-number v-model="form.delayHours" :min="1" :max="168" :decimal-places="0"/><span class="unit">小时</span></t-form-item>
   </div>
   <t-form-item label="建议文案模板" help="用于总体评价、重点项目解释和每周提示；分数、等级及训练动作由规则方案提供。"><t-textarea v-model="form.template" :maxlength="3000" :autosize="{minRows:4,maxRows:8}"/></t-form-item>
   <t-collapse><t-collapse-panel value="advanced" header="高级设置"><div class="form-grid advanced-grid"><t-form-item label="单次超时（秒）"><t-input-number v-model="form.timeoutSeconds" :min="5" :max="180" :decimal-places="0"/></t-form-item><t-form-item label="失败重试次数"><t-input-number v-model="form.maxRetries" :min="0" :max="5" :decimal-places="0"/></t-form-item></div></t-collapse-panel></t-collapse>
   <div class="save-actions"><span>保存后应用于后续建议任务</span><t-button :loading="busy" :disabled="loading" @click="save">保存配置</t-button></div>
  </t-form>
 </section>
</template>
<style scoped>
.model-panel{width:100%;box-sizing:border-box;padding:28px 32px;background:var(--td-bg-color-container);border:1px solid var(--td-component-stroke);border-radius:12px;font-size:14px}
.section-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:24px}
h2{font-size:18px;line-height:26px;font-weight:600;margin:0 0 8px;color:var(--td-text-color-primary)}
.section-heading p{margin:0;color:var(--td-text-color-secondary);font-size:14px;line-height:22px}
.form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 32px}
:deep(.t-form__item){margin-bottom:24px}:deep(.t-form__label){font-weight:500;padding-bottom:8px}
.unit{margin-left:8px;color:var(--td-text-color-secondary)}
.connection-actions{display:flex;align-items:center;gap:16px;margin-top:4px}.connection-actions span,.save-actions span{font-size:13px;color:var(--td-text-color-secondary)}
.connection-result{margin-top:16px}.section-divider{height:1px;background:var(--td-component-stroke);margin:28px 0}
.advanced-grid{padding:16px 0 0}.save-actions{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:24px;margin-top:24px;border-top:1px solid var(--td-component-stroke)}
@media(min-width:1600px){.model-panel{padding:32px 40px}.form-grid{gap:0 48px}}
@media(max-width:760px){.model-panel{padding:20px}.form-grid{grid-template-columns:minmax(0,1fr)}.connection-actions,.save-actions{flex-wrap:wrap}}
</style>
