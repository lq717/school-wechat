import { pendingRequestId, clearPendingRequest } from '../../utils/pending-request'
import type { Booking, Student } from '../../models/fitness'
import { identityService } from '../../services/identity.service'
import { appointmentService } from '../../services/appointment.service'
import { loadResource, invalidateResource } from '../../utils/resource'
import { bookingPresentation, updateTime } from '../../utils/booking-view'
import { routes } from '../../utils/navigation'

const unloadedPages = new WeakSet<object>()
Component({
  data: { loading: true, error: '', id: '', booking: null as Booking | null, student: null as Student | null, dialog: false, action: '', busy: false, codePopup:false, usableCode:false, statusHint:'', codeStatus:'', nextAction:'', updatedAt:'', refreshing:false, refreshError:'' },
  methods: {
    onLoad(query: Record<string, string>) { this.setData({ id: query.id || '' }) },
    onShow() { void this.refresh(); },
    onHide() { invalidateResource(this);this.setData({codePopup:false}) },
    onUnload() { unloadedPages.add(this);invalidateResource(this) },
    async refresh(quiet=false) {
      if (unloadedPages.has(this)) return
      await loadResource(this, () => Promise.all([appointmentService.getBooking(this.data.id), identityService.getStudent()]),
        value => this.setData(value), ([booking, student]) => {
          const state=bookingPresentation(booking)
          return {booking,student,...state,updatedAt:updateTime(),codePopup:state.usableCode && this.data.codePopup}
        },{silent:quiet===true && !!this.data.booking && !this.data.error})
    },
    openCode() { if(this.data.booking)this.setData(bookingPresentation(this.data.booking)); if(this.data.usableCode) this.setData({codePopup:true}) },
    closeCode() { this.setData({codePopup:false}) },
    refreshManually() { void this.refresh(true) },
    nextStep() { wx.switchTab({url:this.data.nextAction==='results'?routes.results:routes.sessions}) },
    reschedule() {
      if (!this.data.booking?.actions.reschedule) return
      getApp<IAppOption>().globalData.bookingToChange = this.data.id
      wx.switchTab({ url: routes.sessions })
    },
    ask(event: WechatMiniprogram.TouchEvent) { this.setData({ dialog: true, action: String(event.currentTarget.dataset.action) }) },
    closeDialog() { if (!this.data.busy) this.setData({ dialog: false }) },
    async confirmAction() {
      if (unloadedPages.has(this) || this.data.busy) return
      const action = this.data.action
      const expected = action === 'cancel' ? 'cancelled' : 'withdrawn'
      this.setData({ busy: true })
      try {
        const context = { requestId: pendingRequestId([this.data.id, action]) }
        const booking = action === 'cancel'
          ? await appointmentService.cancelBooking(this.data.id, context)
          : await appointmentService.abandonBooking(this.data.id, context)
        clearPendingRequest([this.data.id, action])
        this.applyActionResult(booking)
      } catch (error) {
        if (unloadedPages.has(this)) return
        try {
          const actual = await appointmentService.getBooking(this.data.id)
          if (unloadedPages.has(this)) return
          if (actual.status === expected) clearPendingRequest([this.data.id, action])
          this.applyActionResult(actual)
          if (actual.status !== expected) wx.showToast({ title: '当前状态：' + actual.statusText + '，请核实后重试', icon: 'none' })
        } catch {
          if (!unloadedPages.has(this)) {
            this.setData({ usableCode: false, codePopup: false, codeStatus: '操作结果待确认，请刷新后出示预约码', refreshError: '操作结果待确认' })
            wx.showToast({ title: '暂无法确认操作结果，请刷新预约状态后核实', icon: 'none' })
          }
        }
      }
      finally { if (!unloadedPages.has(this)) this.setData({ busy: false }) }
    },
    applyActionResult(booking: Booking) {
      if (unloadedPages.has(this)) return
      const state = bookingPresentation(booking)
      invalidateResource(this)
      this.setData({ booking, ...state, dialog: false, codePopup: false, loading: false, refreshing: false, error: '', refreshError: '', updatedAt: updateTime() })
    },
  },
})

