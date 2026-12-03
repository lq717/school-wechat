import {navigate,routes} from '../../utils/navigation'
import type { AdminContact } from '../../models/support'
import { supportService } from '../../services/support.service'
import { loadResource, invalidateResource } from '../../utils/resource'
Component({
  properties: { visible: Boolean },
  data: { loading: false, error: '', contact: null as AdminContact | null, hasContact: false },
  observers: {
    visible(visible: boolean) { if (visible) void this.loadContact(); else invalidateResource(this) },
  },
  lifetimes: { detached() { invalidateResource(this) } },
  methods: {
    async loadContact() {
      await loadResource(this, () => supportService.getAdminContact(), value => this.setData(value), contact => ({
        contact, hasContact: [contact.phone, contact.wechat, contact.email, contact.office].some(value => !!value.trim()),
      }))
    },
    submitProblem() { this.triggerEvent('close');navigate(routes.feedback) },
    myFeedback() { this.triggerEvent('close');navigate(routes.feedback+'?tab=mine') },
    close() { this.triggerEvent('close') },
    callPhone() {
      const phoneNumber = this.data.contact?.phone.trim()
      if (!phoneNumber) return
      wx.makePhoneCall({ phoneNumber, fail: () => wx.showToast({ title: '未能拨打，可稍后再试', icon: 'none' }) })
    },
    copyContact(event: WechatMiniprogram.TouchEvent) {
      const field: unknown = event.currentTarget.dataset.field
      if (field !== 'wechat' && field !== 'email') return
      const data = this.data.contact?.[field].trim()
      if (!data) return
      wx.setClipboardData({ data, success: () => wx.showToast({ title: '已复制', icon: 'success' }),
        fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }) })
    },
  },
})
