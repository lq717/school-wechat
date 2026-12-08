import { readSheet } from 'read-excel-file/browser'
function escapeCell(value: unknown): string {
  return '"' + String(value ?? '').replace(/"/g, '""') + '"'
}
export async function readSpreadsheet(file: File): Promise<string> {
  if (file.size > 1024 * 1024) throw new Error('单次文件请控制在1 MB以内')
  if (/\.csv$/i.test(file.name)) return file.text()
  if (/\.xlsx$/i.test(file.name)) {
    const rows = await readSheet(file, 1)
    return rows.map((row) => row.map(escapeCell).join(',')).join('\r\n')
  }
  throw new Error('请选择 .xlsx 或 UTF-8 编码的 .csv 文件')
}
export function downloadCsv(name: string, rows: unknown[][]) {
  // 将文本以公式起始符导出的单元格转为普通文本，避免表格软件执行公式。
  const safe = (value: unknown) =>
    escapeCell(
      typeof value === 'string' && /^[=+\-@\t\r]/.test(value)
        ? "'" + value
        : value,
    )
  const blob = new Blob(
    ['\uFEFF' + rows.map((row) => row.map(safe).join(',')).join('\r\n')],
    { type: 'text/csv;charset=utf-8' },
  )
  const url = URL.createObjectURL(blob),
    anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name + '.csv'
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export async function downloadXlsx(name:string, rows:(string|number|null|undefined)[][]) {
  return downloadXlsxWorkbook(name,[{name:'体质数据',rows}])
}
export async function downloadXlsxWorkbook(name:string,sheets:{name:string;rows:(string|number|null|undefined)[][]}[]) {
  const {Workbook}=await import('exceljs')
  const workbook=new Workbook()
  for(const entry of sheets){
  const rows=entry.rows,sheet=workbook.addWorksheet(entry.name,{views:[{state:'frozen',ySplit:1}]})
  sheet.addRows(rows.map(row=>row.map(value=>value??null)))
  sheet.columns=rows[0].map(header=>({width:Math.min(28,Math.max(14,String(header).length*2+2))}))
  sheet.autoFilter={from:{row:1,column:1},to:{row:1,column:rows[0].length}}
  sheet.getRow(1).eachCell(cell=>{cell.font={bold:true,color:{argb:'FFFFFFFF'}};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF2468E8'}}})
  }
  const bytes=await workbook.xlsx.writeBuffer(),url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})),anchor=document.createElement('a')
  anchor.href=url;anchor.download=name+'.xlsx';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
export async function fileFromEvent(
  event: Event,
): Promise<{ name: string; csv: string } | null> {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0]
  input.value = ''
  if (!file) return null
  return { name: file.name, csv: await readSpreadsheet(file) }
}
