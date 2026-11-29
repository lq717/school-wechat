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
export async function fileFromEvent(
  event: Event,
): Promise<{ name: string; csv: string } | null> {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0]
  input.value = ''
  if (!file) return null
  return { name: file.name, csv: await readSpreadsheet(file) }
}
