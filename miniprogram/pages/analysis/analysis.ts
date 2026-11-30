import { analysisService } from '../../services/analysis.service'
import { loadResource, invalidateResource } from '../../utils/resource'
import type { MyAnalysis } from '../../models/analysis'
import { routes } from '../../utils/navigation'

/** 档位 → 样式类，避免在 WXML 里写中文类名 */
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
  优秀: 'good',
  良好: 'good',
  及格: 'warn',
  不及格: 'bad',
}

/** 视图加工：分数文案、样式类都在 TS 里算，WXML 只做展示 */
function presentAnalysis(value: MyAnalysis) {
  return {
    date: value.date,
    batch: value.batch,
    sex: value.sex,
    totalScoreText: value.totalScore === null ? '—' : String(value.totalScore),
    grade: value.grade,
    gradeClass: GRADE_CLASS[value.grade] || 'muted',
    beatPercent: value.beatPercent,
    hasBeat: value.beatPercent !== null,
    dimensions: value.dimensions.map((d) => ({
      name: d.name,
      mine: d.mine,
      peer: d.peer,
      /** 群体平均的条用浅色，占满按 100 计算 */
      peerWidth: Math.max(0, Math.min(100, d.peer)),
      mineWidth: Math.max(0, Math.min(100, d.mine)),
    })),
    items: value.items.map((it) => ({
      name: it.name,
      valueText: it.valueText,
      // 0 分是有效分数，不能用 `|| '—'`
      scoreText: it.score === null ? '—' : String(it.score),
      tier: it.tier,
      tierClass: TIER_CLASS[it.tier] || 'muted',
    })),
  }
}

Component({
  data: {
    loading: true,
    error: '',
    reportId: '',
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
        (value) => ({ view: presentAnalysis(value) }),
      )
    },
    goAdvice() {
      wx.navigateTo({
        url: routes.advice + '?reportId=' + encodeURIComponent(this.data.reportId),
      })
    },
  },
})
