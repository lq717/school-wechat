<script setup lang="ts">
import {onActivated,ref} from 'vue'
import type {College} from '../../../shared/colleges'
import {managementService as api} from '../services/management'
import {useResource,useMutation} from '../composables/resource'
import RefreshButton from '../components/RefreshButton.vue'
import ResourceError from '../components/ResourceError.vue'
defineOptions({name:'CollegesPage'})
defineEmits<{navigate:[value:string]}>()
const {data,loading,error,refresh}=useResource(()=>api.getColleges(),[] as College[])
const {busy,actionError,run}=useMutation()
const visible=ref(false),name=ref(''),target=ref<College|null>(null)
const columns=[{colKey:'name',title:'学院名称'},{colKey:'studentCount',title:'学生人数'},{colKey:'administratorCount',title:'学院管理账号数'},{colKey:'actions',title:'操作',width:120}]
function open(row?:College){target.value=row||null;name.value=row?.name||'';actionError.value='';visible.value=true}
async function save(){if(await run(()=>api.saveCollege({name:name.value,...(target.value?{id:target.value.id,version:target.value.version}:{})}))){visible.value=false;await refresh()}}
onActivated(refresh)
</script>
<template>
 <div class="page-heading"><div><h1>学院管理</h1><p class="subtitle">维护学院目录，用于学生归属、账号授权和预约场次设置</p></div><div class="actions"><RefreshButton :loading="loading" @click="refresh">刷新</RefreshButton><t-button @click="open()">新增学院</t-button></div></div>
 <ResourceError :error="error" @retry="refresh"/>
 <section class="panel"><t-table row-key="id" :data="data" :columns="columns" :loading="loading"><template #actions="{row}"><t-button variant="text" @click="open(row)">编辑</t-button></template></t-table></section>
 <t-dialog :visible="visible" :header="target?'编辑学院':'新增学院'" :confirm-loading="busy" :close-on-overlay-click="false" @close="!busy&&(visible=false)" @confirm="save"><t-alert v-if="actionError" theme="error" :message="actionError"/><t-form label-align="top"><t-form-item label="学院名称" required-mark><t-input v-model="name" :maxlength="60" placeholder="填写学院名称"/></t-form-item></t-form><p v-if="target" class="muted">修改名称会同步更新学生名单和学院账号归属，场次适用范围保持关联。</p></t-dialog>
</template>
