import { adminService } from '../../services/admin.service'
import { bookingView, retire, runAction, isActive } from '../../view'
Component({
  data: {
    busy: false,
    actionError: '',
    credential: '',
    sessionId: '',
    booking: null as ReturnType<typeof bookingView> | null,
    dialog: false,
  },
  methods: {
    onLoad(query: Record<string, string>) {
      this.setData({ sessionId: query.sessionId || '' })
    },
    onUnload() {
      retire(this)
    },
    input(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      if (this.data.busy) return
      this.setData({
        credential: event.detail.value,
        booking: null,
        actionError: '',
      })
    },
    scan() {
      if (this.data.busy) return
      wx.scanCode({
        onlyFromCamera: true,
        scanType: ['qrCode'],
        success: (result) => {
          if (!isActive(this)) return
          this.setData({ credential: result.result, booking: null })
          void this.lookup(true)
        },
        fail: (result) => {
          if (isActive(this) && !result.errMsg.includes('cancel'))
            this.setData({
              actionError: '无法扫码，请检查相机权限或手动输入预约码',
            })
        },
      })
    },
    async lookup(autoCheckin: unknown = false) {
      if (!this.data.credential.trim() || this.data.busy) return
      this.setData({ booking: null })
      const credential = this.data.credential,
        sessionId = this.data.sessionId
      await runAction(
        this,
        async () => {
          // 展示查询先完成，再执行写入；辅助查询失败不会掩盖已成功签到。
          const found=await adminService.findCredential(credential)
          if (!isActive(this)) return null
          const sessions=[await adminService.getSession(found.sessionId)]
          if (!isActive(this)) return null
          let booking = found
          if (sessionId && booking.sessionId !== sessionId)
            throw new Error('该预约不属于当前场次，请返回名单核实')
          if (autoCheckin === true && booking.status === 'reserved')
            booking = await adminService.changeBooking(
              booking.id,
              'checkin',
              booking.version,
            )
          return { booking, sessions }
        },
        (result) => {
          if (!result) return
          const { booking, sessions } = result
          this.setData({ booking: bookingView(booking, sessions) })
          if (autoCheckin === true && booking.status === 'checked_in')
            wx.showToast({ title: '已签到', icon: 'success' })
        },
      )
    },
    ask() {
      if (this.data.booking?.canCheckin && !this.data.busy)
        this.setData({ dialog: true })
    },
    closeDialog() {
      if (!this.data.busy) this.setData({ dialog: false })
    },
    async confirm() {
      const booking = this.data.booking
      if (!booking) return
      await runAction(
        this,
        () =>
          adminService.changeBooking(booking.id, 'checkin', booking.version),
        (value) => {
          this.setData({
            booking: {
              ...booking,
              ...value,
              statusText: '已签到',
              checkedInText: value.checkedInAt
                ? new Date(value.checkedInAt).toLocaleString('zh-CN', {
                    hour12: false,
                  })
                : '暂无签到记录',
              canCheckin: false,
            },
            dialog: false,
          })
          wx.showToast({ title: '签到成功', icon: 'success' })
        },
      )
    },
    next() {
      if (!this.data.busy)
        this.setData({
          booking: null,
          credential: '',
          actionError: '',
          dialog: false,
        })
    },
  },
})
