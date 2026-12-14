import type {EChartsOption} from 'echarts'
type Visual=ReturnType<typeof import('../../../tests/fixtures/report-preview').createReportPreview>['visual']
const colors=['#2468e8','#23a995','#edaa35','#e66a69']
const grid={left:18,right:28,top:48,bottom:25,containLabel:true}
const tooltip={trigger:'axis' as const,confine:true}
const toolbox={feature:{saveAsImage:{title:'保存图片'}}}
export function leadershipCharts(data:Visual|null,item:string){
 const colleges=data?.colleges||[],names=['优秀','良好','及格','不及格']
 const donut:EChartsOption={color:colors,tooltip:{trigger:'item',confine:true},legend:{bottom:0},toolbox,series:[{type:'pie',radius:['48%','72%'],center:['50%','43%'],label:{formatter:'{b}\n{d}%'},data:data?names.map((name,index)=>({name,value:data.levels.reduce((sum,row)=>sum+row[index],0)})):[]}]}
 const college:EChartsOption={color:colors,tooltip,legend:{top:0},toolbox,grid,xAxis:{type:'value',name:'人数'},yAxis:{type:'category',data:colleges,axisLabel:{width:130,overflow:'truncate'}},series:names.map((name,index)=>({name,type:'bar',stack:'total',data:data?.levels.map(row=>row[index])||[]}))}
 const weak=data?.projects.map((name,index)=>({name,value:Number((data.failures.reduce((sum,row,college)=>sum+row[index]*data.counts[college],0)/data.counts.reduce((a,b)=>a+b,0)).toFixed(1))})).sort((a,b)=>b.value-a.value)||[]
 const ranking:EChartsOption={tooltip,toolbox,grid,xAxis:{type:'value',name:'不及格率（%）',max:100},yAxis:{type:'category',inverse:true,data:weak.map(row=>row.name)},series:[{type:'bar',barMaxWidth:22,data:weak.map(row=>row.value),itemStyle:{color:'#e98e46'},label:{show:true,position:'right',formatter:'{c}%'}}]}
 const heatmap:EChartsOption={tooltip:{position:'top',confine:true},toolbox,grid:{left:140,right:30,top:20,bottom:100},xAxis:{type:'category',data:data?.projects||[],axisLabel:{rotate:25}},yAxis:{type:'category',data:colleges,axisLabel:{width:125,overflow:'truncate'}},visualMap:{min:0,max:40,orient:'horizontal',left:'center',bottom:0,calculable:true,text:['不及格率高','低'],inRange:{color:['#edf4ff','#ffd28a','#df665d']}},series:[{type:'heatmap',data:data?.failures.flatMap((row,y)=>row.map((value,x)=>[x,y,value]))||[],label:{show:true,formatter:params=>Array.isArray(params.value)?params.value[2]+'%':''}}]}
 const radar:EChartsOption={color:colors,tooltip:{confine:true},legend:{bottom:0},toolbox,radar:{radius:'60%',indicator:data?.projects.map(name=>({name,max:100}))||[]},series:[{type:'radar',data:data?.radar.map((value,index)=>({name:colleges[index],value}))||[]}]}
 const mean=data?.raw[item]||0
 const boxes:EChartsOption={tooltip:{trigger:'item',confine:true},toolbox,grid,xAxis:{type:'category',data:colleges,axisLabel:{width:125,overflow:'truncate'}},yAxis:{type:'value',scale:true,name:'原始值'},series:[{type:'boxplot',data:data?colleges.map((_,index)=>[0.72,0.88,1,1.11,1.28].map(f=>Number((mean*f*(1+index*0.02)).toFixed(1)))):[],itemStyle:{color:'#dce9ff',borderColor:'#2468e8'}}]}
 const years=['2022—2023','2023—2024','2024—2025','2025—2026','2026—2027']
 const trend:EChartsOption={color:colors,tooltip,legend:{top:0},toolbox,grid,xAxis:{type:'category',data:years},yAxis:{type:'value',min:0,max:100,name:'比例（%）'},series:[{name:'合格率',type:'line',data:data?[77.4,80.1,83.7,86.4,90]:[]},{name:'优秀率',type:'line',data:data?[21.5,22.3,23.3,24,25]:[]}]}
 const yearly:EChartsOption={color:colors,tooltip,legend:{top:0},toolbox,grid,xAxis:{type:'category',data:years},yAxis:{type:'value',name:'有效计分人数'},series:names.map((name,index)=>({name,type:'bar',stack:'year',data:data?[900,925,950,975,1000].map((count,y)=>{const excellent=Math.round(count*[21.5,22.3,23.3,24,25][y]/100),fail=Math.round(count*(100-[77.4,80.1,83.7,86.4,90][y])/100),good=Math.round(count*0.25);return [excellent,good,count-excellent-fail-good,fail][index]}):[]}))}
 for(const chart of [donut,college,ranking,heatmap,radar,boxes,trend,yearly])chart.animation=false
 ranking.xAxis={type:'value',max:100,axisLabel:{formatter:'{value}%'}}
 return {donut,college,ranking,heatmap,radar,boxes,trend,yearly}
}
