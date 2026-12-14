import {teacherQueryService} from '../../services/query.service'
import type { AdminSession } from '../../models'
import { stateText, retire } from '../../view'
import { invalidateResource } from '../../../utils/resource'
import { getErrorMessage } from '../../../services/service-error'
import { authService } from '../../../services/auth.service'
import { getImpersonation, getPlatformSession } from '../../../services/cloud-client'
Component({
  data: {
    page:1,total:0,pageSize:20,loading: true,
    loaded:false,refreshing:false,refreshError:'',
    error: '',
    today: '',
    sessions: [] as (AdminSession & { stateText: string })[],
    counts: { booked: 0, checkedIn: 0 },
    pendingExemptions: 0,
    canReviewExemptions: false,
  },
  methods: {
    onShow() {
      const roles = getPlatformSession()?.roles ?? []
      this.setData({canReviewExemptions:roles.includes('administrator')&&!roles.includes('super_administrator')&&!getImpersonation()})
      void this.refresh()
    },
    onHide(){invalidateResource(this)},
    onUnload() {
      retire(this)
    },
    async refresh() {
      const silent = this.data.loaded && !this.data.error
      this.setData(silent ? { refreshing: true, refreshError: '' } : { loading: true, error: '', refreshError: '' })
      try {
        // 角标失败不影响工作台主体，降级为 0。
        const [result, pending] = await Promise.all([
          teacherQueryService.workbench(this.data.page),
          Promise.resolve(0),
        ])
        this.setData({
          loading: false, refreshing: false, refreshError: '', loaded: true, today: result.day,
          sessions: result.items.map(item => ({...item, stateText: stateText[item.state]})),
          counts: result.counts, total: result.total, pendingExemptions: pending,
        })
      } catch (error) {
        this.setData(silent
          ? { refreshing: false, refreshError: getErrorMessage(error) }
          : { loading: false, refreshing: false, error: getErrorMessage(error) })
      }
    },
    exemptReview() {
      if (!this.data.canReviewExemptions) return
      wx.navigateTo({ url: '/admin/pages/exempt-review/exempt-review' })
    },
    previous(){if(!this.data.loading&&!this.data.refreshing&&this.data.page>1){this.setData({page:this.data.page-1});void this.refresh()}},
    next(){if(!this.data.loading&&!this.data.refreshing&&this.data.page*20<this.data.total){this.setData({page:this.data.page+1});void this.refresh()}},
    scan() {
      wx.navigateTo({ url: '/admin/pages/checkin/checkin' })
    },
    bookings(event: WechatMiniprogram.TouchEvent) {
      const id = event.currentTarget.dataset.id
      wx.navigateTo({
        url:
          '/admin/pages/bookings/bookings' +
          (typeof id === 'string'
            ? '?sessionId=' + encodeURIComponent(id)
            : ''),
      })
    },
    switchIdentity() {
      void authService.logout().catch(() => {})
      wx.reLaunch({ url: '/pages/login/login' })
    },
  },
})
