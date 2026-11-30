/**
 * 群体分析 / 提升建议的业务类型。
 *
 * 口径约定（按《原生小程序开发约定》第 8 节）：
 * - 原始测量值、单项得分、总分、等级分别建模，不用一个 score 混装
 * - 0 / null / 缺测 / 免测 / 未公布 是不同含义，用 status 明确区分
 * - 等级来自后端（analysis 模块按国标评分），前端不自行判定
 *
 * 字段与 analysis 模块产出的 frontend.json 对齐，
 * 接真实数据时按这个结构返回即可，页面不用改。
 */

/** 单项状态。和主项目 report_items.status 一致。 */
export type ItemStatus = 'measured' | 'missing' | 'exempt' | 'pending'

export interface AnalysisItem {
  /** 项目名，例如「肺活量」 */
  name: string
  status: ItemStatus
  /** 状态文案：已测量 / 缺测 / 免测 / 待核分 */
  statusText: string
  /** 格式化后的测量值，例如「4200 mL」「3'50"」。缺测时为「—」 */
  valueText: string
  /** 单项得分；null = 没测或没算分 */
  score: number | null
  /** 档位：优秀 / 良好 / 及格 / 不及格 / 待评定 */
  tier: string
}

/** 五维得分（派生指标，只用于展示强弱分布，不参与等级判定） */
export interface DimensionScore {
  name: string
  /** 我的分数 */
  mine: number
  /** 同龄群体平均，作对照基线 */
  peer: number
}

/** 一次体测的分析结果 */
export interface MyAnalysis {
  date: string
  batch: string
  sex: '男' | '女'
  collegeYear: number
  /** 总分（含加分，上限 120）；null = 评不出 */
  totalScore: number | null
  grade: string
  /** 在群体里超过百分之多少的人（0-100）；null = 样本不足 */
  beatPercent: number | null
  dimensions: DimensionScore[]
  items: AnalysisItem[]
}

/** 一条提升建议（对应一个短板项目） */
export interface Advice {
  item: string
  /** 单项得分 */
  score: number
  /** 严重程度：重度 / 中度 / 轻度 */
  severity: string
  /** 一句话说清差在哪 */
  gap: string
  /** 具体练什么（规则引擎按严重程度从动作库挑的） */
  actions: string[]
  /** 动作要点 */
  tip: string
}

export interface MyAdvice {
  /** 总体一句话 */
  summary: string
  list: Advice[]
}

/** Service 契约 */
export interface AnalysisService {
  getMyAnalysis(reportId: string): Promise<MyAnalysis>
  getMyAdvice(reportId: string): Promise<MyAdvice>
}
