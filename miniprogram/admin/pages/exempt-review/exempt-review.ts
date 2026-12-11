import { teacherExemptService } from '../../services/exempt.service'
import type { ExemptApplication, ExemptStatus } from '../../../models/exemption'
import { retire } from '../../view'
import { getPlatformSession } from '../../../services/cloud-client'

const statusFilters: { value: ExemptStatus | 'all'; label: string }[] = [
  { value: 'pending', label: '待学院审核' },
  { value: 'pending_school', label: '待学校审核' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已驳回' },
  { value: 'all', label: '全部' },
]

Component({
  data: {
    loading: true,
    error: '',
    page: 1,
    pageSize: 20,
    total: 0,
    pageCount: 1,
    pendingTotal: 0,
    status: 'pending' as ExemptStatus | 'all',
    reviewStatus: 'pending' as ExemptStatus,
    filters: statusFilters,
    items: [] as ExemptApplication[],
    detail: null as ExemptApplication | null,
    detailVisible: false,
    reviewing: false,
  },
  methods: {
    onShow() {
      const reviewStatus = getPlatformSession()?.roles?.includes('administrator') ? 'pending_school' : 'pending'
      if (reviewStatus !== this.data.reviewStatus) {
        this.setData({reviewStatus,status:reviewStatus,page:1,
          filters:reviewStatus==='pending_school'?statusFilters.filter(item=>item.value!=='pending'):statusFilters})
      }
      void this.refresh()
    },
    onHide() { retire(this) },
    onUnload() { retire(this) },
    async refresh() {
      this.setData({ loading: true, error: '' })
      try {
        const result = await teacherExemptService.page({
          page: this.data.page, pageSize: this.data.pageSize, status: this.data.status,
        })
        this.setData({
          loading: false, items: result.items, total: result.total,
          pageCount: Math.max(1, Math.ceil(result.total / this.data.pageSize)),
          pendingTotal: result.pendingTotal,
        })
      } catch (error) {
        this.setData({ loading: false, error: error instanceof Error ? error.message : '加载失败，请重试' })
      }
    },
    selectStatus(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const value = event.detail.value
      if (typeof value !== 'string' || value === this.data.status) return
      this.setData({ status: value as ExemptStatus | 'all', page: 1 })
      void this.refresh()
    },
    onDetailVisibleChange(event: WechatMiniprogram.CustomEvent<{ visible: boolean }>) {
      if (!event.detail.visible) this.closeDetail()
    },
    previous() {
      if (this.data.loading || this.data.page <= 1) return
      this.setData({ page: this.data.page - 1 })
      void this.refresh()
    },
    next() {
      if (this.data.loading || this.data.page * this.data.pageSize >= this.data.total) return
      this.setData({ page: this.data.page + 1 })
      void this.refresh()
    },
    async openDetail(event: WechatMiniprogram.TouchEvent) {
      const id = event.currentTarget.dataset.id
      if (typeof id !== 'string') return
      wx.showLoading({ title: '加载中' })
      try {
        const detail = await teacherExemptService.detail(id)
        this.setData({ detail, detailVisible: true })
      } catch (error) {
        wx.showToast({ title: error instanceof Error ? error.message : '加载失败', icon: 'none' })
      } finally {
        wx.hideLoading()
      }
    },
    closeDetail() { this.setData({ detailVisible: false, detail: null }) },
    noop() { return },
    previewAttachment(event: WechatMiniprogram.TouchEvent) {
      const url = event.currentTarget.dataset.url
      const kind = event.currentTarget.dataset.kind
      if (typeof url !== 'string' || !url) {
        wx.showToast({ title: '附件链接已失效，请重新打开', icon: 'none' })
        return
      }
      if (kind === 'image') {
        wx.previewImage({ urls: [url] })
        return
      }
      wx.showLoading({ title: '打开中' })
      wx.downloadFile({
        url,
        success: res => {
          wx.openDocument({
            filePath: res.tempFilePath, fileType: 'pdf', showMenu: false,
            fail: () => wx.showToast({ title: 'PDF 打开失败', icon: 'none' }),
          })
        },
        fail: () => wx.showToast({ title: '下载失败', icon: 'none' }),
        complete: () => wx.hideLoading(),
      })
    },
    approve() { void this.review(true) },
    reject() { void this.review(false) },
    async review(approve: boolean) {
      const detail = this.data.detail
      if (!detail || detail.status !== this.data.reviewStatus || this.data.reviewing) return
      const forwarding = approve && detail.status === 'pending'
      const result = await new Promise<{ confirm: boolean; content: string }>(resolve => {
        wx.showModal({
          title: forwarding ? '送学校复审' : approve ? '通过免测申请' : '驳回免测申请',
          editable: true,
          placeholderText: approve ? '请填写通过依据（必填）' : '请填写驳回原因（必填）',
          success: res => resolve({ confirm: res.confirm, content: res.content || '' }),
          fail: () => resolve({ confirm: false, content: '' }),
        })
      })
      if (!result.confirm) return
      const reason = result.content.trim()
      if (reason.length < 2) {
        wx.showToast({ title: '请填写审核说明', icon: 'none' })
        return
      }
      this.setData({ reviewing: true })
      try {
        await teacherExemptService.review({ id: detail.id, approve, reason, version: detail.version })
        wx.showToast({ title: forwarding ? '已送学校复审' : approve ? '已通过' : '已驳回', icon: 'success' })
        this.setData({ detailVisible: false, detail: null })
        await this.refresh()
      } catch (error) {
        wx.showToast({ title: error instanceof Error ? error.message : '操作失败', icon: 'none' })
      } finally {
        this.setData({ reviewing: false })
      }
    },
  },
})
