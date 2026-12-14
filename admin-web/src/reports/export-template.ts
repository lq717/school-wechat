import {sheets} from './report-layout'
export async function exportReportTemplate(selected:string[],scope:Record<string,string>){
  const {Workbook}=await import('exceljs')
  const workbook=new Workbook()
  workbook.creator='校园体测'
  const note=workbook.addWorksheet('统计说明')
  note.columns=[{header:'项目',key:'name',width:24},{header:'内容',key:'value',width:90}]
  note.addRow(['文件类型','体测统计报表模板；仅含范围与表头，不包含成绩数据'])
  Object.entries(scope).forEach(([key,value])=>note.addRow([key,value]))
  note.addRow(['统计分母','有效计分人数；缺测、免测、待核分单独统计'])
  note.addRow(['历年比较','同年级横向比较与同届学生跟踪分开；缺失年份不补造数据'])
  for(const config of sheets.filter(sheet=>selected.includes(sheet.id))){
    const sheet=workbook.addWorksheet(config.name,{views:[{state:'frozen',ySplit:1}]})
    sheet.columns=config.headers.map((header,index)=>({header,key:'field'+index,width:Math.max(14,header.length*2+2),style:{numFmt:header==='学号'?'@':/百分点/.test(header)?'0.0" 个百分点"':/率|比例/.test(header)?'0.0%':'General'}}))
    sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:config.headers.length}}
  }
  workbook.eachSheet(sheet=>{sheet.getRow(1).height=28;sheet.getRow(1).eachCell(cell=>{cell.font={bold:true,color:{argb:'FFFFFFFF'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF2468E8'}};cell.alignment={vertical:'middle',wrapText:true}})})
  const bytes=await workbook.xlsx.writeBuffer()
  const blob=new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
  const url=URL.createObjectURL(blob),link=document.createElement('a')
  link.href=url;link.download='体测统计报表模板.xlsx';link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
