<script setup lang="ts">
import {onActivated,ref} from 'vue'
import {DateRangePicker as TDateRangePicker} from 'tdesign-vue-next'
import {accessLogsService} from '../services/access-logs'
import RefreshButton from '../components/RefreshButton.vue'
import {useResource} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
defineOptions({name:'AccessLogsPage'})
defineEmits<{navigate:[value:string]}>()
const page=ref(1),search=ref(''),result=ref(''),dates=ref<string[]>([])
const {data,loading,error,refresh}=useResource(()=>accessLogsService.getPage({page:page.value,pageSize:20,search:search.value,result:result.value,startDate:dates.value[0],endDate:dates.value[1]}),{items:[],total:0})
const labels:Record<string,string>={system:'系统管理员',school:'学校管理员',college:'学院管理员',student:'学生',staff:'现场人员'}
onActivated(refresh)
</script>
<template><div class="page-heading"><div><h1>访问日志</h1><p class="subtitle">记录账号访问、操作结果与越权拒绝，不记录请求正文及凭据</p></div><RefreshButton :loading="loading" @click="refresh">刷新</RefreshButton></div><ResourceError :error="error" @retry="refresh"/><section class="panel"><div class="toolbar"><t-input v-model="search" placeholder="搜索账号或接口名称" clearable @enter="page=1;refresh()"/><t-select v-model="result" clearable placeholder="全部结果" @change="page=1;refresh()"><t-option value="success" label="成功"/><t-option value="failure" label="失败 / 拒绝"/></t-select><TDateRangePicker v-model="dates" clearable @change="page=1;refresh()"/><t-button @click="page=1;refresh()">查询</t-button></div><t-table row-key="id" :data="data.items" :loading="loading" :columns="[{colKey:'occurred_at',title:'时间',width:190},{colKey:'actor_name',title:'账号',width:160},{colKey:'role',title:'身份',width:130},{colKey:'operation',title:'操作接口'},{colKey:'success',title:'结果',width:90},{colKey:'error_code',title:'失败原因',width:170}]"><template #occurred_at="{row}">{{new Date(row.occurred_at).toLocaleString('zh-CN',{hour12:false})}}</template><template #role="{row}">{{labels[row.role]||row.role}}</template><template #success="{row}"><t-tag :theme="row.success?'success':'danger'" variant="light">{{row.success?'成功':'失败'}}</t-tag></template><template #error_code="{row}">{{row.error_code==='FORBIDDEN'?'越权访问已拒绝':row.error_code||'—'}}</template></t-table><t-pagination v-model:current="page" :total="data.total" :page-size="20" :show-page-size="false" @change="refresh"/></section></template>
