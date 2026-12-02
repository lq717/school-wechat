<script setup lang="ts">
// 开发环境按用户要求载入本地样例；生产环境不载入样例，不连接新统计接口。
import {computed,reactive,ref,onMounted,watch,onUnmounted,onDeactivated} from 'vue'
import ReportTrend from '../components/ReportTrend.vue'
import ResourceError from '../components/ResourceError.vue'
import {useResource} from '../composables/resource'
import {getReportPage,type StudentReportRow} from '../reports/student-page'
import {use} from 'echarts/core'
import {BarChart,LineChart,PieChart,HeatmapChart,RadarChart,BoxplotChart} from 'echarts/charts'
import {CanvasRenderer} from 'echarts/renderers'
import {GridComponent,TooltipComponent,GraphicComponent,LegendComponent,VisualMapComponent,ToolboxComponent} from 'echarts/components'
import {leadershipCharts} from '../reports/leadership-charts'
import VChart from 'vue-echarts'
import {projects,sheets,columns} from '../reports/report-layout'
import {exportReportTemplate} from '../reports/export-template'
defineOptions({name:'StatisticsPage'})
defineEmits<{navigate:[value:string]}>()
use([BarChart,LineChart,PieChart,HeatmapChart,RadarChart,BoxplotChart,CanvasRenderer,GridComponent,TooltipComponent,GraphicComponent,LegendComponent,VisualMapComponent,ToolboxComponent])
const tab=ref('summary'),item=ref('vital'),comparison=ref('grade'),metric=ref('pass'),exporting=ref(false),busy=ref(false),exportError=ref('')
const selected=ref(['summary','items','distribution','history'])
const sample=ref<Awaited<ReturnType<typeof import('../../../tests/fixtures/report-preview').createReportPreview>>|null>(null)
onMounted(async()=>{if(import.meta.env.DEV)sample.value=(await import('../../../tests/fixtures/report-preview.ts')).createReportPreview()})
const studentPage=ref(1),studentSearch=ref(''),abnormal=ref(false)
const {data:studentData,loading:studentLoading,error:studentError,refresh:refreshStudents}=useResource(()=>getReportPage({tab:tab.value,item:item.value,page:studentPage.value,pageSize:20,search:studentSearch.value,abnormal:abnormal.value}),{items:[] as StudentReportRow[],total:0})
const studentPagination=computed(()=>({current:studentPage.value,pageSize:20,total:studentData.value.total,showPageSize:false}))
let studentTimer:ReturnType<typeof setTimeout>|undefined
function stopStudentTimer(){clearTimeout(studentTimer)}
watch([studentSearch,abnormal,tab,item],()=>{studentPage.value=1})
watch([tab,item,sample,studentPage,studentSearch,abnormal],()=>{stopStudentTimer();if(sample.value)studentTimer=setTimeout(()=>{void refreshStudents()},200)},{flush:'post'})
onUnmounted(stopStudentTimer)
onDeactivated(stopStudentTimer)
function changeStudentPage(value:{current:number}){studentPage.value=value.current}
const previewRows=computed(()=>studentData.value.items)
const visuals=computed(()=>leadershipCharts(sample.value?.visual||null,item.value))
const briefs=computed(()=>{
 if(!sample.value)return []
 const d=sample.value.visual,total=d.counts.reduce((a,b)=>a+b,0),fail=d.levels.reduce((sum,row)=>sum+row[3],0)
 const lowest=d.colleges.map((name,index)=>({name,rate:100*(d.counts[index]-d.levels[index][3])/d.counts[index]})).sort((a,b)=>a.rate-b.rate)[0]
 const weak=d.projects.map((name,index)=>({name,rate:d.failures.reduce((sum,row,college)=>sum+row[index]*d.counts[college],0)/total})).sort((a,b)=>b.rate-a.rate)[0]
 return [{title:'总体表现',text:`${total.toLocaleString()} 人有效计分，${fail} 人不及格，合格率 ${((total-fail)/total*100).toFixed(1)}%。`},{title:'学院关注',text:`${lowest.name}合格率 ${lowest.rate.toFixed(1)}%，可结合样本量和项目分布进一步查看。`},{title:'单项关注',text:`男生大一评分组：${weak.name}不及格率 ${weak.rate.toFixed(1)}%，在所列项目中最高。`}]
})
const singleValues=computed(()=>sample.value?.single(item.value)||['—','—','—','—','—','—'])
const scope=reactive({years:[2026],college:'',major:'',grade:'all',sex:'all',batch:''})
const applied=ref('2026—2027 · 全校 · 全部年级 · 全部性别')
const chosen=computed(()=>projects.find(p=>p.id===item.value)!)
const sexText=computed(()=>scope.sex==='male'?'男':scope.sex==='female'?'女':'全部性别')
function apply(){applied.value=scope.years.map(y=>y+'—'+(y+1)).join('、')+' · '+(scope.college||'全校')+' · '+(scope.grade==='all'?'全部年级':scope.grade)+' · '+sexText.value}
function emptyChart(labels:string[],line=false){return {animation:false,grid:{left:45,right:25,top:25,bottom:40,containLabel:true},xAxis:{type:'category',data:labels,axisLabel:{color:'#8590a2'}},yAxis:{type:'value',axisLabel:{color:'#8590a2'},splitLine:{lineStyle:{color:'#e9edf3'}}},series:[{type:line?'line':'bar',data:sample.value?(line?sample.value.history(metric.value,item.value,comparison.value):labels.length===6?sample.value.distribution:[100,400,250,250]):[]}],tooltip:{trigger:'axis'},graphic:[{type:'text',left:'center',top:'45%',style:{text:sample.value?'':'暂无统计结果',fill:'#8993a4',fontSize:14}}]}}
const overviewChart=computed(()=>emptyChart(['0–59','60–69','70–79','80–89','90–100','100以上']))
const itemChart=computed(()=>emptyChart(['height','weight'].includes(item.value)?[]:['不及格','及格','良好','优秀']))
const trendYears=[2022,2023,2024,2025,2026].map(y=>y+'—'+(y+1))
const trendUnit=computed(()=>metric.value==='raw'?chosen.value.unit:metric.value==='score'?'分':'%')
const trendTitle=computed(()=>chosen.value.name+' · '+({pass:'合格率',excellent:'优秀率',score:'平均得分',raw:'原始值均值'}[metric.value]||''))
const trendValues=computed(()=>sample.value?.history(metric.value,item.value,comparison.value)||[])
watch(item,()=>{if(['height','weight'].includes(item.value))metric.value='raw'})
const activeColumns=computed(()=>{
 const source=sheets.find(s=>s.id===(tab.value==='single'?'items':tab.value==='history'?'history':tab.value==='details'?'students':'summary'))!
 return columns(source.headers)
})
const participation=['应测人数','实际参测','有效计分','缺测人数','免测人数','待核分人数']
const performance=['总分均值','总分中位数','总分标准差','合格率','优秀率','参测覆盖率']
async function download(){if(!selected.value.length)return;busy.value=true;exportError.value='';try{await exportReportTemplate(selected.value,{'学年':scope.years.map(y=>y+'—'+(y+1)).join('、'),'学院':scope.college||'全部','专业':scope.major||'全部','年级':scope.grade==='all'?'全部年级':scope.grade,'性别':sexText.value,'批次':scope.batch||'全部','比较口径':comparison.value==='grade'?'同年级横向比较':'同届学生跟踪'})}catch(error){exportError.value=error instanceof Error?error.message:'下载失败，请重试'}finally{busy.value=false}}
</script>
<template>
 <div class="page-heading"><div><h1>体测统计报表</h1><p class="subtitle">从总体表现到单项能力，查看年度结果与长期变化</p></div><t-button @click="exporting=true">Excel 工作簿</t-button></div>
 <section class="panel report-scope">
  <div class="section-title"><h3>统计范围</h3><t-tag variant="light" theme="default">体测统计</t-tag></div>
  <t-form label-align="top" class="scope-grid">
   <t-form-item label="统计学年"><t-select v-model="scope.years" multiple placeholder="选择一个或多个学年"><t-option v-for="year in [2022,2023,2024,2025,2026]" :key="year" :value="year" :label="year+'—'+(year+1)"/></t-select></t-form-item>
   <t-form-item label="学院"><t-input v-model="scope.college" clearable placeholder="全部学院"/></t-form-item>
   <t-form-item label="专业"><t-input v-model="scope.major" clearable placeholder="全部专业"/></t-form-item>
   <t-form-item label="测试时年级"><t-select v-model="scope.grade"><t-option value="all" label="全部年级"/><t-option v-for="name in ['大一','大二','大三','大四']" :key="name" :value="name" :label="name"/></t-select></t-form-item>
   <t-form-item label="性别"><t-select v-model="scope.sex"><t-option value="all" label="全部性别"/><t-option value="male" label="男"/><t-option value="female" label="女"/></t-select></t-form-item>
   <t-form-item label="测试批次"><t-input v-model="scope.batch" clearable placeholder="全部已发布批次"/></t-form-item>
  </t-form>
  <div class="scope-bottom"><span>{{applied}}</span><t-button variant="outline" :disabled="!scope.years.length" @click="apply">应用范围</t-button></div>
 </section>
 <t-tabs v-model="tab" class="report-tabs"><t-tab-panel value="summary" label="总体报表"/><t-tab-panel value="single" label="单项分析"/><t-tab-panel value="history" label="历年对比"/><t-tab-panel value="details" label="学生明细"/></t-tabs>
 <template v-if="tab==='summary'">
  <div class="brief-grid"><t-card v-for="brief in briefs" :key="brief.title" :title="brief.title" :bordered="false"><span>{{brief.text}}</span></t-card></div>
  <section class="panel"><div class="section-title"><h3>参测与计分情况</h3><span class="muted">先看样本，再看成绩</span></div><div class="metric-grid"><div v-for="(label,index) in participation" :key="label" class="metric"><span>{{label}}</span><strong>{{sample?.participation[index] ?? '—'}}<small>人</small></strong></div></div></section>
  <section class="panel"><div class="section-title"><h3>总体成绩</h3><t-select class="compact-select" default-value="college"><t-option value="college" label="按学院汇总"/><t-option value="major" label="按专业汇总"/><t-option value="grade" label="按年级汇总"/><t-option value="sex" label="按性别汇总"/></t-select></div><div class="metric-grid"><div v-for="(label,index) in performance" :key="label" class="metric"><span>{{label}}</span><strong>{{sample?.performance[index] ?? '—'}}</strong></div></div></section>
  <div class="chart-grid"><section class="panel"><h3>总分区间分布</h3><p class="muted">查看成绩集中区间，附加分超过100分单列</p><VChart :option="overviewChart" autoresize class="report-chart"/></section><section class="panel"><h3>等级构成</h3><p class="muted">优秀、良好、及格、不及格；未计分不混入等级比例</p><VChart :option="visuals.donut" autoresize class="report-chart"/></section></div>
  <div class="chart-grid"><section class="panel"><h3>学院成绩构成</h3><p class="muted">同时看等级构成与样本人数，悬停查看每个学院</p><VChart :option="visuals.college" autoresize class="report-chart"/></section><section class="panel"><h3>薄弱项目排行</h3><p class="muted">男生大一评分组 · 不及格率越高越需关注</p><VChart :option="visuals.ranking" autoresize class="report-chart"/></section></div>
  <section class="panel"><h3>薄弱项目定位</h3><p class="muted">男生大一评分组 · 学院 × 测试项目，颜色越深表示不及格率越高</p><VChart :option="visuals.heatmap" autoresize class="report-chart heatmap-chart"/></section>
 </template>
 <template v-if="tab==='single'">
  <section class="panel"><div class="section-title"><div><h3>单项能力分析</h3><p class="muted">原始值与得分分别统计，不混合性别、年级与计量单位</p></div><t-select v-model="item" class="compact-select" filterable><t-option v-for="project in projects.filter(p=>p.id!=='total')" :key="project.id" :value="project.id" :label="project.name"/></t-select></div>
   <div class="project-heading"><strong>{{chosen.name}}</strong><t-tag variant="light">原始值单位：{{chosen.unit}}</t-tag><t-tag variant="light">测试时性别 / 年级分组</t-tag></div>
   <div class="metric-grid"><div v-for="(label,index) in ['实测人数','原始值均值','中位数','P25 / P75','原始值标准差','平均得分']" :key="label" class="metric"><span>{{label}}</span><strong>{{singleValues[index]}}</strong></div></div>
  </section>
  <div class="chart-grid"><section class="panel"><h3>单项等级分布</h3><p class="muted">{{['height','weight'].includes(item)?'身高和体重不单独评定合格率，展示原始值分布':'按对应评分组评定，缺测和免测另行统计'}}</p><VChart :option="itemChart" autoresize class="report-chart"/></section><section class="panel"><h3>分组对照</h3><p class="muted">支持学院、专业和年级对照，优先定位薄弱人群</p><t-table row-key="id" :data="sample?.comparison(item,studentPage,20) || []" :pagination="studentPagination" @page-change="changeStudentPage" :columns="columns(['分组','样本数','原始值均值','平均得分','合格率','优秀率'])" empty="暂无已生成的单项对照"/></section></div>
  <div class="chart-grid"><section class="panel"><h3>能力结构对照</h3><p class="muted">男生大一评分组 · 使用单项得分，统一0–100分，不比较原始值单位</p><VChart :option="visuals.radar" autoresize class="report-chart radar-chart"/></section><section class="panel"><h3>{{chosen.name}}原始值分布</h3><p class="muted">男生大一评分组 · 单位：{{chosen.unit}}，箱线图展示最小值、P25、中位数、P75、最大值</p><VChart :option="visuals.boxes" autoresize class="report-chart"/></section></div>
 </template>
 <template v-if="tab==='history'">
  <section class="panel"><div class="section-title"><h3>历年变化</h3><div class="history-controls"><t-select v-model="item" class="compact-select"><t-option v-for="project in projects" :key="project.id" :value="project.id" :label="project.name"/></t-select><t-select v-model="metric" class="compact-select"><t-option value="pass" label="合格率" :disabled="['height','weight'].includes(item)"/><t-option value="excellent" label="优秀率" :disabled="['height','weight'].includes(item)"/><t-option value="score" label="平均得分" :disabled="['height','weight'].includes(item)"/><t-option value="raw" label="原始值均值"/></t-select></div></div>
   <t-radio-group v-model="comparison" variant="default-filled"><t-radio-button value="grade">同年级横向比较</t-radio-button><t-radio-button value="cohort">同届学生跟踪</t-radio-button></t-radio-group>
   <p class="muted">{{comparison==='grade'?'比较不同学年相同年级的表现，样本不一定是同一批学生。':'以同一入学年份学生持续跟踪；需明确入学年份与样本纳入规则。'}}</p>
   <ReportTrend :values="trendValues" :years="trendYears" :title="trendTitle" :unit="trendUnit" :percent="['pass','excellent'].includes(metric)"/>
  </section>
  <div class="chart-grid"><section class="panel"><h3>合格与优秀的变化</h3><p class="muted">全校历年总分 · 统一比例坐标轴，避免夸大波动</p><VChart :option="visuals.trend" autoresize class="report-chart"/></section><section class="panel"><h3>历年等级与样本量</h3><p class="muted">按年展示有效计分人数，帮助判断比例变化是否伴随样本变化</p><VChart :option="visuals.yearly" autoresize class="report-chart"/></section></div>
 </template>
 <section v-if="tab==='details'" class="panel"><div class="section-title"><div><h3>个人历年成绩明细</h3><p class="muted">单人单学年/批次一行，各单项保留原始值、单位、得分和状态</p></div><t-input v-model="studentSearch" clearable placeholder="搜索学号或姓名" class="compact-select"/></div><t-checkbox v-model="abnormal">仅显示不及格或缺测记录</t-checkbox></section>
 <section class="panel detail-table"><div class="section-title"><div><h3>{{tab==='single'?'单项统计明细':tab==='history'?'逐年指标与同比':tab==='details'?'学生成绩明细':'分组汇总报表'}}</h3><p class="muted">{{tab==='history'?'同时保留样本量、标准版本和同比变化，避免只看曲线':'完整栏目支持横向查看，Excel 中按工作表分别展开'}}</p></div><t-button variant="text" @click="exporting=true">选择导出内容</t-button></div><ResourceError :error="studentError" @retry="refreshStudents"/><t-table row-key="id" :pagination="studentPagination" :loading="studentLoading" @page-change="changeStudentPage" :data="previewRows" :columns="activeColumns" empty="暂无已生成报表" :max-height="480"/></section>

 <t-dialog :visible="exporting" header="Excel 工作簿" width="620px" :confirm-btn="{content:'下载 XLSX 模板',disabled:!selected.length,loading:busy}" :close-on-overlay-click="false" @close="!busy&&(exporting=false)" @confirm="download">
  <p>一个文件，多张工作表。当前可下载范围说明与完整表头模板，尚无成绩数据。</p><t-alert v-if="exportError" theme="error" :message="exportError"/>
  <t-checkbox-group v-model="selected" class="sheet-options"><t-checkbox v-for="sheet in sheets" :key="sheet.id" :value="sheet.id">{{sheet.name}}<span class="muted"> · {{sheet.headers.length}} 列</span></t-checkbox></t-checkbox-group>
  <p class="muted">统计说明始终保留。学生明细需单独勾选；学号保留文本格式，冻结首行，支持自动筛选。</p>
 </t-dialog>
</template>
<style scoped>
.heatmap-chart{height:350px}.radar-chart{height:360px}.panel{padding:24px}.report-tabs{border-radius:8px;overflow:hidden}
h3{margin:0;font-size:16px;color:var(--td-text-color-primary)}.section-title{display:flex;justify-content:space-between;align-items:center;gap:20px;margin-bottom:20px}.section-title p{margin:5px 0 0}.scope-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 24px}.scope-bottom{display:flex;align-items:center;justify-content:space-between;gap:16px;border-top:1px solid var(--td-component-stroke);padding-top:16px;color:var(--td-text-color-secondary)}.report-tabs{margin-bottom:24px}.metric-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:16px}.metric{padding:6px 16px;border-left:1px solid var(--td-component-stroke)}.metric:first-child{border:0}.metric span{display:block;color:var(--td-text-color-secondary);font-size:13px}.metric strong{display:block;margin-top:12px;font-size:28px;font-weight:600;color:var(--td-text-color-primary)}.metric small{font-size:12px;font-weight:400;margin-left:8px;color:var(--td-text-color-secondary)}.chart-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}.report-chart{height:290px}.history-chart{height:340px}.compact-select{width:210px;max-width:100%}.history-controls,.project-heading{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.project-heading{padding-bottom:22px}.project-heading strong{font-size:22px}.sheet-options{display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:20px 0}.detail-table{overflow:hidden}@media(max-width:1100px){.metric-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.scope-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.chart-grid{grid-template-columns:1fr}}@media(max-width:700px){.scope-grid{grid-template-columns:1fr}.section-title{align-items:flex-start;flex-direction:column}.metric-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.sheet-options{grid-template-columns:1fr}}
.brief-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-bottom:24px}@media(max-width:1000px){.brief-grid{grid-template-columns:1fr}}
</style>
