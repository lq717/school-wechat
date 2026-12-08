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
  peer: number | null
}

/** 一次历史体测的结果，画趋势折线用 */
export interface HistoryPoint {
  /** 测试日期，YYYY-MM-DD */
  date: string
  /** 总分；null = 那次评不出 */
  score: number | null
  grade: string
}

/** 单个项目的历年得分，画「项目变化趋势」用 */
export interface ItemTrend {
  name: string
  points: HistoryPoint[]
}

/** 一次体测的分析结果 */
export interface MyAnalysis {
  date: string
  batch: string
  sex: '男' | '女'
  /**
   * 年级 1-4。
   * 分析数据源只有「年级组 g12 / g34」，没有具体年级时给 null，
   * 页面不使用这个字段，仅保留类型完整性。
   */
  collegeYear: 1 | 2 | 3 | 4 | null
  /** 总分（含加分，上限 120）；null = 评不出 */
  totalScore: number | null
  grade: string
  /** 在群体里超过百分之多少的人（0-100）；null = 样本不足 */
  beatPercent: number | null
  dimensions: DimensionScore[]
  items: AnalysisItem[]
  /** 历年总分，按日期升序。少于 2 条时前端应提示「暂无趋势」 */
  history: HistoryPoint[]
  /** 各项目的历年得分，用于「项目变化趋势」切换查看 */
  itemTrends: ItemTrend[]
}

// ================================================================
//  提升建议
//  结构与 analysis 模块 src/agent3.py 的产出对齐（规则引擎生成）
// ================================================================

/** 短板 / 待提升项。对应 agent3 的「短板清单」「待提升项」 */
export interface ShortItem {
  reason?: string
  /** 项目名 */
  item: string
  /** 实测成绩 */
  value: number | null
  /** 单项得分 */
  score: number
  /** 严重程度：重度 / 中度 / 轻度 */
  severity: string
  /** 群体平均分，用于说明差距 */
  peerAvg: number | null
}

/** 一周的计划。带阶段说明，因为四周的训练强度和要点的确不一样 */
export interface PlanWeek {
  /** 第几周（1-4） */
  week: number
  /** 阶段名：适应期 / 加量期 / 强化期 / 减量复测期 */
  stage: string
  /** 本周要点，说明这周和上周的区别 */
  stageNote: string
  /** 本周每组加几组（0 表示不加） */
  setsAdd: number
  /** 本周的训练日 */
  days: PlanDay[]
}

/** 四周计划里的某一天。对应 agent3 的「四周计划」 */
export interface PlanDay {
  /** 第几周（1-4） */
  week: number
  /** 该周第几次训练（1 起） */
  day: number
  /** 练哪个项目 */
  item: string
  severity: string
  /** 预计耗时（分钟） */
  minutes: number
  /** 本周组数增量 */
  setsAdd: number
  /**
   * 动作清单。
   * 引擎里存的是「项目/严重程度」这个 ID（为了压缩体积），
   * Service 已经按动作库解析成文本，页面直接用。
   */
  actions: string[]
  /** 动作要点 */
  tip: string
  /** 备注：综合强化日会写「用高一档强度，注意身体反应」，普通日为空 */
  note: string
}

export interface MyAdvice {
  summary?: string
  /** 无法评定时先补测，不视为全部达标。 */
  status?: 'ready' | 'incomplete' | 'exempt'

  /** 重点提升的项目（最多 3 个，真短板优先） */
  focus: string[]
  /** 短板清单（得分 < 60） */
  shorts: ShortItem[]
  /** 待提升项（60-79，短板不足 3 项时用来补） */
  weaks: ShortItem[]
  /** 四周计划 */
  weeks: PlanWeek[]
  /** 进阶说明 */
  note: string
  /** 免责声明 */
  disclaimer: string
}

/** Service 契约 */
export interface AnalysisService {
  getAdviceStatus(reportId: string): Promise<AdviceEnvelope>
  getMyAnalysis(reportId: string): Promise<MyAnalysis | null>
  getMyAdvice(reportId: string): Promise<MyAdvice | null>
  getMyComparison(reportId: string, scope: 'grade' | 'class', historyPage?: number): Promise<PeerComparison>
}

export interface PeerComparison {
  date: string
  grade: string
  history: HistoryPoint[]
  historyPage: number
  historyTotal: number
  itemTrends: ItemTrend[]
  scope: 'grade' | 'class'
  label: string
  sampleSize: number
  minimumSample: number
  average: number | null
  mine: number | null
  note: string
  items: {code:string;name:string;mine:number|null;average:number|null;sampleSize:number}[]
  grades: {name:string;count:number}[]
}

export interface AdviceEnvelope {
  planId?: string
  status: 'disabled' | 'waiting' | 'queued' | 'generating' | 'ready' | 'failed' | 'stale' | 'incomplete' | 'exempt'
  expectedAt: string | null
  generatedAt: string | null
  reportDate: string
  academicYear: string
  advice: MyAdvice | null
}
