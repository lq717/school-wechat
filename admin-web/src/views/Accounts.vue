<script setup lang="ts">
import { onActivated, onDeactivated, reactive, ref } from 'vue'
import { managementService as api } from '../services/management'
import type { SchoolAccount } from '../../../shared/administration'
import { useResource, useMutation } from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
defineOptions({name:'AccountsPage'})
defineEmits<{navigate:[value:string]}>()
const page=ref(1),search=ref('')
const {data,loading,error,refresh}=useResource(()=>api.getAccounts({page:page.value,pageSize:20,search:search.value}),{items:[] as SchoolAccount[],total:0,page:1,pageSize:20})
const {busy,actionError,run}=useMutation()
const visible=ref(false),target=ref<SchoolAccount|null>(null),operation=ref('provision')
const form=reactive({username:'',password:'',studentNo:'',role:'',uid:''})
const columns=[{colKey:'username',title:'学校账号'},{colKey:'studentName',title:'学生'},{colKey:'uid',title:'平台 UID'},{colKey:'roles',title:'权限'},{colKey:'disabled',title:'状态'},{colKey:'actions',title:'操作',width:300}]
function open(action:string,row?:SchoolAccount){operation.value=action;target.value=row||null;Object.assign(form,{username:'',password:'',studentNo:'',role:'',uid:''});actionError.value='';visible.value=true}
function close(){if(!busy.value){visible.value=false;form.password=''}}
async function submit(){
 const row=target.value
 const success=await run(async()=>{
   if(operation.value==='provision'){
     const students=form.studentNo?(await api.getStudentPage({page:1,pageSize:100,search:form.studentNo})).items:[]
     const person=students.find(s=>s.studentNo===form.studentNo.trim())
     if(form.studentNo&&!person)throw new Error('学号未在学生名单中，请先导入名单')
     await api.provisionAccount({username:form.username,password:form.password,...(person?{studentId:person.id}:{}),...(form.role?{role:form.role}:{})})
   }
   else if(row&&operation.value==='link')await api.linkAccount(row.id,form.uid,row.version)
   else if(row&&operation.value==='reset')await api.resetPassword(row.id,form.password)
   else if(row)await api.setDisabled(row.id,!row.disabled,row.version)
 })
 form.password=''
 if(success){visible.value=false;await refresh()}
}
onActivated(refresh)
onDeactivated(()=>{visible.value=false;form.password=''})
</script>
<template>
 <div class="page-heading"><div><h1>账号管理</h1><p class="subtitle">预录学校账号，维护学生关联及管理权限</p></div><t-button @click="open('provision')">预录账号</t-button></div>
 <ResourceError :error="error" @retry="refresh" />
 <section class="panel"><div class="toolbar"><t-input v-model="search" placeholder="搜索账号、学号、姓名" @enter="page=1;refresh()"/><t-button @click="page=1;refresh()">查询</t-button></div>
 <t-table row-key="id" :data="data.items" :columns="columns" :loading="loading">
 <template #roles="{row}">{{row.roles.includes('super_administrator')?'超级管理员':row.roles.map((r:string)=>r==='administrator'?'学校管理员':'现场签到人员').join('、') || '学生'}}</template><template #disabled="{row}">{{row.disabled?'停用':'启用'}}</template>
 <template #actions="{row}"><t-button variant="text" @click="open('link',row)">关联 UID</t-button><t-button variant="text" @click="open('reset',row)">重置密码</t-button><t-button variant="text" @click="open('toggle',row)">{{row.disabled?'启用':'停用'}}</t-button></template></t-table>
 <t-pagination v-model:current="page" :total="data.total" :page-size="20" :show-page-size="false" @change="refresh"/>
 </section>
 <t-dialog :visible="visible" :header="operation==='provision'?'预录学校账号':operation==='link'?'关联平台 UID':operation==='reset'?'重置密码':'变更账号状态'" :confirm-loading="busy" :close-on-overlay-click="false" @close="close" @confirm="submit">
 <t-alert v-if="actionError" theme="error" :message="actionError"/>
 <t-form label-align="top">
 <template v-if="operation==='provision'"><t-form-item label="学校账号"><t-input v-model="form.username" placeholder="填写学校账号"/></t-form-item><t-form-item label="学生学号"><t-input v-model="form.studentNo" placeholder="填写学校预录学号，教师账号可留空"/></t-form-item><t-form-item label="管理权限"><t-select v-model="form.role"><t-option value="" label="学生账号"/><t-option value="checkin_staff" label="现场签到人员"/><t-option value="administrator" label="学校管理员"/></t-select></t-form-item></template>
 <t-form-item v-if="['provision','reset'].includes(operation)" label="新密码"><t-input v-model="form.password" type="password" autocomplete="new-password" placeholder="10至32位，至少包含三类字符"/></t-form-item>
 <t-form-item v-if="operation==='link'" label="已核验的平台 UID"><t-input v-model="form.uid"/></t-form-item>
 <p v-if="operation==='link'">关联不会改变账号启停状态；需要启用时请单独操作。</p>
 <p v-if="operation==='toggle'">确认{{target?.disabled?'启用':'停用'}}账号 {{target?.username}}？</p>
 </t-form></t-dialog>
</template>
