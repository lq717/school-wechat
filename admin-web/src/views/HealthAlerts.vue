<script setup lang="ts">
import {onActivated,ref} from 'vue'
import {callCloud} from '../services/cloud-client'
import {useMutation} from '../composables/resource'
import {systemEventsService as api} from '../services/system-events'
import {notificationService} from '../services/notifications'
import {refreshInbox} from '../services/inbox-indicators'
import type {HealthAlert} from '../../../shared/system-events'
import {schoolAccess} from '../services/auth'
import {useResource} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
import RefreshButton from '../components/RefreshButton.vue'
defineOptions({name:'HealthAlertsPage'})
defineEmits<{navigate:[value:string]}>()
const page=ref(1),kind=ref(''),search=ref(''),college=ref(''),detail=ref<HealthAlert|null>(null)
const labels={failed:'低分预警',decline:'连续下降',exempt_cluster:'免测集中'}
const {data,loading,error,refresh}=useResource(()=>api.alerts({page:page.value,pageSize:20,kind:kind.value,search:search.value,college:college.value}),{items:[],total:0})
const followPage=ref(1),note=ref(''),status=ref('processing')
const follow=useResource(()=>callCloud<{latestId:string|null;total:number;items:{id:string;status:string;note:string;handler:string;created_at:string}[]}>('admin','getAlertFollowupPage',[{id:detail.value!.id,page:followPage.value,pageSize:20}]),{latestId:null,total:0,items:[]})
const {busy,actionError,run}=useMutation()
async function save(){if(!detail.value)return;if(await run(()=>callCloud('admin','addAlertFollowup',[{id:detail.value!.id,previousId:follow.data.value.latestId,status:status.value,note:note.value}]))){note.value='';followPage.value=1;await follow.refresh();await refresh()}}
onActivated(refresh)
async function open(row:HealthAlert){detail.value=row;note.value='';status.value='processing';followPage.value=1;await follow.refresh();if(row.notice_id)await notificationService.detail(row.notice_id).then(refreshInbox).catch(()=>{})}
</script>
<template><div class="page-heading"><div><h1>异常预警</h1><p class="subtitle">查看检测时发现的风险线索，结合学生实际情况核查处理</p></div><RefreshButton :loading="loading" @click="refresh">刷新</RefreshButton></div><ResourceError :error="error" @retry="refresh"/><section class="panel"><div class="toolbar"><t-select v-model="kind" clearable placeholder="全部预警类型"><t-option v-for="(label,key) in labels" :key="key" :value="key" :label="label"/></t-select><t-input v-if="schoolAccess" v-model="college" clearable placeholder="学院名称"/><t-input v-model="search" clearable placeholder="学生姓名或班级" @enter="page=1;refresh()"/><t-button @click="page=1;refresh()">查询</t-button></div><t-table row-key="id" :data="data.items" :loading="loading" :columns="[{colKey:'created_at',title:'检测时间',width:185},{colKey:'kind',title:'类型',width:130},{colKey:'college',title:'学院'},{colKey:'class_name',title:'班级'},{colKey:'title',title:'预警事项'},{colKey:'followup_status',title:'跟进状态'},{colKey:'actions',title:'操作',width:90}]"><template #created_at="{row}">{{new Date(row.created_at).toLocaleString('zh-CN')}}</template><template #kind="{row}"><t-tag theme="danger" variant="light">{{labels[row.kind as keyof typeof labels]}}</t-tag></template><template #followup_status="{row}"><t-tag :theme="row.followup_status==='resolved'?'success':'warning'" variant="light">{{row.followup_status==='resolved'?'已完成':row.followup_status==='processing'?'处理中':'待跟进'}}</t-tag></template><template #actions="{row}"><t-button variant="text" @click="open(row)">查看</t-button></template></t-table><t-pagination v-model:current="page" :total="data.total" :page-size="20" :show-page-size="false" @change="refresh"/></section><t-dialog :visible="!!detail" :header="detail?.title" placement="center" width="680px" :footer="false" @close="detail=null"><template v-if="detail"><p>{{detail.college}} · {{detail.class_name}}</p><p class="alert-body">{{detail.body}}</p><p class="muted">检测时间：{{new Date(detail.created_at).toLocaleString('zh-CN')}}。此记录保留检测时情况，成绩更正后请以最新成绩为准。</p><ResourceError :error="follow.error.value||actionError" @retry="follow.refresh"/><t-table row-key="id" :loading="follow.loading.value" :data="follow.data.value.items" :columns="[{colKey:'status',title:'状态'},{colKey:'note',title:'跟进记录'},{colKey:'handler',title:'处理人'},{colKey:'created_at',title:'时间'}]"><template #status="{row}">{{row.status==='resolved'?'已完成':'处理中'}}</template></t-table><t-pagination v-model:current="followPage" :total="follow.data.value.total" :page-size="20" :show-page-size="false" @change="follow.refresh"/><t-form label-align="top"><t-form-item label="处理状态"><t-radio-group v-model="status"><t-radio-button value="processing">处理中</t-radio-button><t-radio-button value="resolved">已完成</t-radio-button></t-radio-group></t-form-item><t-form-item label="联系情况与处理结果"><t-textarea v-model="note" :maxlength="2000"/></t-form-item></t-form><t-button :loading="busy" :disabled="follow.loading.value||!!follow.error.value" @click="save">保存跟进</t-button></template></t-dialog></template>
<style scoped>.alert-body{white-space:pre-wrap;line-height:1.9;margin:24px 0}</style>
