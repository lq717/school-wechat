import type {
  AnalysisService,
  MyAdvice,
  MyAnalysis,
  Advice,
} from '../../models/analysis'

/**
 * 分析数据的 Mock 实现。
 *
 * 样本取自 analysis 模块的真实产出结构（一个及格、一个不及格的典型样本），
 * 字段名和取值口径与 `frontend.json` 一致。
 *
 * 接入真实数据时：实现同一个 `AnalysisService` 接口，
 * 在 `services/analysis.service.ts` 里换掉这一个绑定即可，页面不用改。
 */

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
    { name: '50 米跑', status: 'measured', statusText: '已测量', valueText: "8.89 秒", score: 74, tier: '及格' },
    { name: '坐位体前屈', status: 'measured', statusText: '已测量', valueText: '21.3 cm', score: 85, tier: '良好' },
    { name: '立定跳远', status: 'measured', statusText: '已测量', valueText: '184 cm', score: 80, tier: '良好' },
    { name: '一分钟仰卧起坐', status: 'measured', statusText: '已测量', valueText: '41 次', score: 74, tier: '及格' },
    { name: '800 米跑', status: 'measured', statusText: '已测量', valueText: "6'00\"", score: 10, tier: '不及格' },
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
}

const ADVICE_PASS: MyAdvice = {
  summary: '整体及格，但 800 米跑拖了后腿，补上来总分能再上一个台阶。',
  list: [
    {
      item: '800 米跑',
      score: 10,
      severity: '重度',
      gap: '单项 10 分，严重低于及格线。这是唯一的重度短板，优先补。',
      actions: [
        '快走 + 慢跑交替 20 分钟',
        '匀速慢跑 15 分钟（能说话的速度）',
        '400 米间歇跑 4 组（快跑 1 圈 + 慢走半圈）',
      ],
      tip: '控制呼吸节奏（两步一吸两步一呼），跑后必须拉伸小腿和大腿。',
    },
    {
      item: '50 米跑',
      score: 74,
      severity: '轻度',
      gap: '已经及格，但离良好还差 6 分，属于「稍微练练就上来」。',
      actions: ['60 米全力冲刺 5 组', '坡度冲刺 4 组 × 40 米', '牵引跑 3 组 × 30 米'],
      tip: '起跑前脚掌着地，身体前倾 15-20 度，组间充分休息 2-3 分钟。',
    },
    {
      item: '一分钟仰卧起坐',
      score: 74,
      severity: '轻度',
      gap: '已经及格，提升空间在核心力量。',
      actions: ['负重仰卧起坐 4 组 × 25 次', '悬垂举腿 3 组 × 12 次', 'V 字支撑 3 组 × 40 秒'],
      tip: '靠腹部发力，不要用手拉脖子，每组间休息 45 秒。',
    },
  ],
}

const ADVICE_FAIL: MyAdvice = {
  summary: '四项不及格，先抓立定跳远和引体向上 —— 这两项提分最快。',
  list: [
    {
      item: '立定跳远',
      score: 38,
      severity: '重度',
      gap: '单项 38 分，距及格线还差 22 分。下肢爆发力不足是主因。',
      actions: ['双腿深蹲 3 组 × 15 次', '原地纵跳 3 组 × 10 次', '台阶单腿蹬伸 2 组 × 10 次/腿'],
      tip: '落地时屈膝缓冲，起跳时摆臂配合，每组间休息 60-90 秒。',
    },
    {
      item: '1000 米跑',
      score: 41,
      severity: '重度',
      gap: '单项 41 分，耐力明显不足。',
      actions: ['快走 + 慢跑交替 20 分钟', '匀速慢跑 15 分钟', '600 米间歇跑 5 组'],
      tip: '控制呼吸节奏，跑后必须拉伸小腿和大腿。',
    },
    {
      item: '肺活量',
      score: 45,
      severity: '中度',
      gap: '单项 45 分，低于及格线。',
      actions: ['腹式呼吸训练 3 组 × 10 次', '吹气球 3 组', '游泳或慢跑 30 分钟'],
      tip: '吸气时腹部鼓起，呼气时缓慢均匀，每天练 10 分钟。',
    },
  ],
}

/** 深拷贝，避免调用方改到固定样本 */
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

/** 用报告 ID 决定返回哪套样本，方便开发时看两种状态 */
const pick = (reportId: string): boolean => {
  // 约定：id 里含 fail 的走不及格样本，其他走及格样本
  return reportId.indexOf('fail') < 0
}

function analysisOf(reportId: string, passed: boolean): MyAnalysis {
  const base = passed ? SAMPLE_PASS : SAMPLE_FAIL
  const result = clone(base)
  // reportId 只用于选样本，暂不参与其他字段
  void reportId
  return result
}

function adviceOf(passed: boolean): MyAdvice {
  return clone(passed ? ADVICE_PASS : ADVICE_FAIL)
}

export const mockAnalysisService: AnalysisService = {
  async getMyAnalysis(reportId) {
    return analysisOf(reportId, pick(reportId))
  },
  async getMyAdvice(reportId) {
    return adviceOf(pick(reportId))
  },
}

/** 供开发时确认样本可用的导出（页面不应直接用） */
export const mockSamples: { pass: Advice[]; fail: Advice[] } = {
  pass: ADVICE_PASS.list,
  fail: ADVICE_FAIL.list,
}
