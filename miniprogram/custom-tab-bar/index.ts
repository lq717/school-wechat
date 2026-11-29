const items = [
  { value: '/pages/index/index', label: '首页', icon: 'home' },
  { value: '/pages/sessions/sessions', label: '预约', icon: 'calendar' },
  { value: '/pages/results/results', label: '成绩', icon: 'chart-bar' },
  { value: '/pages/profile/profile', label: '我的', icon: 'user' },
]
Component({
  data: { value: '', items },
  lifetimes: { attached() { this.sync() } },
  pageLifetimes: { show() { this.sync() } },
  methods: {
    sync() {
      const pages = getCurrentPages()
      const current = pages[pages.length - 1]
      if (current) this.setData({ value: '/' + current.route })
    },
    change(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const url = event.detail.value
      const pages = getCurrentPages()
      const current = pages[pages.length - 1]
      const currentUrl = current ? '/' + current.route : ''
      if (items.some(item => item.value === url) && url !== currentUrl)
        wx.switchTab({
          url,
          // 切换成功后由目标页 onShow 同步它自己的实例，不能修改离开的实例。
          fail: () => {
            this.sync()
            wx.showToast({ title: '页面切换失败，请重试', icon: 'none' })
          },
        })
    },
  },
})
