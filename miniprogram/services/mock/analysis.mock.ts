import type {
  AnalysisService,
  MyAdvice,
  MyAnalysis,
  AnalysisItem,
  PlanDay,
  PlanWeek,
  ShortItem,
} from '../../models/analysis'

/**
 * 分析数据的 Mock 实现。
 *
 * 结构与 analysis 模块的真实产出一致：
 * - `MyAnalysis` 对齐 `frontend.json` 的个人记录
 * - `MyAdvice` 对齐 `src/agent3.py` 的训练方案输出
 *
 * 动作库、严重程度阈值、四周进阶规则**全部照抄引擎**，不是自己编的，
 * 这样接真实数据时页面不用改。
 *
 * 替换点：`services/analysis.service.ts` 改一行绑定即可。
 */

// ================================================================
//  训练动作库 —— 与 analysis/src/agent3.py 的 LIB 完全一致
// ================================================================
interface ActionGroup {
  重度: string[]
  中度: string[]
  轻度: string[]
  要点: string
}

const ACTION_LIB: Record<string, ActionGroup> = {
  立定跳远: {
    重度: ['双腿深蹲 3组×15次', '原地纵跳 3组×10次', '台阶单腿蹬伸 2组×10次/腿'],
    中度: ['深蹲跳 4组×12次', '蛙跳 3组×15米', '单腿跳 3组×10次/腿', '提踵 3组×20次'],
    轻度: ['负重深蹲 4组×8次', '箱式跳 4组×8次', '连续立定跳远 5组×5次'],
    要点: '落地时屈膝缓冲，起跳时摆臂配合，每组间休息 60-90 秒',
  },
  '50米跑': {
    重度: ['高抬腿 4组×20米', '后蹬跑 3组×30米', '30米加速跑 4组'],
    中度: ['30米起跑冲刺 5组', '60米加速跑 4组', '小步跑 3组×30米', '摆臂练习 3组×20次'],
    轻度: ['60米全力冲刺 5组', '坡度冲刺 4组×40米', '牵引跑 3组×30米'],
    要点: '起跑前脚掌着地，身体前倾 15-20 度，组间充分休息 2-3 分钟',
  },
  '800米跑': {
    重度: ['快走+慢跑交替 20 分钟', '匀速慢跑 15 分钟（能说话的速度）'],
    中度: ['匀速跑 25 分钟', '400米间歇跑 4组（快跑1圈+慢走半圈）'],
    轻度: ['600米间歇跑 5组', '变速跑 3公里（快慢交替）'],
    要点: '控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿',
  },
  '1000米跑': {
    重度: ['快走+慢跑交替 25 分钟', '匀速慢跑 20 分钟'],
    中度: ['匀速跑 30 分钟', '400米间歇跑 5组'],
    轻度: ['800米间歇跑 4组', '变速跑 4公里'],
    要点: '前 400 米不要冲太猛，匀速分配体力，最后 200 米加速',
  },
  肺活量: {
    重度: ['腹式深呼吸 每天3组×10次', '慢跑 15 分钟', '吹气球 3组×10次'],
    中度: ['游泳 30 分钟', '慢跑 25 分钟', '深呼吸+屏气练习 3组'],
    轻度: ['间歇跑 20 分钟', '游泳 40 分钟', '呼吸肌训练器 3组×20次'],
    要点: '用鼻子吸气、嘴呼气，呼气时间要长于吸气时间（1:2）',
  },
  引体向上: {
    重度: ['悬垂 3组×20秒', '弹力带辅助引体 3组×5次', '斜身引体 3组×8次'],
    中度: ['弹力带辅助引体 4组×6次', '离心引体（只做下放）3组×5次', '俯卧撑 3组×10次'],
    轻度: ['标准引体向上 4组×力竭', '负重引体 3组×5次', '划船动作 4组×10次'],
    要点: '肩胛骨先下沉再拉，不要靠摆动借力，每周训练 3 次间隔休息',
  },
  一分钟仰卧起坐: {
    重度: ['卷腹 3组×15次', '仰卧屈膝抬腿 3组×12次', '平板支撑 3组×30秒'],
    中度: ['快速仰卧起坐 4组×20次', '仰卧举腿 3组×15次', '俄罗斯转体 3组×20次'],
    轻度: ['负重仰卧起坐 4组×25次', '悬垂举腿 3组×12次', 'V字支撑 3组×40秒'],
    要点: '起身时呼气，不要用手抱头硬拉脖子，靠腹部发力',
  },
  坐位体前屈: {
    重度: ['坐姿体前屈静态拉伸 3组×30秒', '站姿体前屈 3组×30秒', '腿后侧拉伸 3组×30秒/腿'],
    中度: ['PNF 拉伸（收缩-放松）3组', '瑜伽下犬式 3组×40秒', '劈叉渐进练习 5分钟'],
    轻度: ['动态拉伸 10 分钟', '瑜伽 30 分钟', '泡沫轴放松腿后侧 5 分钟'],
    要点: '拉到有牵拉感但不痛，保持呼吸不要憋气，每次保持 30 秒以上',
  },
  BMI: {
    重度: ['饮食记录 每天', '快走 40 分钟 每周5次'],
    中度: ['有氧运动 40 分钟 每周4次', '力量训练 2 次/周'],
    轻度: ['规律作息 + 控制晚餐碳水', '每周 3 次有氧 + 2 次力量'],
    要点: 'BMI 偏低要增肌（多蛋白+力量训练），偏高要减脂（有氧+控糖）',
  },
}

/**
 * 四周进阶 —— 照抄引擎的 WEEK_PROGRESSION。
 * 阶段名和要点都要显示给用户，否则四周看起来一模一样。
 */
const WEEK_STAGE_NAME: Record<number, string> = {
  1: '适应期',
  2: '加量期',
  3: '强化期',
  4: '减量复测期',
}
const WEEK_STAGE_NOTE: Record<number, string> = {
  1: '按给定组数完成，动作标准优先于数量，练完不该有明显酸痛',
  2: '每个力量动作增加 1 组，跑步类保持时长不变、略微提速',
  3: '每个力量动作再加 1 组，或把组间休息从 45 秒压到 30 秒',
  4: '回落到第 1 周的量，让身体充分恢复，然后做复测',
}
const WEEK_ADD_SETS: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 0 }

/**
 * 项目名归一化。
 * 明细里的名字带空格（「50 米跑」），动作库/群体均值的 key 不带（「50米跑」），
 * 查表前统一去掉空格，避免查不到。
 */
function normKey(name: string): string {
  return String(name).replace(/\s+/g, '')
}

/** 严重程度判定 —— 与引擎的 severity() 一致 */
function severityOf(score: number | null): string | null {
  if (score === null) return null
  if (score < 30) return '重度'
  if (score < 60) return '中度'
  if (score < 80) return '轻度'
  return null
}

/** 从动作文本粗算一次训练时长（引擎有更细的 estimate_duration） */
function estimateMinutes(actions: string[], addSets: number): number {
  let sec = 0
  actions.forEach((a) => {
    const mins = /(\d+)\s*分钟/.exec(a)
    if (mins) {
      sec += Number(mins[1]) * 60
      return
    }
    const sets = /(\d+)\s*组/.exec(a)
    const reps = /×\s*(\d+)/.exec(a)
    if (sets) {
      const n = Number(sets[1]) + addSets
      const r = reps ? Number(reps[1]) : 10
      sec += n * (r * 3 + 45)
    }
  })
  return Math.max(10, Math.round(sec / 60))
}

/**
 * 把「3组×15次」里的组数按增量改写。
 *
 * 引擎只输出「组数增量」这个数字，前端/服务层要把它落到动作文本上，
 * 否则四张周计划会长得一模一样（用户实测反馈过）。
 */
function withSets(actions: string[], addSets: number, week: number): string[] {
  if (!addSets) return actions.slice()
  return actions.map((a) => {
    // 有「N组」的力量类动作：直接加组数
    if (/\d+\s*组/.test(a)) {
      return a.replace(/(\d+)\s*组/, (_m, n: string) => String(Number(n) + addSets) + '组')
    }
    // 跑步这类只有时长的动作改不了组数。
    // 引擎的进阶说明是「时长不变、略微提速」，这里把它显式写出来，
    // 否则四周的训练内容会一模一样（用户反馈过）。
    if (/分钟/.test(a)) {
      const suffix = week === 3 ? '（再提速，缩短组间间歇）' : '（比上周略提速）'
      return a + suffix
    }
    // 饮食记录这种日常习惯项不加量
    return a
  })
}

/** 严重程度降一档，用于综合强化日 */
function lighterSeverity(sev: string): string {
  if (sev === '重度') return '中度'
  if (sev === '中度') return '轻度'
  return '轻度'
}

/**
 * 生成四周计划 —— 与引擎 plans.json 的真实结构 1:1 对齐。
 *
 * 真实产出每周是 4 天：前 3 天是重点提升项各练一次，
 * 第 4 天是「综合强化日」（用第一个主攻项降一档强度，并带备注）。
 */
function buildWeeks(focus: { item: string; severity: string }[]): PlanWeek[] {
  if (!focus.length) return []
  const weeks: PlanWeek[] = []
  for (let w = 1; w <= 4; w++) {
    const add = WEEK_ADD_SETS[w]
    const days: PlanDay[] = []

    const pushDay = (item: string, severity: string, note: string) => {
      const lib = ACTION_LIB[normKey(item)]
      if (!lib) return
      const group = severity === '重度' ? lib.重度 : severity === '中度' ? lib.中度 : lib.轻度
      days.push({
        week: w,
        day: days.length + 1,
        item,
        severity,
        minutes: estimateMinutes(group, add),
        setsAdd: add,
        actions: withSets(group, add, w),
        tip: lib.要点,
        note,
      })
    }

    focus.forEach((f) => pushDay(f.item, f.severity, ''))

    // 综合强化日：第一个主攻项，降一档强度，让身体换个刺激
    const first = focus[0]
    pushDay(first.item, lighterSeverity(first.severity), '综合强化：用高一档强度，注意身体反应')

    weeks.push({
      week: w,
      stage: WEEK_STAGE_NAME[w],
      stageNote: WEEK_STAGE_NOTE[w],
      setsAdd: add,
      days,
    })
  }
  return weeks
}

/** 从各项得分推出短板 / 待提升项，与引擎的口径一致 */
function splitItems(
  items: AnalysisItem[],
  peerAvg: Record<string, number>,
): { shorts: ShortItem[]; weaks: ShortItem[] } {
  const shorts: ShortItem[] = []
  const weaks: ShortItem[] = []
  items.forEach((it) => {
    const sev = severityOf(it.score)
    if (!sev || it.score === null) return
    // 明细里只有格式化好的文本（「8.89 秒」），这里取前面的数字
    const num = Number(it.valueText.split(' ')[0])
    const rec: ShortItem = {
      item: it.name,
      value: Number.isFinite(num) ? num : null,
      score: it.score,
      severity: sev,
      peerAvg: typeof peerAvg[normKey(it.name)] === 'number' ? peerAvg[normKey(it.name)] : null,
    }
    if (it.score < 60) shorts.push(rec)
    else weaks.push(rec)
  })
  shorts.sort((a, b) => a.score - b.score)
  weaks.sort((a, b) => a.score - b.score)
  return { shorts, weaks }
}

/** 重点提升：先真短板，不足 3 项用待提升项补（引擎 MAX_FOCUS=3） */
function pickFocus(shorts: ShortItem[], weaks: ShortItem[]): string[] {
  const focus = shorts.slice(0, 3).map((s) => s.item)
  if (focus.length < 3) {
    weaks.slice(0, 3 - focus.length).forEach((w) => focus.push(w.item))
  }
  return focus
}

// ================================================================
//  三个样本：不及格 / 及格 / 优秀
// ================================================================

const PEER_AVG = {
  肺活量: 70,
  '50米跑': 61,
  坐位体前屈: 80,
  立定跳远: 47,
  引体向上: 47,
  一分钟仰卧起坐: 64,
  '800米跑': 47,
  '1000米跑': 52,
}

const SAMPLE_PASS: MyAnalysis = {
  date: '2026-05-30',
  batch: '2025—2026 学年第一学期',
  sex: '女',
  collegeYear: 2,
  totalScore: 65.5,
  grade: '及格',
  beatPercent: 62,
  dimensions: [
    { name: '速度', mine: 74, peer: 46 },
    { name: '力量', mine: 77, peer: 64 },
    { name: '耐力', mine: 10, peer: 47 },
    { name: '柔韧', mine: 85, peer: 86 },
    { name: '心肺', mine: 85, peer: 70 },
  ],
  items: [
    { name: '身高', status: 'measured', statusText: '已测量', valueText: '163 cm', score: null, tier: '—' },
    { name: '体重', status: 'measured', statusText: '已测量', valueText: '52 kg', score: null, tier: '—' },
    { name: '体重指数 BMI', status: 'measured', statusText: '已测量', valueText: '19.6 kg/m²', score: 100, tier: '优秀' },
    { name: '肺活量', status: 'measured', statusText: '已测量', valueText: '3168 mL', score: 85, tier: '良好' },
    { name: '50 米跑', status: 'measured', statusText: '已测量', valueText: '8.89 秒', score: 74, tier: '及格' },
    { name: '坐位体前屈', status: 'measured', statusText: '已测量', valueText: '21.3 cm', score: 85, tier: '良好' },
    { name: '立定跳远', status: 'measured', statusText: '已测量', valueText: '184 cm', score: 80, tier: '良好' },
    { name: '一分钟仰卧起坐', status: 'measured', statusText: '已测量', valueText: '41 次', score: 74, tier: '及格' },
    { name: '800 米跑', status: 'measured', statusText: '已测量', valueText: "5'20\"", score: 10, tier: '不及格' },
  ],
  history: [
    { date: '2024-11-15', score: 58.2, grade: '不及格' },
    { date: '2025-05-20', score: 61.5, grade: '及格' },
    { date: '2025-11-18', score: 63.0, grade: '及格' },
    { date: '2026-05-30', score: 65.5, grade: '及格' },
  ],
  itemTrends: [
    {
      name: '800 米跑',
      points: [
        { date: '2024-11-15', score: 8, grade: '不及格' },
        { date: '2025-05-20', score: 9, grade: '不及格' },
        { date: '2025-11-18', score: 10, grade: '不及格' },
        { date: '2026-05-30', score: 10, grade: '不及格' },
      ],
    },
    {
      name: '50 米跑',
      points: [
        { date: '2024-11-15', score: 68, grade: '及格' },
        { date: '2025-05-20', score: 71, grade: '及格' },
        { date: '2025-11-18', score: 72, grade: '及格' },
        { date: '2026-05-30', score: 74, grade: '及格' },
      ],
    },
    {
      name: '坐位体前屈',
      points: [
        { date: '2024-11-15', score: 79, grade: '良好' },
        { date: '2025-05-20', score: 82, grade: '良好' },
        { date: '2025-11-18', score: 83, grade: '良好' },
        { date: '2026-05-30', score: 85, grade: '良好' },
      ],
    },
    {
      name: '立定跳远',
      points: [
        { date: '2024-11-15', score: 74, grade: '及格' },
        { date: '2025-05-20', score: 76, grade: '良好' },
        { date: '2025-11-18', score: 78, grade: '良好' },
        { date: '2026-05-30', score: 80, grade: '良好' },
      ],
    },
    {
      name: '肺活量',
      points: [
        { date: '2024-11-15', score: 78, grade: '及格' },
        { date: '2025-05-20', score: 80, grade: '良好' },
        { date: '2025-11-18', score: 83, grade: '良好' },
        { date: '2026-05-30', score: 85, grade: '良好' },
      ],
    },
  ],
}

const SAMPLE_FAIL: MyAnalysis = {
  date: '2026-05-30',
  batch: '2025—2026 学年第一学期',
  sex: '男',
  collegeYear: 1,
  totalScore: 55.1,
  grade: '不及格',
  beatPercent: 24,
  dimensions: [
    { name: '速度', mine: 52, peer: 61 },
    { name: '力量', mine: 38, peer: 47 },
    { name: '耐力', mine: 41, peer: 52 },
    { name: '柔韧', mine: 60, peer: 80 },
    { name: '心肺', mine: 45, peer: 70 },
  ],
  items: [
    { name: '身高', status: 'measured', statusText: '已测量', valueText: '174 cm', score: null, tier: '—' },
    { name: '体重', status: 'measured', statusText: '已测量', valueText: '71 kg', score: null, tier: '—' },
    { name: '体重指数 BMI', status: 'measured', statusText: '已测量', valueText: '23.5 kg/m²', score: 100, tier: '优秀' },
    { name: '肺活量', status: 'measured', statusText: '已测量', valueText: '3100 mL', score: 45, tier: '不及格' },
    { name: '50 米跑', status: 'measured', statusText: '已测量', valueText: '8.2 秒', score: 52, tier: '不及格' },
    { name: '坐位体前屈', status: 'measured', statusText: '已测量', valueText: '6.5 cm', score: 60, tier: '及格' },
    { name: '立定跳远', status: 'measured', statusText: '已测量', valueText: '198 cm', score: 38, tier: '不及格' },
    { name: '引体向上', status: 'missing', statusText: '缺测', valueText: '—', score: null, tier: '缺测' },
    { name: '1000 米跑', status: 'measured', statusText: '已测量', valueText: "4'35\"", score: 41, tier: '不及格' },
  ],
  history: [
    { date: '2025-05-20', score: 52.8, grade: '不及格' },
    { date: '2025-11-18', score: 54.0, grade: '不及格' },
    { date: '2026-05-30', score: 55.1, grade: '不及格' },
  ],
  itemTrends: [
    {
      name: '立定跳远',
      points: [
        { date: '2025-05-20', score: 32, grade: '不及格' },
        { date: '2025-11-18', score: 35, grade: '不及格' },
        { date: '2026-05-30', score: 38, grade: '不及格' },
      ],
    },
    {
      name: '1000 米跑',
      points: [
        { date: '2025-05-20', score: 38, grade: '不及格' },
        { date: '2025-11-18', score: 40, grade: '不及格' },
        { date: '2026-05-30', score: 41, grade: '不及格' },
      ],
    },
    {
      name: '50 米跑',
      points: [
        { date: '2025-05-20', score: 48, grade: '不及格' },
        { date: '2025-11-18', score: 50, grade: '不及格' },
        { date: '2026-05-30', score: 52, grade: '不及格' },
      ],
    },
  ],
}

const SAMPLE_EXCELLENT: MyAnalysis = {
  date: '2026-05-30',
  batch: '2025—2026 学年第一学期',
  sex: '男',
  collegeYear: 3,
  totalScore: 92.5,
  grade: '优秀',
  beatPercent: 97,
  dimensions: [
    { name: '速度', mine: 92, peer: 61 },
    { name: '力量', mine: 88, peer: 47 },
    { name: '耐力', mine: 90, peer: 52 },
    { name: '柔韧', mine: 95, peer: 80 },
    { name: '心肺', mine: 96, peer: 70 },
  ],
  items: [
    { name: '身高', status: 'measured', statusText: '已测量', valueText: '178 cm', score: null, tier: '—' },
    { name: '体重', status: 'measured', statusText: '已测量', valueText: '68 kg', score: null, tier: '—' },
    { name: '体重指数 BMI', status: 'measured', statusText: '已测量', valueText: '21.5 kg/m²', score: 100, tier: '优秀' },
    { name: '肺活量', status: 'measured', statusText: '已测量', valueText: '4800 mL', score: 96, tier: '优秀' },
    { name: '50 米跑', status: 'measured', statusText: '已测量', valueText: '7.0 秒', score: 92, tier: '优秀' },
    { name: '坐位体前屈', status: 'measured', statusText: '已测量', valueText: '23.0 cm', score: 95, tier: '优秀' },
    { name: '立定跳远', status: 'measured', statusText: '已测量', valueText: '262 cm', score: 88, tier: '良好' },
    { name: '引体向上', status: 'measured', statusText: '已测量', valueText: '15 次', score: 100, tier: '优秀' },
    { name: '1000 米跑', status: 'measured', statusText: '已测量', valueText: "3'25\"", score: 90, tier: '优秀' },
  ],
  history: [
    { date: '2024-11-15', score: 86.0, grade: '良好' },
    { date: '2025-05-20', score: 89.5, grade: '良好' },
    { date: '2025-11-18', score: 91.0, grade: '优秀' },
    { date: '2026-05-30', score: 92.5, grade: '优秀' },
  ],
  itemTrends: [
    {
      name: '立定跳远',
      points: [
        { date: '2024-11-15', score: 80, grade: '良好' },
        { date: '2025-05-20', score: 83, grade: '良好' },
        { date: '2025-11-18', score: 85, grade: '良好' },
        { date: '2026-05-30', score: 88, grade: '良好' },
      ],
    },
    {
      name: '1000 米跑',
      points: [
        { date: '2024-11-15', score: 82, grade: '良好' },
        { date: '2025-05-20', score: 85, grade: '良好' },
        { date: '2025-11-18', score: 88, grade: '良好' },
        { date: '2026-05-30', score: 90, grade: '优秀' },
      ],
    },
    {
      name: '肺活量',
      points: [
        { date: '2024-11-15', score: 88, grade: '良好' },
        { date: '2025-05-20', score: 91, grade: '优秀' },
        { date: '2025-11-18', score: 94, grade: '优秀' },
        { date: '2026-05-30', score: 96, grade: '优秀' },
      ],
    },
    {
      name: '引体向上',
      points: [
        { date: '2024-11-15', score: 90, grade: '优秀' },
        { date: '2025-05-20', score: 94, grade: '优秀' },
        { date: '2025-11-18', score: 97, grade: '优秀' },
        { date: '2026-05-30', score: 100, grade: '优秀' },
      ],
    },
  ],
}

/** 由分析结果推出建议（走和引擎相同的规则） */
function adviceOf(analysis: MyAnalysis): MyAdvice {
  const { shorts, weaks } = splitItems(analysis.items, PEER_AVG)
  const focus = pickFocus(shorts, weaks)
  const focusWithSeverity = focus.map((name) => {
    const hit = shorts.concat(weaks).filter((s) => s.item === name)[0]
    return { item: name, severity: hit ? hit.severity : '轻度' }
  })
  const weeks = buildWeeks(focusWithSeverity)
  return {
    focus,
    shorts,
    weaks,
    weeks,
    note: focus.length
      ? '第 1-2 周以适应为主，动作标准优先于数量；第 2-3 周逐步加组，第 4 周减量后复测。每周至少休息 2 天，训练后必须拉伸。'
      : '无短板，维持现状即可',
    disclaimer: '本方案由规则引擎生成（动作库 × 项目 × 严重程度），仅作锻炼参考；如有伤病请遵医嘱。',
  }
}

/** 深拷贝，避免调用方改到固定样本 */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** 用报告 ID 选样本，方便开发时看三种状态 */
type Sample = 'pass' | 'fail' | 'excellent'

const pick = (reportId: string): Sample => {
  if (reportId.indexOf('fail') >= 0) return 'fail'
  if (reportId.indexOf('excellent') >= 0) return 'excellent'
  return 'pass'
}

function analysisOf(reportId: string): MyAnalysis {
  const which = pick(reportId)
  if (which === 'fail') return clone(SAMPLE_FAIL)
  if (which === 'excellent') return clone(SAMPLE_EXCELLENT)
  return clone(SAMPLE_PASS)
}

export const mockAnalysisService: AnalysisService = {
  async getMyAnalysis(reportId) {
    return analysisOf(reportId)
  },
  async getMyAdvice(reportId) {
    return adviceOf(analysisOf(reportId))
  },
}

/** 开发时确认动作库覆盖情况的辅助导出（页面不直接用） */
export const actionLibraryItems = Object.keys(ACTION_LIB)
