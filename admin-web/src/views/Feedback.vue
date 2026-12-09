<script setup lang="ts">
import {refreshInbox} from '../services/inbox-indicators'
import {DateRangePicker as TDateRangePicker} from 'tdesign-vue-next'
import {onActivated,ref} from 'vue'
import {access,schoolAccess} from '../services/auth'
import {feedbackService as api} from '../services/feedback'
import {useResource,useMutation} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
import type {Feedback,FeedbackPage} from '../../../shared/feedback'
import {feedbackCategories} from '../../../shared/feedback'
defineOptions({name:'FeedbackPage'})
defineEmits<{navigate:[value:string]}>()
const dates=ref<string[]>([])
const page=ref(1),status=ref(''),category=ref(''),search=ref(''),college=ref(''),detail=ref<Feedback|null>(null),reply=ref('')
const {data,loading,error,refresh}=useResource<FeedbackPage>(()=>api.page({page:page.value,pageSize:20,status:status.value,category:category.value,search:search.value,college:college.value,startDate:dates.value[0],endDate:dates.value[1]}),{items:[],total:0})
const {busy,actionError,run}=useMutation()
const labels:Record<string,string>={pending:'待处理',processing:'处理中',resolved:'已办结'}
const categoryLabel=(value:string)=>feedbackCategories.find(c=>c.value===value)?.label||value
const time=(value:string|null)=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'—'
async function open(row:Feedback){await run(async()=>{detail.value=await api.detail(row.id);await refresh();await refreshInbox();reply.value=''})}
async function handle(status:string){if(!detail.value)return;if(await run(async()=>{if(status==='resolved'&&reply.value.trim().length<2)throw new Error('请填写至少2字的处理回复');detail.value=await api.handle(detail.value!,status,reply.value)}))await refresh()}
function filter(){page.value=1;void refresh()}
onActivated(refresh)
</script>
<template>
 <div class="page-heading"><div><h1>学生反馈</h1><p class="subtitle">处理学生预约、成绩和身份问题，回复后通知提交学生</p></div><t-button variant="outline" :loading="loading" @click="refresh">刷新</t-button></div>
 <ResourceError :error="error||(!detail?actionError:'')" @retry="refresh"/>
 <section class="panel"><div class="toolbar"><t-select v-model="status" @change="filter"><t-option value="" label="全部状态"/><t-option v-for="(label,key) in labels" :key="key" :value="key" :label="label"/></t-select><t-select v-model="category" @change="filter"><t-option value="" label="全部类型"/><t-option v-for="c in feedbackCategories" :key="c.value" :value="c.value" :label="c.label"/></t-select><t-input v-if="schoolAccess" v-model="college" placeholder="学院名称" clearable @enter="filter" @clear="filter"/><t-tag v-if="!schoolAccess" theme="primary" variant="light">{{access?.college||'本院'}}</t-tag><TDateRangePicker v-model="dates" clearable @change="filter"/><t-input v-model="search" placeholder="姓名、学号、问题描述" clearable @enter="filter" @clear="filter"/><t-button @click="filter">查询</t-button></div>
 <t-table row-key="id" :data="data.items" :loading="loading" :columns="[{colKey:'student',title:'学生',width:150},{colKey:'college',title:'学院',width:180,ellipsis:true},{colKey:'category',title:'问题类型',width:110},{colKey:'description',title:'问题描述',ellipsis:true},{colKey:'read',title:'阅读',width:90},{colKey:'status',title:'状态',width:100},{colKey:'createdAt',title:'提交时间',width:175},{colKey:'actions',title:'操作',width:100}]"><template #read="{row}"><t-tag :theme="row.isRead?'default':'danger'" variant="light">{{row.isRead?'已读':'未读'}}</t-tag></template><template #student="{row}">{{row.studentName}}<div class="muted">{{row.studentNo}}</div></template><template #category="{row}">{{categoryLabel(row.category)}}</template><template #status="{row}"><t-tag :theme="row.status==='resolved'?'success':row.status==='processing'?'primary':'warning'" variant="light">{{labels[row.status]}}</t-tag></template><template #createdAt="{row}">{{time(row.createdAt)}}</template><template #actions="{row}"><t-button variant="text" :disabled="busy" @click="open(row)">查看处理</t-button></template></t-table>
 <t-pagination v-model:current="page" :total="data.total" :page-size="20" :show-page-size="false" @change="refresh"/></section>
 <t-dialog placement="center" width="min(900px, calc(100vw - 48px))" :visible="!!detail" header="学生问题处理" :footer="false" :close-btn="!busy" :close-on-esc-keydown="!busy" :close-on-overlay-click="false" @close="!busy&&(detail=null)">
 <div v-if="detail" class="feedback-body"><t-alert v-if="actionError" theme="error" :message="actionError"/><t-descriptions :column="2"><t-descriptions-item label="姓名 / 学号">{{detail.studentName}} / {{detail.studentNo}}</t-descriptions-item><t-descriptions-item label="学院 / 班级">{{detail.college}} / {{detail.className}}</t-descriptions-item><t-descriptions-item label="问题类型">{{categoryLabel(detail.category)}}</t-descriptions-item><t-descriptions-item label="处理状态">{{labels[detail.status]}}</t-descriptions-item><t-descriptions-item label="提交时间">{{time(detail.createdAt)}}</t-descriptions-item></t-descriptions><h3>问题描述</h3><p class="feedback-text">{{detail.description}}</p><template v-if="detail.context"><h3>关联信息</h3><p class="feedback-text">{{detail.context}}</p></template>
 <template v-if="detail.status==='resolved'"><h3>处理回复</h3><p class="feedback-text">{{detail.reply}}</p><p class="muted">{{time(detail.repliedAt)}}</p></template>
 <template v-else><h3>处理回复</h3><t-textarea v-model="reply" :disabled="busy" :maxlength="2000" :autosize="{minRows:5,maxRows:10}" placeholder="填写处理结果，学生可查看此回复"/><div class="feedback-actions"><t-button v-if="detail.status==='pending'" variant="outline" :disabled="busy" @click="handle('processing')">开始处理</t-button><t-button :loading="busy" @click="handle('resolved')">回复并办结</t-button></div></template></div>
 </t-dialog>
</template>
<style scoped>
.feedback-body{max-height:calc(90vh - 140px);overflow-y:auto}.feedback-text{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.8}.feedback-actions{display:flex;justify-content:flex-end;gap:12px;margin-top:24px}
</style>
