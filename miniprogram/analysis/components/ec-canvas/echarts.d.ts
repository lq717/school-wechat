/**
 * ec-canvas 自带的 echarts 是 UMD 打包文件（994 KB），没有类型声明。
 *
 * 这里放一个**同名 .d.ts**：TypeScript 解析 `import ... from './echarts'` 时
 * 会优先用声明文件，不会去解析那个 994 KB 的 .js，既有了类型又不用等它编译。
 *
 * 只声明我们实际用到的接口。换成带 types 的 npm 版 echarts 后删掉本文件即可。
 */
export interface EChartsInstance {
  setOption(option: unknown, notMerge?: boolean): void
  resize(opts?: unknown): void
  dispose(): void
}

export function init(
  canvas: unknown,
  theme?: string | null,
  opts?: { width?: number; height?: number; devicePixelRatio?: number },
): EChartsInstance

export function registerPreprocessor(fn: (option: unknown) => void): void