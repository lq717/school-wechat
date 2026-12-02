<script setup lang="ts">
import {computed,onActivated,reactive} from 'vue'
import {use} from 'echarts/core'
import {LineChart,BarChart} from 'echarts/charts'
import {CanvasRenderer} from 'echarts/renderers'
import {GridComponent,TooltipComponent,LegendComponent,ToolboxComponent} from 'echarts/components'
import VChart from 'vue-echarts'
import {managementService as api} from '../services/management'
import {useResource} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
import {downloadCsv} from '../utils/files'
import type {StatisticsQuery,StatisticsResult} from '../../../shared/statistics'
defineOptions({name:'StatisticsPage'})
defineEmits<{navigate:[value:string]}>()
use([LineChart,BarChart,CanvasRenderer,GridComponent,TooltipComponent,LegendComponent,ToolboxComponent])
const query=reactive<StatisticsQuery>({group:'college'})
const empty={name:'全部',count:0,scored:0,passed:0,excellent:0,passRate:null,excellentRate:null}
const {data,loading,error,refresh}=useResource(()=>api.getStatistics({...query}),{years:[],summary:empty,groups:[],trend:[],weak:[]} as StatisticsResult)
const {data:colleges,error:collegeError,refresh:loadColleges}=useResource(()=>api.getColleges(),[] as import('../../../shared/colleges').College[])
const names:Record<string,string>={height:'身高',weight:'体重',vital:'肺活量',sprint:'50米跑',reach:'坐位体前屈',jump:'立定跳远',pullup:'引体向上',situp:'仰卧起坐',run800:'800米跑',run1000:'1000米跑'}
const trend=computed(()=>({tooltip:{trigger:'axis'},legend:{data:['合格率','优秀率']},toolbox:{feature:{saveAsImage:{title:'保存图片'}}},grid:{containLabel:true,left:20,right:30,bottom:20},xAxis:{type:'category',data:data.value.trend.map(r=>r.name)},yAxis:{type:'value',min:0,max:100,axisLabel:{formatter:'{value}%'}},series:[{name:'合格率',type:'line',data:data.value.trend.map(r=>r.passRate)},{name:'优秀率',type:'line',data:data.value.trend.map(r=>r.excellentRate)}]}))
const weak=computed(()=>({tooltip:{trigger:'axis'},grid:{containLabel:true,left:20,right:30,bottom:20},xAxis:{type:'value',max:100,axisLabel:{formatter:'{value}%'}},yAxis:{type:'category',inverse:true,data:data.value.weak.map(r=>names[r.name]||r.name)},series:[{name:'单项不及格率',type:'bar',data:data.value.weak.map(r=>r.rate),itemStyle:{color:'#e37318'}}]}))
const columns=[{colKey:'name',title:'分组'},{colKey:'count',title:'成绩记录数'},{colKey:'scored',title:'有效计分数'},{colKey:'passed',title:'合格数'},{colKey:'excellent',title:'优秀数'},{colKey:'passRate',title:'合格率（%）'},{colKey:'excellentRate',title:'优秀率（%）'}]
function exportRows(){downloadCsv('体测统计报表',[columns.map(c=>c.title),...data.value.groups.map(r=>[r.name,r.count,r.scored,r.passed,r.excellent,r.passRate,r.excellentRate])])}
onActivated(()=>{void refresh();void loadColleges()})
</script>
<template>
 <div class="page-heading"><div><h1>体测统计</h1><p class="subtitle">体测合格率、优秀率与薄弱项目分析</p></div><t-button :disabled="loading || !!error || !data.groups.length" @click="exportRows">导出报表</t-button></div>
 <ResourceError :error="error" @retry="refresh"/><ResourceError :error="collegeError" @retry="loadColleges"/>
 <section class="panel"><div class="toolbar">
 <t-select v-model="query.year" clearable placeholder="全部学年"><t-option v-for="year in data.years" :key="year" :value="year" :label="year+'—'+(year+1)"/></t-select>
 <t-select v-model="query.college" clearable filterable placeholder="全部学院"><t-option v-for="college in colleges" :key="college.id" :value="college.name" :label="college.name"/></t-select>
 <t-select v-model="query.grade" clearable placeholder="全部年级"><t-option v-for="n in 4" :key="n" :value="n" :label="'大'+['一','二','三','四'][n-1]"/></t-select>
 <t-select v-model="query.sex" clearable placeholder="全部性别"><t-option value="male" label="男"/><t-option value="female" label="女"/></t-select>
 <t-select v-model="query.group"><t-option value="college" label="按学院汇总"/><t-option value="grade" label="按年级汇总"/><t-option value="sex" label="按性别汇总"/></t-select><t-button :loading="loading" @click="refresh">查询</t-button></div>
 <p class="muted">每名学生每学年取最近一次已发布成绩。合格≥60分，优秀≥90分，比例分母为有效计分数；未计分记录单独列出。学院按当前归属，性别和年级按测试时记录。</p>
 <t-descriptions :column="4"><t-descriptions-item label="成绩记录">{{data.summary.count}}</t-descriptions-item><t-descriptions-item label="未计分">{{data.summary.count-data.summary.scored}}</t-descriptions-item><t-descriptions-item label="合格率">{{data.summary.passRate===null?'—':data.summary.passRate+'%'}}</t-descriptions-item><t-descriptions-item label="优秀率">{{data.summary.excellentRate===null?'—':data.summary.excellentRate+'%'}}</t-descriptions-item></t-descriptions>
 </section>
 <div class="statistics-charts"><section class="panel"><h3>跨学年趋势</h3><p class="muted">按学院、年级、性别筛选；学年选择不截断历史趋势。</p><VChart v-if="data.trend.length" :option="trend" autoresize class="chart"/><t-empty v-else description="暂无已发布成绩"/></section><section class="panel"><h3>薄弱项目分布</h3><p class="muted">各项目不及格率，仅含已有得分的实测记录，学校核分优先。</p><VChart v-if="data.weak.length" :option="weak" autoresize class="chart"/><t-empty v-else description="暂无可统计单项"/></section></div>
 <section class="panel"><h3>分组统计报表</h3><t-table row-key="name" :data="data.groups" :columns="columns" :loading="loading"/><p class="muted">专业维度待补充独立专业资料后开放，不从班级名称推断。</p></section>
</template>
<style scoped>
.statistics-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.chart{height:340px}h3{margin:0 0 12px}.toolbar{flex-wrap:wrap}.toolbar :deep(.t-select__wrap){min-width:140px;flex:1}@media(max-width:1000px){.statistics-charts{grid-template-columns:1fr}}
</style>
