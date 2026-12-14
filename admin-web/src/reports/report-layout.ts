// 报表页面设计阶段：这里只定义栏目，不存放虚构业务数据。
export const projects = [
  {id:'total',name:'总分',unit:'分'},
  {id:'height',name:'身高',unit:'cm'}, {id:'weight',name:'体重',unit:'kg'},
  {id:'bmi',name:'BMI',unit:'kg/m²'}, {id:'vital',name:'肺活量',unit:'mL'},
  {id:'sprint',name:'50米跑',unit:'秒'}, {id:'reach',name:'坐位体前屈',unit:'cm'},
  {id:'jump',name:'立定跳远',unit:'cm'}, {id:'pullup',name:'引体向上',unit:'次'},
  {id:'situp',name:'1分钟仰卧起坐',unit:'次'}, {id:'run800',name:'800米跑',unit:'秒'},
  {id:'run1000',name:'1000米跑',unit:'秒'},
]
export const sheets = [
  {id:'summary',name:'总体汇总',headers:['学年','学院','专业','年级','性别','应测人数','参测人数','有效计分人数','缺测人数','免测人数','待核分人数','覆盖率','总分均值','总分中位数','总分标准差','优秀人数','良好人数','及格人数','不及格人数','合格率','优秀率']},
  {id:'items',name:'单项汇总',headers:['学年','学院','专业','年级','性别','测试项目','标准版本','单位','应测人数','实测人数','有效计分人数','缺测人数','免测人数','待核分人数','原始值均值','原始值中位数','P25','P75','原始值标准差','得分均值','合格率','优秀率']},
  {id:'distribution',name:'单项分布',headers:['学年','学院','专业','年级','性别','测试项目','标准版本','统计类型','分段','人数','占有效样本比例']},
  {id:'history',name:'历年对比',headers:['比较口径','入学年份','学年','学院','专业','测试时年级','性别','项目','单位','标准版本','有效样本数','原始值均值','得分均值','合格率','优秀率','缺测率','得分同比变化','合格率同比百分点','优秀率同比百分点']},
  {id:'students',name:'学生明细',headers:['学号','姓名','学院','专业','班级','测试时性别','测试时年级','学年','批次','测试日期','标准版本','总分','等级',...projects.filter(p=>p.id!=='total').flatMap(p=>[p.name+'原始值',p.name+'单位',p.name+'得分',p.name+'状态'])]},
]
export function columns(headers:string[]){return headers.map((title,index)=>({colKey:'field'+index,title,width:Math.max(110,title.length*15),ellipsis:true}))}
