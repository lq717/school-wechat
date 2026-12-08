<script setup lang="ts">
import {computed} from 'vue'
import {use} from 'echarts/core'
import {LineChart} from 'echarts/charts'
import {CanvasRenderer} from 'echarts/renderers'
import {GridComponent,TooltipComponent,DataZoomComponent,ToolboxComponent} from 'echarts/components'
import VChart from 'vue-echarts'
import type {EChartsOption} from 'echarts'
defineOptions({name:'ReportTrend'})
const props=defineProps<{values:number[];years:string[];title:string;unit:string;percent:boolean}>()
use([LineChart,CanvasRenderer,GridComponent,TooltipComponent,DataZoomComponent,ToolboxComponent])
const change=computed(()=>props.values.length>1?Number((props.values.at(-1)!-props.values.at(-2)!).toFixed(1)):null)
const option=computed<EChartsOption>(()=>({animation:false,color:['#2468e8'],tooltip:{trigger:'axis',confine:true,valueFormatter:value=>String(value??'—')+' '+props.unit},toolbox:{right:15,feature:{saveAsImage:{title:'保存图片'},restore:{title:'重置区间'}}},grid:{left:22,right:50,top:48,bottom:75,containLabel:true},xAxis:{type:'category',boundaryGap:false,data:props.years,axisTick:{show:false},axisLabel:{color:'#788397'}},yAxis:{type:'value',min:0,...(props.percent?{max:100}:{}),name:props.unit,splitLine:{lineStyle:{type:'dashed',color:'#e5eaf1'}}},dataZoom:[{type:'inside',filterMode:'none'},{type:'slider',bottom:8,height:22,showDetail:false,borderColor:'transparent',backgroundColor:'#f1f5fc',fillerColor:'rgba(36,104,232,.14)'}],series:[{name:props.title,type:'line',data:props.values,symbol:'circle',symbolSize:9,lineStyle:{width:3},itemStyle:{borderColor:'#fff',borderWidth:2},label:{show:true,position:'top',distance:12,formatter:params=>String(params.value)+props.unit},areaStyle:{color:{type:'linear',x:0,y:0,x2:0,y2:1,colorStops:[{offset:0,color:'rgba(36,104,232,.19)'},{offset:1,color:'rgba(36,104,232,.01)'}]}},emphasis:{focus:'series',scale:1.5}}]}))
</script>
<template><div class="trend-summary"><div><span>{{title}}</span><strong>{{values.at(-1) ?? '—'}}<small>{{unit}}</small></strong></div><div v-if="change!==null"><span>较上一学年</span><strong class="change">{{change>0?'+':''}}{{change}}<small>{{percent?'个百分点':unit}}</small></strong></div><span class="trend-hint">滚轮或拖动下方滑块查看区间</span></div><VChart :option="option" autoresize class="report-chart trend-chart"/></template>
<style scoped>.trend-summary{display:flex;gap:40px;align-items:center;border-top:1px solid var(--td-component-stroke);padding-top:18px}.trend-summary span{display:block;color:var(--td-text-color-secondary);font-size:12px}.trend-summary strong{display:block;font-size:28px;color:var(--td-brand-color)}.trend-summary small{font-size:12px;margin-left:6px;font-weight:400}.trend-summary .change{font-size:22px;color:var(--td-text-color-primary)}.trend-hint{margin-left:auto}.trend-chart{height:310px}@media(max-width:700px){.trend-summary{flex-wrap:wrap;gap:16px}.trend-hint{margin-left:0}}</style>
