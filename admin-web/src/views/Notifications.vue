<script setup lang="ts">
import {refreshInbox} from '../services/inbox-indicators'
import {onActivated,onDeactivated,reactive,ref,computed,watch} from 'vue'
import {access,schoolAccess} from '../services/auth'
import {notificationService as api,type Receipt} from '../services/notifications'
import {managementService} from '../services/management'
import {noticeLabels,type Notice,type NoticeInput,type NoticePage,type NoticeTarget} from '../../../shared/notifications'
import type {College} from '../../../shared/colleges'
import {useResource,useMutation} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
defineOptions({name:'NotificationsPage'})
defineEmits<{navigate:[value:string]}>()
const box=ref('received')
const canManageSent=computed(()=>schoolAccess.value||!!access.value?.permissions.includes('reports.view'))
const manage=computed(()=>box.value==='sent'&&canManageSent.value)
const page=ref(1),size=ref(20)
const {data,loading,error,refresh}=useResource<NoticePage>(()=>api.list(page.value,size.value,manage.value),{items:[] as Notice[],total:0,unread:0})
const {busy,actionError,run}=useMutation()
const editing=ref(false),publishing=ref<Notice|null>(null),detail=ref<Notice|null>(null),receiptNotice=ref<Notice|null>(null)
const colleges=ref<College[]>([]),receiptPage=ref(1)
const receiptResource=useResource(()=>api.receipts(receiptNotice.value!.id,receiptPage.value,20),{items:[] as Receipt[],total:0})
const form=reactive<NoticeInput&{target:NoticeTarget}>({title:'',body:'',category:'arrangement',audience:'students',collegeIds:[],target:{mode:'all',academicYear:'',className:'',major:''}})
const columns=computed(()=>[{colKey:'title',title:'通知标题',minWidth:240,ellipsis:true},{colKey:'category',title:'类型',width:120},...(manage.value?[{colKey:'audience',title:'接收对象',width:150},{colKey:'status',title:'状态',width:110},{colKey:'receipt',title:'送达 / 已读',width:150}]:[{colKey:'read',title:'阅读状态',width:110}]),{colKey:'publishedAt',title:'发布时间',width:180},{colKey:'actions',title:'操作',width:190}])
const category=(value:Notice['category'])=>noticeLabels[value]
const time=(value:string|null)=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'—'
function target(notice:NoticeInput&{originCollege?:string|null}){
 if(notice.category==='feedback')return '提交该问题的学生'
 const scope=notice.originCollege||(notice.collegeIds.length?notice.collegeIds.map(id=>colleges.value.find(c=>c.id===id)?.name||access.value?.college||'指定学院').join('、'):'全部学院')
 return [scope,notice.target?.mode==='failed'?'最近已发布成绩未达标学生':notice.audience==='students'?'学生':'学院管理员',notice.target?.mode==='failed'?notice.target.academicYear:'',notice.target?.major,notice.target?.className].filter(Boolean).join(' · ')
}
async function activate(){await refresh();if(schoolAccess.value)await run(async()=>{colleges.value=await managementService.getColleges()})}
function edit(notice?:Notice){
 Object.assign(form,{id:notice?.id,version:notice?.version,title:notice?.title||'',body:notice?.body||'',category:notice?.category||'arrangement',audience:notice?.audience||'students',collegeIds:[...(notice?.collegeIds||[])],target:{mode:schoolAccess.value?(notice?.target?.mode||'all'):'failed',academicYear:notice?.target?.academicYear||'',className:notice?.target?.className||'',major:notice?.target?.major||''}})
 actionError.value='';editing.value=true
}
async function save(){if(!schoolAccess.value)form.target.mode='failed';if(await run(async()=>{if(!form.title.trim()||!form.body.trim())throw new Error('请填写通知标题和正文');await api.save({...form,collegeIds:[...form.collegeIds]})})){editing.value=false;await refresh()}}
const targetPage=ref(1)
const targetResource=useResource(()=>api.targets(publishing.value!.id,targetPage.value),{items:[] as {id:string;username:string}[],total:0})
async function preparePublish(row:Notice){publishing.value=row;targetPage.value=1;actionError.value='';await targetResource.refresh()}
async function publish(){if(!publishing.value)return;if(await run(()=>api.publish(publishing.value!))){publishing.value=null;await refresh()}}
async function open(notice:Notice){if(manage.value)detail.value=notice;else if(await run(async()=>{detail.value=await api.detail(notice.id)})){await refresh();await refreshInbox()}}
async function receipts(notice:Notice){receiptNotice.value=notice;receiptPage.value=1;await receiptResource.refresh()}
onActivated(activate)
watch(canManageSent,allowed=>{if(!allowed&&box.value==='sent'){box.value='received';page.value=1;void refresh()}})
onDeactivated(()=>{editing.value=false;publishing.value=null;detail.value=null;receiptNotice.value=null})
</script>
<template>
 <div class="page-heading"><div><h1>{{manage?(schoolAccess?'通知管理':'锻炼提醒'):'通知中心'}}</h1><p class="subtitle">{{manage?(schoolAccess?'发布体测安排与政策变更，查看送达及阅读进度':'向本院学生发送锻炼提醒，查看送达及阅读进度'):`查看通知与业务提醒 · ${data.unread||0} 条未读`}}</p></div><t-space><t-button variant="outline" :loading="loading" @click="refresh">刷新</t-button><t-button v-if="manage" @click="edit()">{{schoolAccess?'新建通知':'新建锻炼提醒'}}</t-button></t-space></div>
<t-radio-group v-model="box" style="margin-bottom:20px" @change="page=1;refresh()"><t-radio-button value="received">{{schoolAccess?'收到的消息':'学校来信'}}</t-radio-button><t-radio-button v-if="canManageSent" value="sent">{{schoolAccess?'通知发布':'已发送锻炼提醒'}}</t-radio-button></t-radio-group>
 <ResourceError :error="error||(!editing&&!publishing?actionError:'')" @retry="activate"/>
 <section class="panel">
  <t-table row-key="id" :data="data.items" :columns="columns" :loading="loading">
   <template #title="{row}"><t-link theme="primary" href="#" @click.prevent="open(row)">{{row.title}}</t-link></template>
   <template #category="{row}">{{category(row.category)}}</template>
   <template #audience="{row}"><t-tooltip :content="target(row)"><template v-if="row.category==='feedback'">提交学生</template><template v-else>{{row.audience==='students'?'学生':'学院管理员'}} · {{row.collegeIds.length?`${row.collegeIds.length} 个学院`:'全部学院'}}</template></t-tooltip></template>
   <template #status="{row}"><t-tag :theme="row.status==='draft'?'default':'success'" variant="light">{{row.status==='draft'?'草稿':'已发布'}}</t-tag></template>
   <template #receipt="{row}">{{row.status==='published'?`${row.recipients} / ${row.readCount}`:'—'}}</template>
   <template #read="{row}"><t-tag :theme="row.readAt?'default':'danger'" variant="light">{{row.readAt?'已读':'未读'}}</t-tag></template>
   <template #publishedAt="{row}">{{time(row.publishedAt)}}</template>
   <template #actions="{row}"><t-space v-if="manage&&row.status==='draft'"><t-button variant="text" @click="edit(row)">编辑</t-button><t-button variant="text" @click="preparePublish(row)">发布</t-button></t-space><t-button v-else-if="manage" variant="text" @click="receipts(row)">送达与阅读</t-button><t-button v-else variant="text" :disabled="busy" @click="open(row)">查看通知</t-button></template>
  </t-table>
  <t-pagination v-model:current="page" :total="data.total" :page-size="size" :show-page-size="false" @change="refresh"/>
 </section>
 <t-dialog placement="center" dialog-class-name="notification-dialog" :close-btn="!busy" :close-on-esc-keydown="!busy" :visible="editing" header="编辑通知" width="min(880px, calc(100vw - 48px))" :close-on-overlay-click="false" :confirm-btn="{content:'保存草稿',loading:busy}" :cancel-btn="{content:'取消',disabled:busy}" @confirm="save" @close="!busy&&(editing=false)">
  <t-alert v-if="actionError" theme="error" :message="actionError"/>
  <t-form label-align="top" class="notice-form" @submit.prevent>
   <t-form-item label="通知标题"><t-input v-model="form.title" :maxlength="100" show-limit-number placeholder="例如：2026 学年体测安排"/></t-form-item>
   <t-form-item v-if="schoolAccess" label="通知类型"><t-radio-group v-model="form.category"><t-radio-button value="arrangement">体测安排</t-radio-button><t-radio-button value="policy">政策变更</t-radio-button></t-radio-group></t-form-item>
   <t-form-item v-if="schoolAccess" label="接收对象"><t-radio-group v-model="form.audience"><t-radio-button value="students">学生小程序</t-radio-button><t-radio-button value="college_admin">学院管理后台</t-radio-button></t-radio-group></t-form-item>
   <t-form-item v-if="schoolAccess" label="学院范围"><t-select v-model="form.collegeIds" multiple filterable clearable placeholder="全部学院（可选择指定学院）"><t-option v-for="college in colleges" :key="college.id" :value="college.id" :label="college.name"/></t-select></t-form-item>
   <template v-if="!schoolAccess"><t-form-item label="发送范围"><t-tag theme="primary" variant="light">{{access?.college}} · 本院学生</t-tag></t-form-item><t-form-item label="接收学生"><t-tag theme="primary" variant="light">本院最近已发布成绩未达标学生（总分低于 60）</t-tag></t-form-item><t-form-item label="学年（未达标筛选）"><t-input v-model="form.target.academicYear" placeholder="例如2026—2027，留空按最近一次成绩"/></t-form-item><t-form-item label="班级（选填）"><t-input v-model="form.target.className" placeholder="填写完整班级名称"/></t-form-item><t-form-item label="专业（选填）"><t-input v-model="form.target.major" placeholder="填写名单登记的专业名称"/></t-form-item></template><t-form-item label="通知正文"><t-textarea v-model="form.body" :maxlength="10000" :autosize="{minRows:8,maxRows:16}" placeholder="填写时间、地点、安排或政策调整内容"/></t-form-item>
  </t-form>
 </t-dialog>
 <t-dialog placement="center" :visible="!!publishing" header="确认发布通知" :confirm-btn="{disabled:targetResource.loading.value||!!targetResource.error.value||targetResource.data.value.total===0}" :confirm-loading="busy" :close-on-overlay-click="false" @confirm="publish" @close="!busy&&(publishing=null)"><t-alert v-if="actionError" theme="error" :message="actionError"/><template v-if="publishing"><p>{{publishing.title}}</p><p>接收范围：{{target(publishing)}}</p><p>当前匹配 {{targetResource.data.value.total}} 个有效接收账号，实际发送以发布时名单为准。</p><ResourceError :error="targetResource.error.value" @retry="targetResource.refresh"/><t-table row-key="id" :data="targetResource.data.value.items" :loading="targetResource.loading.value" :columns="[{colKey:'username',title:'接收账号'}]"/><t-pagination v-model:current="targetPage" :total="targetResource.data.value.total" :page-size="20" :show-page-size="false" @change="targetResource.refresh"/><p>发布后通知会进入接收方消息列表，正文和接收范围将锁定。需要更正时请另发通知。</p></template></t-dialog>
 <t-dialog placement="center" dialog-class-name="notification-dialog" :close-btn="true" :visible="!!detail" :header="detail?.title||'通知详情'" width="min(880px, calc(100vw - 48px))" :footer="false" @close="detail=null"><template v-if="detail"><t-space><t-tag variant="light" theme="primary">{{category(detail.category)}}</t-tag><span>{{time(detail.publishedAt)}}</span></t-space><article class="notice-body">{{detail.body}}</article></template></t-dialog>
 <t-dialog placement="center" dialog-class-name="notification-dialog" :close-btn="true" :visible="!!receiptNotice" header="送达与阅读" width="min(960px, calc(100vw - 48px))" :footer="false" @close="receiptNotice=null"><p>{{receiptNotice?.title}}</p><p>送达表示通知已进入接收方消息列表；打开详情后记为已读。</p><ResourceError :error="receiptResource.error.value" @retry="receiptResource.refresh"/><t-table row-key="username" :loading="receiptResource.loading.value" :data="receiptResource.data.value.items" :columns="[{colKey:'username',title:'账号'},{colKey:'delivered_at',title:'送达时间'},{colKey:'read_at',title:'阅读时间'}]"><template #delivered_at="{row}">{{time(row.delivered_at)}}</template><template #read_at="{row}">{{row.read_at?time(row.read_at):'未读'}}</template></t-table><t-pagination v-model:current="receiptPage" :total="receiptResource.data.value.total" :page-size="20" :show-page-size="false" @change="receiptResource.refresh"/></t-dialog>
</template>
<style scoped>
:global(.notification-dialog .t-dialog__body) {max-height:calc(90vh - 160px);overflow-y:auto;overscroll-behavior:contain}
.notice-form {margin-top:20px}.notice-body {white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.9;margin-top:28px;color:var(--td-text-color-primary)}
</style>
