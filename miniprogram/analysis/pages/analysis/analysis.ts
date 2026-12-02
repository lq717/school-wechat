import { analysisService } from '../../../services/analysis.service'
import { loadResource, invalidateResource } from '../../../utils/resource'
import type { MyAnalysis, HistoryPoint } from '../../../models/analysis'
import { routes } from '../../../utils/navigation'

/**
 * 不算「测试项目」的项：身高、体重、BMI。
 * 它们不是评分项目，已经在成绩页的「身体指标」三格里展示，
 * 这里筛掉，避免同一个数据在成绩页和数据分析页各出现一次。
 */
const NON_TEST_ITEMS = ['身高', '体重', '体重指数 BMI']

/** 档位 → 样式类 */
const TIER_CLASS: Record<string, string> = {
  优秀: 'good',
  良好: 'good',
  及格: 'warn',
  不及格: 'bad',
  缺测: 'muted',
  待评定: 'muted',
  '—': 'muted',
}

/** 等级 → 样式类 */
const GRADE_CLASS: Record<string, string> = {
  优秀: 'excellent',
  良好: 'good',
  及格: 'pass',
  不及格: 'fail',
}

/** 视图加工：分数和样式类在 TS 里算好，WXML 只做展示 */
function presentAnalysis(value: MyAnalysis) {
  const trends = (value.itemTrends || []).map((t) => ({ name: t.name, points: t.points }))
  const first = trends.length ? trends[0] : null

  return {
    date: value.date,
    totalScoreText: value.totalScore === null ? '—' : String(value.totalScore),
    grade: value.grade,
    gradeClass: GRADE_CLASS[value.grade] || 'muted',

    dimensions: value.dimensions.map((d) => ({ name: d.name, mine: d.mine, peer: d.peer })),
    history: value.history || [],

    // 全部测试项目（不含身高体重 BMI）
    allItems: value.items
      .filter((it) => NON_TEST_ITEMS.indexOf(it.name) < 0)
      .map((it) => ({
        name: it.name,
        valueText: it.valueText,
        // 0 分是有效分数，不能用 `|| '—'`
        scoreText: it.score === null ? '—' : String(it.score),
        tier: it.tier,
        tierClass: TIER_CLASS[it.tier] || 'muted',
      })),
    hasItems: value.items.some((it) => NON_TEST_ITEMS.indexOf(it.name) < 0),

    itemTrends: trends,
    activeTrend: first ? first.name : '',
    activeTrendPoints: first ? first.points : ([] as HistoryPoint[]),
    hasTrendTabs: trends.length > 0,
  }
}

Component({
  data: {
    loading: true,
    error: '',
    reportId: '',
    noData: false,
    view: null as ReturnType<typeof presentAnalysis> | null,
  },
  methods: {
    onLoad(query: Record<string, string>) {
      this.setData({ reportId: query.reportId || '' })
      void this.refresh()
    },
    onUnload() {
      invalidateResource(this)
    },
    async refresh() {
      await loadResource(
        this,
        () => analysisService.getMyAnalysis(this.data.reportId),
        (value) => this.setData(value),
        (value) => ({ view: value ? presentAnalysis(value) : null, noData: !value }),
      )
    },
    /** 切换「项目变化趋势」看哪个项目 */
    switchTrend(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const name = String(event.detail.value || '')
      const view = this.data.view
      if (!view) return
      const target = view.itemTrends.filter((t) => t.name === name)[0]
      if (!target) return
      this.setData({ view: { ...view, activeTrend: name, activeTrendPoints: target.points } })
    },
    goAdvice() {
      wx.navigateTo({
        url: routes.advice + '?reportId=' + encodeURIComponent(this.data.reportId),
      })
    },
  },
})
