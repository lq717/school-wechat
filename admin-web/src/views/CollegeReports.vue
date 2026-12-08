<script setup lang="ts">
import { computed, onActivated, ref } from 'vue'
import { managementService } from '../services/management'
import { access } from '../services/auth'
import { useResource, useMutation } from '../composables/resource'
import { downloadCsv } from '../utils/files'
import ResourceError from '../components/ResourceError.vue'
import RefreshButton from '../components/RefreshButton.vue'
import ScoreDetail from '../components/ScoreDetail.vue'
import type { CollegeReportRow } from '../../../shared/administration'
defineOptions({name:'CollegeReportsPage'})
defineEmits<{navigate:[value:string]}>()
const page=ref(1),search=ref(''),year=ref(''),className=ref(''),selected=ref<CollegeReportRow|null>(null)
const query=(number:number)=>({page:number,pageSize:100,search:search.value,className:className.value,...(year.value?{academicYear:year.value}:{})})
const {data,loading,error,refresh}=useResource(()=>managementService.getCollegeReportPage({...query(page.value),pageSize:20}),{items:[] as CollegeReportRow[],total:0})
const {busy,actionError,run}=useMutation()
const classesOpen=ref(false),classPage=ref(1),classSearch=ref('')
const classes=useResource(()=>managementService.getCollegeClassPage({page:classPage.value,pageSize:20,search:classSearch.value}),{items:[] as {className:string;students:number}[],total:0})
function toggleClasses(){classesOpen.value=!classesOpen.value;if(classesOpen.value)void classes.refresh()}
function searchClasses(){classPage.value=1;void classes.refresh()}
function pickClass(value:string){className.value=value;searchRows()}

const canExport=computed(()=>access.value?.permissions.includes('reports.export'))
const columns=[{colKey:'student.studentNo',title:'学号'},{colKey:'student.name',title:'姓名'},{colKey:'student.className',title:'班级'},{colKey:'report.academicYear',title:'学年'},{colKey:'report.batch',title:'批次'},{colKey:'report.totalScore',title:'总分'},{colKey:'report.grade',title:'等级'},{colKey:'actions',title:'操作'}]
function searchRows(){page.value=1;void refresh()}
async function exportRows(){
  await run(async()=>{
    const all:CollegeReportRow[]=[]
    for(let number=1;;number++){
      const result=await managementService.getCollegeReportPage(query(number),true)
      all.push(...result.items)
      if(all.length>=result.total||!result.items.length)break
    }
    const codes=['height','weight','vital','sprint','reach','jump','pullup','situp','run800','run1000']
    const names=['身高','体重','肺活量','50米跑','坐位体前屈','立定跳远','引体向上','1分钟仰卧起坐','800米跑','1000米跑']
    downloadCsv((access.value?.college||'本院')+'体测成绩',[
      ['学号','姓名','学院','班级','性别','年级','学年','批次','测试日期','总分','等级',...names.flatMap(name=>[name+'原始值',name+'单位',name+'得分',name+'状态'])],
      ...all.map(({student:s,report:r})=>[s.studentNo,s.name,s.college,s.className,r.sex==='male'?'男':'女',r.collegeYear,r.academicYear,r.batch,r.date,r.totalScore,r.grade,
        ...codes.flatMap(code=>{const item=r.items.find(i=>i.id===code);return item?[item.value,item.unit,item.score,item.statusText]:['','','','']})]),
    ])
  })
}
onActivated(refresh)
</script>
<template>
  <div class="page-heading"><div><h1>本院体测成绩</h1><p class="subtitle">{{access?.college}} · 查询历次已发布成绩</p></div><t-button v-if="canExport" :loading="busy" @click="exportRows">导出筛选结果</t-button></div>
  <ResourceError :error="error || actionError" @retry="refresh"/>
  <section class="panel">
    <div class="toolbar"><t-button variant="outline" @click="toggleClasses">{{classesOpen?'收起本院班级':'查看本院班级'}}</t-button><t-tag v-if="className" closable @close="pickClass('')">{{className}}</t-tag></div>
    <div v-if="classesOpen">
      <ResourceError :error="classes.error.value" @retry="classes.refresh"/>
      <div class="toolbar"><t-input v-model="classSearch" clearable placeholder="搜索本院班级" @enter="searchClasses"/><t-button @click="searchClasses">查询班级</t-button></div>
      <t-table row-key="className" :data="classes.data.value.items" :loading="classes.loading.value" :columns="[{colKey:'className',title:'班级'},{colKey:'students',title:'学生人数'},{colKey:'action',title:'操作'}]"><template #action="{row}"><t-button variant="text" @click="pickClass(row.className)">查看成绩</t-button></template></t-table>
      <t-pagination v-model:current="classPage" :total="classes.data.value.total" :page-size="20" :show-page-size="false" @change="classes.refresh"/>
    </div>
    <div class="toolbar"><t-input v-model="className" clearable placeholder="班级（完整名称）" @enter="searchRows" @clear="searchRows"/><t-input v-model="search" placeholder="搜索学号、姓名或班级" @enter="searchRows"/><t-input v-model="year" placeholder="学年，如2026—2027" @enter="searchRows"/><t-button @click="searchRows">查询</t-button><RefreshButton :loading="loading" @click="refresh">刷新</RefreshButton></div>
    <t-table row-key="report.id" :data="data.items" :columns="columns" :loading="loading"><template #actions="{row}"><t-button variant="text" @click="selected=row">查看单项</t-button></template></t-table>
    <t-pagination v-model:current="page" :total="data.total" :page-size="20" :show-page-size="false" @change="refresh"/>
  </section>
  <ScoreDetail :visible="!!selected" :record="selected" @update:visible="value=>{if(!value)selected=null}"/>
</template>
