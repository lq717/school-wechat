// UTF-8 CSV：支持 BOM、CRLF、带引号字段及转义引号，不依赖 Excel 解析库。
export function parseCsv(source: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [],
    field = '',
    quoted = false,
    closed = false
  const pushField = () => {
    row.push(field.trim())
    field = ''
    closed = false
  }
  const pushRow = () => {
    pushField()
    if (row.some(Boolean)) rows.push(row)
    row = []
  }
  const text = source.replace(/^\uFEFF/, '')
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (char === '"') {
        quoted = false
        closed = true
      } else field += char
    } else if (char === ',') pushField()
    else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[i + 1] === '\n') i++
      pushRow()
    } else if (char === '"' && !field && !closed) quoted = true
    else {
      if (closed || char === '"') throw new Error('CSV 引号格式有误')
      field += char
    }
  }
  if (quoted) throw new Error('CSV 引号未闭合')
  if (field || row.length || closed) pushRow()
  return rows
}
export const csvHeaders = [
  '学号',
  '姓名',
  '性别',
  '年级',
  '身高',
  '体重',
  '肺活量',
  '50米跑',
  '坐位体前屈',
  '立定跳远',
  '力量',
  '耐力跑',
]
export const csvTemplate =
  csvHeaders.join(',') + '\r\n'
