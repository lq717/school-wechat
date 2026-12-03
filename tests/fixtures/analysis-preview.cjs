// Explicit development fixture, never imported by application or cloud code.
exports.createPreview=report=>{
 const items=[['肺活量','3800 mL',78],['50米跑','8.2 秒',72],['坐位体前屈','12 cm',68],['立定跳远','225 cm',70],['力量','8 次',55],['耐力跑','4分35秒',58]].map(([name,valueText,score])=>({name,valueText,score,status:'measured',statusText:'已测量',tier:score<60?'不及格':score<80?'及格':'良好'}))
 const history=[{date:'2024-11-20',score:64,grade:'及格'},{date:'2025-11-20',score:69,grade:'及格'},{date:'2026-11-20',score:74,grade:'及格'}]
 const shorts=[{item:'力量',value:8,score:55,severity:'中度',peerAvg:72},{item:'耐力跑',value:275,score:58,severity:'轻度',peerAvg:75}]
 return {
  分析:{date:'2026-11-20',batch:'秋季体测',sex:report.sex==='female'?'女':'男',collegeYear:report.collegeYear||1,totalScore:74,grade:'及格',beatPercent:62,dimensions:[{name:'心肺耐力',mine:58,peer:75},{name:'肌肉力量',mine:55,peer:72},{name:'速度',mine:72,peer:76},{name:'柔韧性',mine:68,peer:73},{name:'爆发力',mine:70,peer:74}],items,history,itemTrends:items.map((item,i)=>({name:item.name,points:history.map((h,j)=>({...h,score:Math.min(100,item.score-10+j*5+i)}))}))},
  建议:{status:'ready',focus:['力量','耐力跑','坐位体前屈'],shorts,weaks:[{item:'坐位体前屈',value:12,score:68,severity:'轻度',peerAvg:73}],weeks:['适应期','逐步巩固','动作提升','回顾复测'].map((stage,i)=>({week:i+1,stage,stageNote:['先熟悉动作，记录自己的运动感受。','保持规律，关注动作完成质量。','结合老师指导调整练习安排。','回顾练习记录，比较阶段变化。'][i],setsAdd:i===1||i===2?1:0,days:['力量','耐力跑','柔韧性'].map((item,j)=>({week:i+1,day:j+1,item,severity:'轻度',minutes:20,setsAdd:0,actions:['完成准备活动','按体育老师指导进行项目练习','完成放松并记录感受'],tip:'优先保证动作规范，按自身情况调整。',note:'如出现不适，请停止练习并向老师反馈。'}))})),note:'每周安排不同项目，训练记录用于观察阶段变化。',disclaimer:'建议仅供锻炼参考，具体安排请结合自身情况并遵循体育老师指导。'}
 }
}

// Only the explicit loopback preview service imports this fixture.
exports.createAdvicePreview=report=>{
 const advice=exports.createPreview(report).建议
 advice.summary='本次体测已达到及格水平，力量与耐力是接下来值得关注的项目，先建立稳定的锻炼节奏。'
 const reasons={力量:'当前得分低于及格线，建议优先巩固动作基础。',耐力跑:'与群体平均仍有差距，重点关注规律练习和节奏。',坐位体前屈:'已有一定基础，可在日常锻炼中继续巩固。'}
 for(const item of [...advice.shorts,...advice.weaks])item.reason=reasons[item.item]||''
 return {status:'ready',reportDate:report.date,academicYear:report.academicYear,
  expectedAt:null,generatedAt:new Date(Date.parse(report.date+'T00:00:00+08:00')+48*3600000).toISOString(),advice}
}
