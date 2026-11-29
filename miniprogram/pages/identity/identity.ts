import { navigate, routes } from '../../utils/navigation'
import { loadResource, invalidateResource } from '../../utils/resource'
import type { Student } from '../../models/fitness'
import { identityService } from '../../services/identity.service'
Component({
  data: { loading: true, error: '', routes, student: null as Student | null, guideVisible:false },
  methods: {
    onLoad(query: Record<string, string>) {
      void query
      void this.refresh()
    },
    onUnload() { invalidateResource(this) },
    async refresh() {
      await loadResource(this, () => identityService.getStudent(),
        (value) => this.setData(value), (student) => ({ student }))
    },
    showGuide() { this.setData({guideVisible:true}) },
    closeGuide() { this.setData({guideVisible:false}) },
    go(event: WechatMiniprogram.TouchEvent) {
      const url: unknown = event.currentTarget.dataset.url
      if (typeof url === 'string') navigate(url)
    },
    
  },
})

