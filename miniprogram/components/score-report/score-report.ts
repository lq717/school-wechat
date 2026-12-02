import type { FitnessReport } from '../../models/fitness'
import { evaluateReport } from '../../domain/scoring'
import type { ScoreRow } from '../../domain/scoring'

/** 排名项：标签 + 前百分之几 */
interface RankLine {
  label: string
  value: number
}

/** 身体指标卡（身高/体重/BMI） */
interface BodyMetric {
  label: string
  value: string
  unit: string
  /** 同龄中位数，没有就是空串（不显示这一行） */
  peer: string
}

/** 重点单项卡（肺活量、力量、耐力） */
interface KeyItem {
  id: string
  name: string
  grade: string
  scoreText: string
  value: string
  unit: string
  peer: string
  /** 档位对应的样式类（英文，WXSS 选择器不能用中文） */
  tone: string
}

/** 档位 → 徽标样式类。复用表格已有的 .success/.warning/.danger/.neutral */
const GRADE_TONE_BADGE: Record<string, string> = {
  优秀: 'success',
  良好: 'success',
  及格: 'warning',
  不及格: 'danger',
  缺测: 'neutral',
  待评定: 'neutral',
  待完善: 'neutral',
}

/** 这三项属于「身体指标」，在上方的三格里展示，不进明细表格 */
const BODY_METRIC_IDS = ['height', 'weight', 'bmi']

/** 等级 → 卡面配色 */
const GRADE_TONE: Record<string, string> = {
  优秀: 'excellent',
  良好: 'good',
  及格: 'pass',
  不及格: 'fail',
}

/** 把排名百分位排成列表（只输出有值的项） */
function rankLines(report: FitnessReport | null): RankLine[] {
  const ranks = report && report.baseline && report.baseline.ranks
  if (!ranks) return []
  const out: RankLine[] = []
  const push = (label: string, v: number | undefined) => {
    if (typeof v === 'number' && isFinite(v) && v > 0 && v <= 100) {
      out.push({ label: label, value: Math.max(1, Math.round(v)) })
    }
  }
  push('班级', ranks.class)
  push('年级', ranks.grade)
  push('全校', ranks.school)
  push('全市', ranks.city)
  push('全省', ranks.province)
  return out
}

/** 从明细行取一项，算成卡片数据 */
function cardOf(rows: ScoreRow[], id: string, medians?: Record<string, number>) {
  const row = rows.filter((r) => r.id === id)[0]
  if (!row) return null
  const peerVal = medians ? medians[id] : undefined
  return {
    value: row.valueText,
    unit: row.unit,
    grade: row.grade,
    scoreText: row.score === null ? '—' : String(row.score),
    peer: typeof peerVal === 'number' && isFinite(peerVal) ? String(peerVal) : '',
  }
}

Component({
  options: { multipleSlots: true },
  properties: {
    report: Object,
    /**
     * 紧凑模式：只显示评分卡和身体指标，不显示单项卡、明细表格和评分标准弹层。
     * 成绩页（体测成绩）用紧凑模式；单次体测详情页需要完整明细，不传这个属性。
     */
    compact: { type: Boolean, value: false },
  },
  data: {
    assessment: null as ReturnType<typeof evaluateReport> | null,
    selected: null as ScoreRow | null,
    selectedNote: '',
    popup: false,
    // 卡面数据
    gradeTone: 'pass',
    totalText: '—',
    totalPlaceholder: true,
    hasDelta: false,
    deltaText: '',
    ranks: [] as RankLine[],
    hasRanks: false,
    /** 「距离下一档」进度，compact 模式才显示 */
    gap: null as null | { text: string; percent: number; fromLabel: string; from: number; toLabel: string; to: number },
    /** 本次统计：已测 / 缺测 / 待核 */
    statsText: '',
    /** 明细表格的行。身高/体重/BMI 已经在上面三格里展示了，表格里不再重复 */
    tableRows: [] as ReturnType<typeof evaluateReport>['rows'],
    bodyMetrics: [] as BodyMetric[],
    keyItems: [] as KeyItem[],
  },
  observers: {
    report(report: FitnessReport | null) {
      const assessment = report && Array.isArray(report.items) ? evaluateReport(report) : null
      const medians = report && report.baseline ? report.baseline.medians : undefined
      this.setData({
        assessment,
        popup: false,
        selected: null,
        gradeTone: assessment ? (GRADE_TONE[assessment.grade] || 'pass') : 'pass',
        totalText: assessment && assessment.totalScore !== null ? String(assessment.totalScore) : '—',
        totalPlaceholder: !assessment || assessment.totalScore === null,
        ...this.buildDelta(report),
        ...this.buildRanks(report),
        ...this.buildCards(assessment, medians),
        ...this.buildGap(assessment),
        tableRows: assessment
          ? assessment.rows.filter((r) => BODY_METRIC_IDS.indexOf(r.id) < 0)
          : [],
      })
    },
  },
  methods: {
    buildDelta(report: FitnessReport | null) {
      const delta = report && report.baseline ? report.baseline.delta : undefined
      if (typeof delta !== 'number' || !isFinite(delta) || delta === 0) {
        return { hasDelta: false, deltaText: '' }
      }
      // 正数进步、负数下降；0 不显示，避免「较上次 +0」这种废话
      return {
        hasDelta: true,
        deltaText: (delta > 0 ? '较上次 +' : '较上次 −') + Math.abs(delta),
      }
    },

    buildRanks(report: FitnessReport | null) {
      const ranks = rankLines(report)
      return { ranks, hasRanks: ranks.length > 0 }
    },

    buildCards(
      assessment: ReturnType<typeof evaluateReport> | null,
      medians?: Record<string, number>,
    ) {
      if (!assessment || assessment.recognitionText) return { bodyMetrics: [] as BodyMetric[], keyItems: [] as KeyItem[] }
      const rows = assessment.rows

      const bodyMetrics: BodyMetric[] = []
      const addBody = (id: string, label: string) => {
        const c = cardOf(rows, id, medians)
        if (!c) return
        bodyMetrics.push({ label, value: c.value, unit: c.unit, peer: c.peer })
      }
      addBody('height', '身高')
      addBody('weight', '体重')
      addBody('bmi', 'BMI')

      // 重点单项：肺活量 / 力量 / 耐力。性别决定后两项存在哪个
      const keyIds = ['vital', 'pullup', 'situp', 'run1000', 'run800']
      const keyItems: KeyItem[] = []
      keyIds.forEach((id) => {
        const row = rows.filter((r) => r.id === id)[0]
        if (!row) return
        const c = cardOf(rows, id, medians)
        if (!c) return
        keyItems.push({
          id,
          name: row.name,
          grade: c.grade,
          scoreText: c.scoreText,
          value: c.value,
          unit: c.unit,
          peer: c.peer,
          tone: GRADE_TONE_BADGE[c.grade] || 'neutral',
        })
      })

      return { bodyMetrics, keyItems }
    },

    /** 距离下一档还差多少分 + 本次已测/缺测统计 */
    buildGap(assessment: ReturnType<typeof evaluateReport> | null) {
      if (!assessment) return { gap: null, statsText: '' }
      if (assessment.recognitionText) return { gap: null, statsText: '本次为免测认定成绩' }
      const rows = assessment.rows
      const measured = rows.filter((r) => r.weight > 0 && r.score !== null).length
      const missing = rows.filter((r) => r.weight > 0 && r.score === null && r.grade === '缺测').length
      const pending = rows.filter((r) => r.weight > 0 && r.score === null && r.grade !== '缺测').length
      const parts = ['已测 ' + measured + ' 项']
      if (missing) parts.push('缺测 ' + missing + ' 项')
      if (pending) parts.push('待核 ' + pending + ' 项')
      const statsText = parts.join(' · ')

      const total = assessment.totalScore
      if (total === null) return { gap: null, statsText }

      // 档位线：60 及格 / 80 良好 / 90 优秀
      const bands = [
        { from: 0, to: 60, fromLabel: '不及格', toLabel: '及格' },
        { from: 60, to: 80, fromLabel: '及格', toLabel: '良好' },
        { from: 80, to: 90, fromLabel: '良好', toLabel: '优秀' },
      ]
      const band = bands.filter((b) => total >= b.from && total < b.to)[0]
      if (!band) {
        // 已经优秀（>=90），没有下一档
        return {
          gap: null,
          statsText,
        }
      }
      const percent = Math.max(0, Math.min(100, ((total - band.from) / (band.to - band.from)) * 100))
      return {
        gap: {
          text: '距离「' + band.toLabel + '」还差 ' + Math.round((band.to - total) * 10) / 10 + ' 分',
          percent: Math.round(percent),
          fromLabel: band.fromLabel,
          from: band.from,
          toLabel: band.toLabel,
          to: band.to,
        },
        statsText,
      }
    },

    showStandard(event: WechatMiniprogram.TouchEvent) {
      const selected = this.data.assessment?.rows.find(row => row.id === event.currentTarget.dataset.id)
      if (selected) this.setData({ selected,selectedNote:/^表\s*\d/.test(selected.reason)?'':selected.reason||'此项暂无可用评分', popup: true })
    },
    close() { this.setData({ popup: false }) },
  },
})
