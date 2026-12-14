// 仅本地开发页面使用的虚构统计样例，不代表学校真实数据。
const row=(values:unknown[],id:number)=>Object.fromEntries([['id',id],...values.map((value,index)=>['field'+index,value])])
export function createReportPreview(){
 const colleges=['人工智能与机器人学院','电子信息学院','经济管理学院']
 const raw:Record<string,number>={total:76.8,height:172.4,weight:64.2,bmi:21.6,vital:3850,sprint:7.9,reach:15.3,jump:225,pullup:9,situp:38,run800:238,run1000:252}
 const counts=[333,333,334],levelsByCollege=[[100,90,120,23],[70,80,143,40],[80,80,137,37]]
 const visual={colleges,counts,levels:levelsByCollege,projects:['肺活量','50米跑','坐位体前屈','立定跳远','引体向上','1000米跑'],failures:[[12,8,9,13,24,18],[15,12,11,15,29,22],[10,10,8,12,22,16]],radar:[[82,86,79,74,67,73],[78,81,76,72,63,69],[84,84,82,78,71,76]],raw}
 const single=(item:string)=>(['1000',String(raw[item]||76.8),String((raw[item]||76.8)*0.98),'—','—',['height','weight'].includes(item)?'不单独计分':'76.8'])
 const history=(metric:string,item:string,comparison:string)=>{
  const base=metric==='raw'?(raw[item]||76.8):metric==='excellent'?25:metric==='score'?76.8:90
  return [0.86,0.89,0.93,0.96,1].map((factor,index)=>Number((base*factor+(comparison==='cohort'?index*0.2:0)).toFixed(1)))
 }
 return {visual,participation:['1,100','1,050','1,000','30','20','50'],performance:['76.8','78.0','12.4','90.0%','25.0%','95.5%'],distribution:[100,150,250,250,200,50],single,history,
 levels:[['优秀',250,'25.0%'],['良好',250,'25.0%'],['及格',400,'40.0%'],['不及格',100,'10.0%']].map(row),
 comparison:(item:string,page=1,pageSize=20)=>colleges.slice((page-1)*pageSize,page*pageSize).map((name,index)=>row([name,index===2?334:333,Number(((raw[item]||76.8)*(1+index*0.02)).toFixed(1)),76+index,'90.0%','25.0%'],index)),
 rows:(tab:string,item:string,page=1,pageSize=20)=>{
  const offset=(page-1)*pageSize
  if(tab==='history')return [2022,2023,2024,2025,2026].slice(offset,offset+pageSize).map((year,index)=>row(['同年级横向比较','',year+'—'+(year+1),'全校','全部','大一','男',item,'按项目','2014标准',900+index*25,history('raw',item,'grade')[index],history('score',item,'grade')[index],'90.0%','25.0%','2.7%',index?2.1:'',index?1.2:'',index?0.8:''],index))
  if(tab==='details')throw new Error('学生明细必须使用分页入口')
  if(tab==='single')return colleges.slice(offset,offset+pageSize).map((name,index)=>row(['2026—2027',name,'全部','大一','男',item,'2014标准','按项目',index===2?366:367,350,index===2?334:333,10,6,17,...single(item).slice(1,4),'—','—',76.8,'90.0%','25.0%'],index))
  return colleges.slice(offset,offset+pageSize).map((name,index)=>row(['2026—2027',name,'全部','全部','全部',index===2?366:367,350,counts[index],10,index===2?8:6,index===2?16:17,(350/(index===2?366:367)*100).toFixed(1)+'%',[78.2,75.6,76.6][index],78,12.4,...levelsByCollege[index],((counts[index]-levelsByCollege[index][3])/counts[index]*100).toFixed(1)+'%',(levelsByCollege[index][0]/counts[index]*100).toFixed(1)+'%'],index))
 }}
}
export async function studentReportPage(query:{page:number;pageSize:number;search:string;abnormal:boolean}){
 if(!Number.isInteger(query.page)||query.page<1||![20,50].includes(query.pageSize))throw new Error('分页参数无效')
 const items:Record<string,unknown>[]=[],search=query.search.trim(),offset=(query.page-1)*query.pageSize
 let total=0
 for(let index=0;index<1000;index++){
  const no='202600'+String(index+1).padStart(4,'0'),name='样例学生'+(index+1),score=50+index%51
  if(search&&!no.includes(search)&&!name.includes(search)||query.abnormal&&score>=60)continue
  if(total>=offset&&items.length<query.pageSize)items.push(row([no,name,['人工智能与机器人学院','电子信息学院','经济管理学院'][index%3],'计算机科学与技术','2601班',index%2?'女':'男','大一','2026—2027','秋季体测','2026-11-20','2014标准',score,score>=90?'优秀':score>=80?'良好':score>=60?'及格':'不及格'],index))
  total++
 }
 return {items,total}
}
