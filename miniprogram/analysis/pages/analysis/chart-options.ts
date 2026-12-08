import type {PeerComparison,DimensionScore} from '../../../models/analysis'
export function comparisonOptions(value:PeerComparison){
 return {color:['#168676','#a6c7bd'],animationDuration:300,tooltip:{renderMode:'richText',trigger:'axis',axisPointer:{type:'shadow'}},
  legend:{top:0,data:['本人',value.label+'均分'],textStyle:{color:'#637b71',fontSize:12}},
  grid:{left:86,right:28,top:38,bottom:26},
  xAxis:{type:'value',min:0,max:100,splitNumber:4,axisLabel:{fontSize:10,color:'#7b8e85'},splitLine:{lineStyle:{color:'#edf2ef'}}},
  yAxis:{type:'category',inverse:true,data:value.items.map(i=>i.name),axisTick:{show:false},axisLine:{show:false},axisLabel:{fontSize:12,color:'#24483b'}},
  series:[{name:'本人',type:'bar',barMaxWidth:12,data:value.items.map(i=>i.mine),itemStyle:{barBorderRadius:[0,4,4,0]}},
   {name:value.label+'均分',type:'bar',barMaxWidth:12,data:value.items.map(i=>i.average),itemStyle:{barBorderRadius:[0,4,4,0]}}]}
}
export function distributionOptions(value:PeerComparison){
 return {color:['#168676','#79b8a7','#dfb45e','#d67d73'],animationDuration:300,
  tooltip:{renderMode:'richText',trigger:'item',formatter:'{b}：{c} 人（{d}%）'},legend:{bottom:0,textStyle:{fontSize:12,color:'#637b71'}},
  series:[{type:'pie',radius:['42%','65%'],center:['50%','44%'],avoidLabelOverlap:true,label:{show:true,formatter:'{b}\n{d}%',fontSize:12,color:'#637b71'},labelLine:{length:10,length2:6},
   itemStyle:{borderColor:'#fff',borderWidth:3},data:value.grades.map(g=>({name:g.name,value:g.count}))}]}
}
export function comparisonDimensions(value:PeerComparison):DimensionScore[]{
 const groups=[{name:'心肺',codes:['vital']},{name:'速度',codes:['sprint']},{name:'柔韧',codes:['reach']},{name:'爆发力',codes:['jump']},{name:'力量',codes:['pullup','situp']},{name:'耐力',codes:['run800','run1000']}]
 return groups.flatMap(group=>{const item=value.items.find(i=>group.codes.includes(i.code));return item&&item.mine!==null?[{name:group.name,mine:item.mine,peer:item.average}]:[]})
}
