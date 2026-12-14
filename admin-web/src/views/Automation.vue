<script setup lang="ts">
import {onActivated,ref,watch} from 'vue'
import {Divider as TDivider,MessagePlugin} from 'tdesign-vue-next'
import {systemEventsService as api} from '../services/system-events'
import {eventLabels,type AutomationSettings} from '../../../shared/system-events'
import {useResource,useMutation} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
import RefreshButton from '../components/RefreshButton.vue'
defineOptions({name:'AutomationPage'})
defineEmits<{navigate:[value:string]}>()
const tab=ref('rules'),form=ref<AutomationSettings|null>(null),page=ref(1)
const settings=useResource(api.settings,null as AutomationSettings|null),events=useResource(()=>api.events(page.value),{items:[],total:0})
const {busy,actionError,run}=useMutation()
watch(settings.data,value=>{if(value)form.value={...value,rules:{...value.rules}}})
onActivated(settings.refresh)
function activate(){if(tab.value==='events')void events.refresh()}
async function save(){if(form.value&&await run(async()=>{form.value=await api.save({...form.value!,rules:{...form.value!.rules}})}))void MessagePlugin.success('自动通知规则已保存')}
async function check(){if(await run(api.check))void MessagePlugin.success('检查已完成，新增提醒可在发送记录查看')}
</script>
<template>
 <div class="page-heading"><div><h1>自动通知</h1><p class="subtitle">统一管理业务提醒、预警阈值与站内送达记录</p></div><t-space><RefreshButton @click="tab==='rules'?settings.refresh():events.refresh()">刷新</RefreshButton><t-button variant="outline" :loading="busy" @click="check">立即检查</t-button></t-space></div>
 <ResourceError :error="settings.error.value||events.error.value||actionError" @retry="settings.refresh"/>
 <t-tabs v-model="tab" @change="activate"><t-tab-panel value="rules" label="提醒规则"/><t-tab-panel value="events" label="发送记录"/></t-tabs>
 <section v-if="tab==='rules'&&form" class="panel automation-panel"><h2>业务节点</h2><t-form label-align="top" @submit.prevent><div class="automation-grid"><t-form-item v-for="(label,key) in eventLabels" :key="key" :label="label"><t-switch v-model="form.rules[key]"/></t-form-item></div><t-divider/><h2>预警阈值</h2><div class="automation-grid"><t-form-item label="低分预警阈值（不含）"><t-input-number v-model="form.failedScore" :min="1" :max="100" :decimal-places="0"/></t-form-item><t-form-item label="连续两次下降，每次至少（分）"><t-input-number v-model="form.declineDelta" :min="1" :max="30" :decimal-places="0"/></t-form-item><t-form-item label="免测集中检查天数"><t-input-number v-model="form.exemptDays" :min="1" :max="90" :decimal-places="0"/></t-form-item><t-form-item label="同班同轮次至少申请人数"><t-input-number v-model="form.exemptMin" :min="2" :max="100" :decimal-places="0"/></t-form-item><t-form-item label="同时达到班级人数比例（%）"><t-input-number v-model="form.exemptPercent" :min="1" :max="100" :decimal-places="0"/></t-form-item></div><t-alert theme="info" message="连续下降比较最近三次已发布、已评分的普通成绩。免测集中仅提示核查，不改变审核结论。停用提醒后，该期间事件仍记录但不补发。"/><t-button style="margin-top:24px" :loading="busy" @click="save">保存规则</t-button></t-form></section>
 <section v-if="tab==='events'" class="panel"><t-table row-key="id" :data="events.data.value.items" :loading="events.loading.value" :columns="[{colKey:'created_at',title:'触发时间'},{colKey:'event_type',title:'业务节点'},{colKey:'status',title:'发送结果'},{colKey:'recipients',title:'送达账号数'},{colKey:'read_count',title:'已读账号数'}]"><template #created_at="{row}">{{new Date(row.created_at).toLocaleString('zh-CN')}}</template><template #event_type="{row}">{{eventLabels[row.event_type as keyof typeof eventLabels]}}</template><template #status="{row}"><t-tag :theme="row.status==='delivered'?'success':'warning'" variant="light">{{row.status==='delivered'?'已送达':row.status==='disabled'?'规则已停用':'无有效接收账号'}}</t-tag></template></t-table><t-pagination v-model:current="page" :page-size="20" :show-page-size="false" :total="events.data.value.total" @change="events.refresh"/></section>
</template>
<style scoped>.automation-panel{padding:24px;margin-top:20px}.automation-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:16px 24px}h2{font-size:16px;margin-bottom:20px}</style>
