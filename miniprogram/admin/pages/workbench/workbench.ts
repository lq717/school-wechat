import {teacherQueryService} from '../../services/query.service'
import type { AdminSession } from '../../models'
import { stateText, retire } from '../../view'
import { loadResource, invalidateResource } from '../../../utils/resource'
import { authService } from '../../../services/auth.service'
Component({
  data: {
    page:1,total:0,pageSize:20,loading: true,
    loaded:false,refreshing:false,refreshError:'',
    error: '',
    today: '',
    sessions: [] as (AdminSession & { stateText: string })[],
    counts: { booked: 0, checkedIn: 0 },
  },
  methods: {
    onShow() {
      void this.refresh()
    },
    onHide(){invalidateResource(this)},
    onUnload() {
      retire(this)
    },
    async refresh() {
      await loadResource(
        this,
        () => teacherQueryService.workbench(this.data.page),
        (value) => this.setData(value),
        result=>({loaded:true,today:result.day,sessions:result.items.map(item=>({...item,stateText:stateText[item.state]})),counts:result.counts,total:result.total}),
        {silent:this.data.loaded && !this.data.error},
      )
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
