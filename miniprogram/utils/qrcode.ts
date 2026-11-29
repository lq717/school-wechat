// 只暴露小程序使用的矩阵 API；依赖自身声明还包含浏览器 Canvas API。
interface QrMatrix {
  addData(value: string, mode: 'Byte'): void
  make(): void
  getModuleCount(): number
  isDark(row: number, column: number): boolean
}
const create: (version: number, correction: 'M') => QrMatrix = require('qrcode-generator')
export function qrRows(value: string): boolean[][] {
  if (!value) return []
  const code = create(0, 'M')
  code.addData(value, 'Byte'); code.make()
  const count = code.getModuleCount()
  return Array.from({ length: count }, (_, y) => Array.from({ length: count }, (_, x) => code.isDark(y, x)))
}
