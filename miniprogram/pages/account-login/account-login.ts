import { authService } from '../../services/auth.service'
Component({
  data: { role: 'student', roleName: '学生', artwork: '/assets/images/access-background.jpg', busy: false, account: '', password: '', passwordVisible: false, error: '' },
  methods: {
    onLoad(query: Record<string,string>) {
      const role=query.role==='super'?'super':query.role==='admin'?'admin':'student'
      this.setData({role,roleName:role==='super'?'超级管理员':role==='admin'?'教师':'学生'})
    },
    inputAccount(event: WechatMiniprogram.CustomEvent<{value: string}>) {
      this.setData({ account: event.detail.value })
    },
    inputPassword(event: WechatMiniprogram.CustomEvent<{value: string}>) {
      const password = event.detail.value
      this.setData({ password, passwordVisible: password ? this.data.passwordVisible : false })
    },
    togglePassword() {
      if (!this.data.password) return
      this.setData({ passwordVisible: !this.data.passwordVisible })
    },
    onHide() { this.setData({ passwordVisible: false }) },
    async submit() {
      if(this.data.busy) return
      if (!this.data.account.trim() || !this.data.password) {
        this.setData({ error: '请输入账号和密码' }); return
      }
      const password = this.data.password
      this.setData({busy:true, error:''})
      try {
        await authService.login(this.data.account.trim(), password, this.data.role)
        const fail = () => this.setData({ error: '暂时无法进入，请重试' })
        if(this.data.role==='super') wx.redirectTo({url:'/admin/pages/accounts/accounts',fail})
        else if(this.data.role==='admin') wx.navigateTo({url:'/admin/pages/workbench/workbench',fail})
        else wx.switchTab({url:'/pages/index/index',fail})
      } catch (error) {
        this.setData({ error: error instanceof Error ? error.message : '登录失败，请稍后重试' })
      } finally { this.setData({ busy: false, password: '', passwordVisible: false }) }
    },
  },
})
