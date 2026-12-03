<script setup lang="ts">
import {computed,onActivated,reactive,ref} from 'vue'
import {use} from 'echarts/core'
import {LineChart,BarChart,PieChart} from 'echarts/charts'
import {CanvasRenderer} from 'echarts/renderers'
import {GridComponent,TooltipComponent,LegendComponent,ToolboxComponent} from 'echarts/components'
import VChart from 'vue-echarts'
import {managementService as api} from '../services/management'
import {useResource} from '../composables/resource'
import ResourceError from '../components/ResourceError.vue'
import {access,schoolAccess} from '../services/auth'
import {useMutation} from '../composables/resource'
import {downloadXlsx} from '../utils/files'
import type {StatisticsQuery,StatisticsResult} from '../../../shared/statistics'
defineOptions({name:'StatisticsPage'})
const props=defineProps<{mode?:string}>()
defineEmits<{navigate:[value:string]}>()
use([PieChart,LineChart,BarChart,CanvasRenderer,GridComponent,TooltipComponent,LegendComponent,ToolboxComponent])
const query=reactive<StatisticsQuery>({group:props.mode==='history'?'year':schoolAccess.value?'college':'className',page:1,pageSize:20,...(props.mode==='single'?{itemCode:'vital'}:{})})
const applied=ref<StatisticsQuery>({...query})
const empty={name:'全部',count:0,scored:0,passed:0,excellent:0,passRate:null,excellentRate:null}
const {data,loading,error,refresh}=useResource(()=>api.getStatistics({...applied.value,page:query.page}),{years:[],summary:empty,groups:[],trend:[],weak:[]} as StatisticsResult)
const {data:colleges,error:collegeError,refresh:loadColleges}=useResource(()=>schoolAccess.value?api.getColleges():Promise.resolve([]),[] as import('../../../shared/colleges').College[])
const names:Record<string,string>={height:'身高',weight:'体重',vital:'肺活量',sprint:'50米跑',reach:'坐位体前屈',jump:'立定跳远',pullup:'引体向上',situp:'仰卧起坐',run800:'800米跑',run1000:'1000米跑'}
const trend=computed(()=>({tooltip:{trigger:'axis'},legend:{top:0,data:['合格率','优秀率']},toolbox:{feature:{saveAsImage:{title:'保存图片'}}},grid:{containLabel:true,left:12,right:24,top:52,bottom:32},xAxis:{type:'category',data:data.value.trend.map(r=>r.name)},yAxis:{type:'value',min:0,max:100,axisLabel:{formatter:'{value}%'}},series:[{name:'合格率',type:'line',symbolSize:8,data:data.value.trend.map(r=>r.passRate)},{name:'优秀率',type:'line',symbolSize:8,data:data.value.trend.map(r=>r.excellentRate)}]}))
const weak=computed(()=>({tooltip:{trigger:'axis'},grid:{containLabel:true,left:12,right:24,top:52,bottom:32},xAxis:{type:'value',max:100,axisLabel:{formatter:'{value}%'}},yAxis:{type:'category',inverse:true,data:data.value.weak.map(r=>names[r.name]||r.name)},series:[{name:'单项不及格率',type:'bar',data:data.value.weak.map(r=>r.rate),itemStyle:{color:'#e37318'}}]}))
const composition=computed(()=>({tooltip:{trigger:'item'},legend:{bottom:0},series:[{type:'pie',radius:['42%','68%'],center:['50%','44%'],data:[{name:'优秀',value:data.value.summary.excellent},{name:'合格（不含优秀）',value:data.value.summary.passed-data.value.summary.excellent},{name:'不合格',value:data.value.summary.scored-data.value.summary.passed},{name:'未计分',value:data.value.summary.count-data.value.summary.scored}]}]}))
const groupedChart=computed(()=>({tooltip:{trigger:'axis'},legend:{top:0},grid:{containLabel:true,left:20,right:24,top:52,bottom:35},xAxis:{type:'category',data:data.value.groups.map(r=>r.name),axisLabel:{rotate:20}},yAxis:{type:'value',min:0,max:100,axisLabel:{formatter:'{value}%'}},series:[{name:'合格率',type:'bar',data:data.value.groups.map(r=>r.passRate)},{name:'优秀率',type:'bar',data:data.value.groups.map(r=>r.excellentRate)}]}))
const columns=[{colKey:'name',title:'分组'},{colKey:'count',title:'成绩记录数'},{colKey:'scored',title:'有效计分数'},{colKey:'passed',title:'合格数'},{colKey:'excellent',title:'优秀数'},{colKey:'passRate',title:'合格率（%）'},{colKey:'excellentRate',title:'优秀率（%）'}]
const {busy,actionError,run}=useMutation()
const canExport=computed(()=>schoolAccess.value||access.value?.permissions.includes('reports.export'))
async function exportRows(){await run(async()=>{const rows=[];for(let page=1;;page++){const r=await api.getStatistics({...applied.value,page,pageSize:100},true);rows.push(...r.groups);if(rows.length>=(r.groupTotal||0)||!r.groups.length)break}await downloadXlsx('体测统计报表',[columns.map(c=>c.title),...rows.map(r=>[r.name,r.count,r.scored,r.passed,r.excellent,r.passRate,r.excellentRate])])})}
onActivated(()=>{void refresh();void loadColleges()})
</script>
<template>
 <div class="page-heading"><div><h1>体测统计</h1><p class="subtitle">体测合格率、优秀率与薄弱项目分析</p></div><t-button v-if="canExport" :loading="busy" :disabled="loading || !!error || !data.groups.length" @click="exportRows">导出报表</t-button></div>
 <ResourceError :error="actionError"/><ResourceError :error="error" @retry="refresh"/><ResourceError :error="collegeError" @retry="loadColleges"/>
 <section class="panel"><div class="toolbar"><t-select v-if="props.mode==='single'" v-model="query.itemCode"><t-option v-for="(name,id) in names" v-show="!['height','weight'].includes(id)" :key="id" :value="id" :label="name"/></t-select>
 <t-select v-model="query.year" clearable placeholder="全部学年"><t-option v-for="year in data.years" :key="year" :value="year" :label="year+'—'+(year+1)"/></t-select>
 <t-select v-if="schoolAccess" v-model="query.college" clearable filterable placeholder="全部学院"><t-option v-for="college in colleges" :key="college.id" :value="college.name" :label="college.name"/></t-select>
 <t-tag v-if="!schoolAccess" theme="primary" variant="light">{{access?.college}}</t-tag><t-input v-model="query.className" clearable placeholder="完整班级名称"/><t-input v-model="query.major" clearable placeholder="专业名称"/><t-select v-model="query.grade" clearable placeholder="全部年级"><t-option v-for="n in 4" :key="n" :value="n" :label="'大'+['一','二','三','四'][n-1]"/></t-select>
 <t-select v-model="query.sex" clearable placeholder="全部性别"><t-option value="male" label="男"/><t-option value="female" label="女"/></t-select>
 <t-select v-model="query.group"><t-option value="year" label="按学年汇总"/><t-option v-if="schoolAccess" value="college" label="按学院汇总"/><t-option value="className" label="按班级汇总"/><t-option value="major" label="按专业汇总"/><t-option value="grade" label="按年级汇总"/><t-option value="sex" label="按性别汇总"/></t-select><t-button :loading="loading" @click="query.page=1;applied={...query};refresh()">查询</t-button></div>
 <t-descriptions :column="4"><t-descriptions-item label="成绩记录">{{data.summary.count}}</t-descriptions-item><t-descriptions-item label="未计分">{{data.summary.count-data.summary.scored}}</t-descriptions-item><t-descriptions-item label="合格率">{{data.summary.passRate===null?'—':data.summary.passRate+'%'}}</t-descriptions-item><t-descriptions-item label="优秀率">{{data.summary.excellentRate===null?'—':data.summary.excellentRate+'%'}}</t-descriptions-item></t-descriptions>
 </section>
 <div class="statistics-charts"><section class="panel"><h3>跨学年趋势</h3><p class="muted">按学院、年级、性别筛选；学年选择不截断历史趋势。</p><VChart v-if="data.trend.length" :option="trend" autoresize class="chart"/><t-empty v-else description="暂无已发布成绩"/></section><section class="panel"><h3>薄弱项目分布</h3><p class="muted">各项目不及格率，仅含已有得分的实测记录，学校核分优先。</p><VChart v-if="data.weak.length" :option="weak" autoresize class="chart"/><t-empty v-else description="暂无可统计单项"/></section></div>
 <div class="statistics-charts"><section class="panel"><h3>成绩构成</h3><VChart v-if="data.summary.count" :option="composition" autoresize class="chart"/><t-empty v-else description="暂无成绩"/></section><section class="panel"><h3>当前页分组合格率与优秀率</h3><VChart v-if="data.groups.length" :option="groupedChart" autoresize class="chart"/><t-empty v-else description="暂无分组数据"/></section></div>
 <section class="panel"><h3>分组统计报表</h3><t-table row-key="name" :data="data.groups" :columns="columns" :loading="loading"/><t-pagination v-model:current="query.page" :total="data.groupTotal||0" :page-size="20" :show-page-size="false" @change="refresh"/></section>
</template>
<style scoped>
.panel{padding:24px}.panel>.toolbar{padding:0;margin-bottom:20px}.statistics-charts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.chart{height:340px}h3{margin:0 0 12px}.toolbar{flex-wrap:wrap}.toolbar :deep(.t-select__wrap){min-width:140px;flex:1}@media(max-width:1000px){.statistics-charts{grid-template-columns:1fr}}
</style>
