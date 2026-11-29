const titleTaps=new WeakMap<object,{count:number;started:number}>()
Component({
  data: { busy: false, artwork: '/assets/images/access-background.jpg' },
  methods: {
    onHide(){titleTaps.delete(this)},
    onUnload(){titleTaps.delete(this)},
    openSuperAdmin(){
      if(this.data.busy)return
      const now=Date.now(),previous=titleTaps.get(this)
      const taps=previous&&now-previous.started<=1500?{...previous,count:previous.count+1}:{count:1,started:now}
      if(taps.count<3){titleTaps.set(this,taps);return}
      titleTaps.delete(this)
      this.setData({busy:true})
      wx.navigateTo({url:'/pages/account-login/account-login?role=super',complete:()=>this.setData({busy:false}),fail:()=>wx.showToast({title:'暂时无法进入，请重试',icon:'none'})})
    },
    enter(event: WechatMiniprogram.TouchEvent) {
      if (this.data.busy) return
      const role = event.currentTarget.dataset.role
      if (role !== 'student' && role !== 'admin') return
      this.setData({ busy: true })
      const finish = () => this.setData({ busy: false })
      const fail = () =>
        wx.showToast({ title: '暂时无法进入，请重试', icon: 'none' })
      wx.navigateTo({
        url: '/pages/account-login/account-login?role=' + role,
        complete: finish,
        fail,
      })
    },
  },
})
