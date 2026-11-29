import { navigate, routes, syncTabBar } from '../../utils/navigation'
import { loadResource, invalidateResource } from '../../utils/resource'
import type { Student } from '../../models/fitness'
import { identityService } from '../../services/identity.service'
import { authService } from '../../services/auth.service'
Component({
  data: { loading: true, error: '', routes, student: null as Student | null, contactVisible: false },
  methods: {
    onLoad(query: Record<string, string>) {
      void query
    },
    onShow() { syncTabBar(this); void this.refresh() },
    onHide() { this.setData({ contactVisible: false }) },
    onUnload() { invalidateResource(this) },
    async refresh() {
      await loadResource(this, () => identityService.getStudent(),
        (value) => this.setData(value), (student) => ({ student }))
    },
    go(event: WechatMiniprogram.TouchEvent) {
      const url: unknown = event.currentTarget.dataset.url
      if (typeof url === 'string') navigate(url)
    },
    openContact() { this.setData({ contactVisible: true }) },
    closeContact() { this.setData({ contactVisible: false }) },
    switchIdentity() { void authService.logout().catch(() => {}); wx.reLaunch({url:'/pages/login/login'}) },
    
  },
})

