import type {EChartsOption} from 'echarts'
import type {StatisticsCharts} from '../../../shared/statistics'
export const projectNames:Record<string,string>={vital:'肺活量',sprint:'50米跑',reach:'坐位体前屈',jump:'立定跳远',pullup:'引体向上',situp:'仰卧起坐',run800:'800米跑',run1000:'1000米跑'}
export const projectUnits:Record<string,string>={vital:'毫升',sprint:'秒',reach:'厘米',jump:'厘米',pullup:'次',situp:'次',run800:'秒',run1000:'秒'}
export function statisticsCharts(data:StatisticsCharts|undefined){
 const colleges=data?.colleges||[],projects=data?.projects||[],toolbox={feature:{saveAsImage:{title:'保存图片'}}}
 const heatValues=colleges.flatMap((college,y)=>projects.flatMap((code,x)=>{const item=college.items.find(i=>i.code===code);return item?.failureRate===null||item?.failureRate===undefined?[]:[[x,y,item.failureRate]]}))
 const heatmap:EChartsOption={animation:false,tooltip:{position:'top',renderMode:'richText'},toolbox,
  grid:{left:145,right:35,top:20,bottom:105,containLabel:false},xAxis:{type:'category',data:projects.map(id=>projectNames[id]||id),axisLabel:{rotate:25}},yAxis:{type:'category',data:colleges.map(c=>c.name),axisLabel:{width:130,overflow:'truncate'}},
  visualMap:{min:0,max:100,orient:'horizontal',left:'center',bottom:0,calculable:true,text:['不及格率高（%）','低'],inRange:{color:['#edf4ff','#ffd28a','#df665d']}},series:[{type:'heatmap',data:heatValues,label:{show:true,formatter:p=>Array.isArray(p.value)?p.value[2]+'%':''}}]}
 const complete=colleges.filter(c=>projects.length&&projects.every(code=>c.items.find(i=>i.code===code)?.averageScore!=null))
 const radar:EChartsOption={animation:false,tooltip:{renderMode:'richText'},toolbox,legend:{type:'scroll',bottom:0,data:complete.map(c=>c.name),selected:Object.fromEntries(complete.map((c,i)=>[c.name,i<5]))},
  radar:{radius:'58%',indicator:projects.map(code=>({name:projectNames[code]||code,max:100}))},series:[{type:'radar',data:complete.map(c=>({name:c.name,value:projects.map(code=>c.items.find(i=>i.code===code)!.averageScore!),areaStyle:{opacity:0.06}}))}]}
 const boxRows=colleges.flatMap(c=>{const item=c.items.find(i=>i.code===data?.boxItem);return item?.box?[{name:c.name,box:item.box}]:[]})
 const boxes:EChartsOption={animation:false,tooltip:{trigger:'item',renderMode:'richText'},toolbox,grid:{left:20,right:30,top:35,bottom:70,containLabel:true},
  xAxis:{type:'category',data:boxRows.map(c=>c.name),axisLabel:{rotate:25,width:100,overflow:'truncate'}},yAxis:{type:'value',scale:true,name:projectUnits[data?.boxItem||'vital']||'原始值'},
  series:[{type:'boxplot',data:boxRows.map(c=>c.box),itemStyle:{color:'#dce9ff',borderColor:'#2468e8'}}]}
 return {heatmap,radar,boxes,hasHeatmap:heatValues.length>0,hasRadar:complete.length>0,hasBoxes:boxRows.length>0}
}
