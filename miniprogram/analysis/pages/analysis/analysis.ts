import { analysisService } from '../../../services/analysis.service'
import { loadResource, invalidateResource } from '../../../utils/resource'
import type { PeerComparison } from '../../../models/analysis'
import { routes } from '../../../utils/navigation'
import { comparisonOptions, distributionOptions, comparisonDimensions } from './chart-options'

function presentAnalysis(value: PeerComparison) {
  const dimensions = comparisonDimensions(value)
  const first = value.itemTrends[0]
  return {
    ...value,
    totalScoreText: value.mine === null ? '—' : String(value.mine),
    averageText: value.average === null ? '—' : String(value.average),
    dimensions,
    hasPeerDimensions: dimensions.length >= 3 && dimensions.every(d => d.peer !== null),
    comparisonOption: comparisonOptions(value),
    distributionOption: distributionOptions(value),
    hasDistribution: value.grades.some(g => g.count > 0),
    activeTrend: first ? first.name : '',
    activeTrendPoints: first ? first.points : [],
    historyPages: Math.max(1, Math.ceil(value.historyTotal / 20)),
  }
}

Component({
  data: {
    loading: true,
    error: '',
    reportId: '',
    noData: false,
    scope: 'grade' as 'grade' | 'class',
    historyPage: 1,
    view: null as ReturnType<typeof presentAnalysis> | null,
  },
  methods: {
    onLoad(query: Record<string, string>) {
      this.setData({ reportId: query.reportId || '' })
      void this.refresh()
    },
    onUnload() { invalidateResource(this) },
    async refresh() {
      await loadResource(this,
        () => analysisService.getMyComparison(this.data.reportId, this.data.scope, this.data.historyPage),
        value => this.setData(value),
        value => ({view: presentAnalysis(value), noData: false}),
      )
    },
    switchScope(event: WechatMiniprogram.CustomEvent<{value: string}>) {
      const scope = event.detail.value
      if ((scope !== 'grade' && scope !== 'class') || scope === this.data.scope) return
      this.setData({scope, historyPage: 1})
      void this.refresh()
    },
    previousHistory() { this.changeHistory(this.data.historyPage - 1) },
    nextHistory() { this.changeHistory(this.data.historyPage + 1) },
    changeHistory(page: number) {
      if (this.data.loading || page < 1 || page > (this.data.view?.historyPages || 1)) return
      this.setData({historyPage: page})
      void this.refresh()
    },
    switchTrend(event: WechatMiniprogram.CustomEvent<{value: string}>) {
      const view = this.data.view
      const target = view?.itemTrends.find(t => t.name === event.detail.value)
      if (view && target) this.setData({view: {...view, activeTrend: target.name, activeTrendPoints: target.points}})
    },
    goAdvice() {
      wx.navigateTo({url: routes.advice + '?reportId=' + encodeURIComponent(this.data.reportId)})
    },
  },
})
