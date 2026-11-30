import { analysisService } from '../../services/analysis.service'
import { loadResource, invalidateResource } from '../../utils/resource'
import type { MyAdvice } from '../../models/analysis'

/** 严重程度 → 样式类 */
const SEV_CLASS: Record<string, string> = {
  重度: 'bad',
  中度: 'warn',
  轻度: 'muted',
}

function presentAdvice(value: MyAdvice) {
  const list = value.list.map((a) => ({
    item: a.item,
    scoreText: String(a.score),
    severity: a.severity,
    sevClass: SEV_CLASS[a.severity] || 'muted',
    gap: a.gap,
    actions: a.actions,
    tip: a.tip,
  }))
  return {
    summary: value.summary,
    list,
    empty: list.length === 0,
    count: list.length,
  }
}

Component({
  data: {
    loading: true,
    error: '',
    reportId: '',
    empty: false,
    view: null as ReturnType<typeof presentAdvice> | null,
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
        () => analysisService.getMyAdvice(this.data.reportId),
        (value) => this.setData(value),
        (value) => {
          const presented = presentAdvice(value)
          return { view: presented, empty: presented.empty }
        },
      )
    },
  },
})
