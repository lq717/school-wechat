import {teacherQueryService,type SessionOption} from '../../services/query.service'
import { attendanceOptions } from '../../attendance'
import { adminService } from '../../services/admin.service'
import type { AdminSession, BookingPageQuery } from '../../models'
import { bookingView, retire } from '../../view'
import { loadResource, invalidateResource } from '../../../utils/resource'
const searches=new WeakMap<object,ReturnType<typeof setTimeout>>()
Component({
  data: {
    optionPage:1,optionTotal:0,optionLoading:false,options:[] as SessionOption[],sessionLabel:'全部场次',
    pageVisible: true,
    loading: true,
    error: '',
    sessionId: '',
    search: '',
    filter: 'all' as NonNullable<BookingPageQuery['attendance']>,
    sessions: [] as AdminSession[],
    visible: [] as ReturnType<typeof bookingView>[],
    sessionPickerVisible: false,
    page: 1,
    requestedPage: 1,
    pageSize: 20,
    total: 0,
    pageCount: 1,
    expandedId: '',
    filters: attendanceOptions,
  },
  methods: {
    onLoad(query: Record<string, string>) {
      this.setData({ sessionId: query.sessionId || '' })
    },
    onShow() {
      this.setData({ pageVisible: true })
      void this.refresh()
    },
    onHide() {
      const timer=searches.get(this);if(timer)clearTimeout(timer);searches.delete(this)
      invalidateResource(this)
      this.setData({ pageVisible: false, sessionPickerVisible: false })
    },
    onUnload() {
      const timer=searches.get(this);if(timer)clearTimeout(timer);searches.delete(this)
      retire(this)
    },
    async onPullDownRefresh() {
      try {
        await this.refresh()
      } finally {
        wx.stopPullDownRefresh()
      }
    },
    async refresh() {
      await this.loadPage(1)
    },
    retry() {
      void this.loadPage(this.data.requestedPage)
    },
    async loadPage(page: number) {
      if (!this.data.pageVisible) return
      const timer=searches.get(this);if(timer)clearTimeout(timer);searches.delete(this)
      this.setData({ requestedPage: page })
      const query: BookingPageQuery = {
        sessionId: this.data.sessionId,
        search: this.data.search,
        attendance: this.data.filter,
        page,
        pageSize: this.data.pageSize,
      }
      await loadResource(
        this,
        () => adminService.getBookingPage(query),
        value=>this.setData(value),
        result=>{
          const sessions=result.sessions||[]
          const selected=sessions.find(s=>s.id===query.sessionId)
          return {sessions,visible:result.items.map(item=>bookingView(item,sessions)),total:result.total,page:result.page,pageCount:Math.max(1,Math.ceil(result.total/result.pageSize)),expandedId:'',sessionLabel:query.sessionId?(selected?selected.date+' '+selected.startTime+' '+selected.title:this.data.sessionLabel):'全部场次'}
        },
      )
    },
    search(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      this.setData({ search: event.detail.value })
      const timer=searches.get(this);if(timer)clearTimeout(timer)
      searches.set(this,setTimeout(()=>{searches.delete(this);if(this.data.pageVisible)void this.loadPage(1)},350))
    },
    selectFilter(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const value = event.detail.value
      if (value !== 'all' && value !== 'pending' && value !== 'signed') return
      this.setData({ filter: value })
      void this.loadPage(1)
    },
    async openSessionPicker() {this.setData({sessionPickerVisible:true});await this.loadOptions(1)},
    async loadOptions(page:number){if(this.data.optionLoading)return;this.setData({optionLoading:true});try{const result=await teacherQueryService.options(page);if(this.data.pageVisible&&this.data.sessionPickerVisible)this.setData({optionPage:page,optionTotal:result.total,options:result.items})}catch{if(this.data.pageVisible&&this.data.sessionPickerVisible)wx.showToast({title:'场次加载失败，请重试',icon:'none'})}finally{this.setData({optionLoading:false})}},
    previousOption(){if(this.data.optionPage>1)void this.loadOptions(this.data.optionPage-1)},
    nextOption(){if(this.data.optionPage*20<this.data.optionTotal)void this.loadOptions(this.data.optionPage+1)},
    chooseSession(event:WechatMiniprogram.TouchEvent){const id=String(event.currentTarget.dataset.id||''),s=this.data.options.find(x=>x.id===id);if(id&&!s)return;this.setData({sessionId:id,sessionLabel:s?s.date+' '+s.startTime+' '+s.title:'全部场次',sessionPickerVisible:false});void this.loadPage(1)},
    closeSessionPicker() {
      this.setData({ sessionPickerVisible: false })
    },
    previous() {
      if (!this.data.loading && this.data.page > 1)
        void this.loadPage(this.data.page - 1)
    },
    next() {
      if (!this.data.loading && this.data.page < this.data.pageCount)
        void this.loadPage(this.data.page + 1)
    },
    toggleDetail(event: WechatMiniprogram.TouchEvent) {
      const id = String(event.currentTarget.dataset.id)
      this.setData({ expandedId: this.data.expandedId === id ? '' : id })
    },
    scan() {
      wx.navigateTo({
        url:
          '/admin/pages/checkin/checkin' +
          (this.data.sessionId
            ? '?sessionId=' + encodeURIComponent(this.data.sessionId)
            : ''),
      })
    },
  },
})
