import { navigate, routes } from '../../utils/navigation'
import { loadResource, invalidateResource } from '../../utils/resource'
import type { FitnessReport } from '../../models/fitness'
import { resultService } from '../../services/result.service'
Component({
  data: { loading: true, error: '', routes, id: '', report: null as FitnessReport | null },
  methods: {
    onLoad(query: Record<string, string>) {
      this.setData({ id: query.id || '' })
      void this.refresh()
    },
    onUnload() { invalidateResource(this) },
    async refresh() {
      await loadResource(this, () => resultService.getReport(this.data.id),
        (value) => this.setData(value), (report) => ({ report }))
    },
    go(event: WechatMiniprogram.TouchEvent) {
      const url: unknown = event.currentTarget.dataset.url
      if (typeof url === 'string') navigate(url)
    },
    
  },
})

