<script setup lang="ts">
import { onActivated } from 'vue'
import { managementService } from '../services/management'
import { useResource } from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
import RefreshButton from '../components/RefreshButton.vue'
defineOptions({name:'CollegeOverviewPage'})
defineEmits<{navigate:[value:string]}>()
const {data,loading,error,refresh}=useResource(()=>managementService.getCollegeOverview(),{college:'',students:null as number|null,reports:null as number|null,failed:null as number|null})
onActivated(refresh)
</script>
<template>
  <div class="page-heading"><div><h1>本院工作概览</h1><p class="subtitle">{{data.college}} · 本院学生体质健康状况</p></div><RefreshButton :loading="loading" @click="refresh">刷新</RefreshButton></div>
  <ResourceError :error="error" @retry="refresh"/>
  <section class="panel"><t-descriptions :column="3">
    <t-descriptions-item label="本院学生">{{data.students ?? '未授权'}}</t-descriptions-item>
    <t-descriptions-item label="已发布成绩记录">{{data.reports ?? '未授权'}}</t-descriptions-item>
    <t-descriptions-item label="不及格成绩记录">{{data.failed ?? '未授权'}}</t-descriptions-item>
  </t-descriptions><p class="muted">成绩按历次已发布记录统计；同一学生可能包含多条记录。</p></section>
</template>
