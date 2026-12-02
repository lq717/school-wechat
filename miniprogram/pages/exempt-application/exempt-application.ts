import { getImpersonation } from '../../services/cloud-client'
import { getLocalBackendUrl } from '../../config/backend'
import { routes } from '../../utils/navigation'
import { exemptService } from '../../services/exempt.service'
import { identityService } from '../../services/identity.service'
import type {
  ExemptApplication,
  ExemptReasonCode,
  ExemptRoundOption,
} from '../../models/exemption'
import type { Student } from '../../models/fitness'

const maxFiles = 5
const maxFileBytes = 10 * 1024 * 1024

const reasons: { value: ExemptReasonCode; label: string }[] = [
  { value: 'injury', label: '运动损伤' },
  { value: 'disability', label: '残疾' },
  { value: 'physiological', label: '生理原因' },
  { value: 'other', label: '其他身体原因' },
]

const roundLabel = (round: ExemptRoundOption): string => {
  const suffix = round.hasReport ? '（已有成绩）'
    : round.existingStatus === 'pending' ? '（审核中）'
      : round.existingStatus === 'approved' ? '（已通过）'
        : round.existingStatus === 'withdrawn' ? '（已撤回，可重新申请）' : ''
  return round.roundName + ' · ' + round.academicYear + ' · 第 ' + round.sequence + ' 次' + suffix
}

interface LocalFile {
  fileId: string
  fileName: string
  mime: string
  sizeBytes: number
  sizeText: string
  kind: 'pdf' | 'image'
}

function uploadToCloud(cloudPath: string, filePath: string): Promise<string> {
  if (getLocalBackendUrl()) return Promise.reject(new Error('本地模式暂不支持附件上传'))
  return new Promise<string>((resolve, reject) => {
    wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success: res => resolve(res.fileID),
      fail: reject,
    })
  })
}

function chooseImages(count: number): Promise<{ path: string; size: number }[]> {
  return new Promise((resolve, reject) => {
    wx.chooseMedia({
      count,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: res => resolve(res.tempFiles.map(file => ({ path: file.tempFilePath, size: file.size }))),
      fail: reject,
    })
  })
}

function choosePdfs(count: number): Promise<{ path: string; name: string; size: number }[]> {
  return new Promise((resolve, reject) => {
    wx.chooseMessageFile({
      count,
      type: 'file',
      extension: ['pdf'],
      success: res => resolve(res.tempFiles.map(file => ({ path: file.path, name: file.name, size: file.size }))),
      fail: reject,
    })
  })
}

const sizeText = (bytes: number) => (bytes >= 1024 * 1024
  ? (bytes / 1024 / 1024).toFixed(1) + ' MB'
  : Math.max(1, Math.round(bytes / 1024)) + ' KB')

const extensionOf = (name: string) => {
  const index = name.lastIndexOf('.')
  return index >= 0 ? name.slice(index + 1).toLowerCase() : ''
}

const mimeOf = (ext: string): string => {
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'png') return 'image/png'
  return 'image/jpeg'
}

Component({
  data: {
    readOnly: false,
    readNotice: '',
    loading: true,
    error: '',
    uploading: false,
    uploadKind: '' as '' | 'image' | 'pdf',
    uploadFiles: [] as { name: string; size: number }[],
    submitting: false,
    student: null as Student | null,
    rounds: [] as ExemptRoundOption[],
    roundId: '',
    roundOptions: [] as { label: string; value: string }[],
    reasonOptions: reasons.map(item => ({ label: item.label, value: item.value })),
    reasonCode: 'injury' as ExemptReasonCode,
    reasonText: '',
    files: [] as LocalFile[],
    applications: [] as ExemptApplication[],
    maxFiles,
    routes,
  },
  methods: {
    onLoad() { void this.refresh() },
    async refresh() {
      const readOnly = !!getImpersonation()
      this.setData({ loading: true, error: '', readOnly, readNotice: '' })
      const readForView = async <T>(task: Promise<T>, fallback: T): Promise<T> => {
        try { return await task } catch (error) {
          if (readOnly && error instanceof Error && error.message.includes('代入查看为只读')) {
            this.setData({ readNotice: '当前服务暂未开放免测信息的代入查询，请联系管理员更新服务后查看。' })
            return fallback
          }
          throw error
        }
      }
      try {
        const [student, rounds, applications] = await Promise.all([
          identityService.getStudent(),
          readForView(exemptService.getExemptRounds(), []),
          readForView(exemptService.getMyExemptions(), []),
        ])
        const available = rounds.find(round => !round.existingStatus && !round.hasReport)
        this.setData({
          loading: false, student, rounds, applications,
          roundOptions: rounds.map(round => ({ label: roundLabel(round), value: round.roundId })),
          roundId: available ? available.roundId : '',
        })
      } catch (error) {
        this.setData({ loading: false, error: error instanceof Error ? error.message : '加载失败，请重试' })
      }
    },
    isReadOnly() { return this.data.readOnly || !!getImpersonation() },
    selectRound(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const value = event.detail.value
      if (typeof value !== 'string' || !value) return
      const round = this.data.rounds.find(item => item.roundId === value)
      if (!round) return
      if (round.hasReport || round.existingStatus) {
        wx.showToast({ title: round.hasReport ? '该轮次已有成绩' : '该轮次已申请', icon: 'none' })
        this.setData({ roundId: '' })
        return
      }
      this.setData({ roundId: value })
    },
    selectReason(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const value = event.detail.value
      if (typeof value !== 'string' || !value) return
      this.setData({ reasonCode: value as ExemptReasonCode })
    },
    onReasonInput(event: WechatMiniprogram.CustomEvent<{ value: string }>) {
      this.setData({ reasonText: event.detail.value })
    },
    removeFile(event: WechatMiniprogram.CustomEvent<{index:number}>) {
      if (this.isReadOnly()) return
      const index = Number(event.detail.index)
      if (this.data.uploading || this.data.submitting || !Number.isInteger(index) || index < 0 || index >= this.data.files.length) return
      const files = this.data.files.slice()
      files.splice(index, 1)
      this.setData({ files, uploadFiles: files.map(file => ({name:file.fileName,size:file.sizeBytes})) })
    },
    async addFiles(files: LocalFile[]) {
      const merged = this.data.files.concat(files)
      if (merged.length > maxFiles) {
        wx.showToast({ title: '最多上传 ' + maxFiles + ' 个附件', icon: 'none' })
        return
      }
      this.setData({ files: merged, uploadFiles: merged.map(file => ({name:file.fileName,size:file.sizeBytes})) })
    },
    async pickImage() {
      if (this.isReadOnly()) return
      if (this.data.uploading || this.data.submitting) return
      if (this.data.files.length >= maxFiles) {
        wx.showToast({ title: '最多上传 5 个附件', icon: 'none' }); return
      }
      if (getLocalBackendUrl()) {
        wx.showToast({ title: '本地模式暂不支持附件上传', icon: 'none' }); return
      }
      const student = this.data.student
      if (!student) {
        wx.showToast({ title: '请先关联学生身份', icon: 'none' })
        return
      }
      this.setData({ uploading: true, uploadKind: 'image' })
      try {
        const picked = await chooseImages(maxFiles - this.data.files.length)
        const uploaded: LocalFile[] = []
        for (const [index, file] of picked.entries()) {
          if (file.size > maxFileBytes) {
            wx.showToast({ title: '图片超过 10MB，请压缩后重传', icon: 'none' })
            continue
          }
          const name = '证明材料-' + (this.data.files.length + index + 1) + '.jpg'
          const cloudPath = 'exempt/' + student.id + '/' + Date.now() + '-' + index + '.jpg'
          const fileId = await uploadToCloud(cloudPath, file.path)
          uploaded.push({
            fileId, fileName: name, mime: 'image/jpeg', sizeBytes: file.size,
            sizeText: sizeText(file.size), kind: 'image',
          })
        }
        await this.addFiles(uploaded)
      } catch (error) {
        const message = error instanceof Error ? error.message : '上传失败'
        if (!/cancel/i.test(message)) wx.showToast({ title: '上传失败，请重试', icon: 'none' })
      } finally {
        this.setData({ uploading: false, uploadKind: '' })
      }
    },
    async pickPdf() {
      if (this.isReadOnly()) return
      if (this.data.uploading || this.data.submitting) return
      if (this.data.files.length >= maxFiles) {
        wx.showToast({ title: '最多上传 5 个附件', icon: 'none' }); return
      }
      if (getLocalBackendUrl()) {
        wx.showToast({ title: '本地模式暂不支持附件上传', icon: 'none' }); return
      }
      const student = this.data.student
      if (!student) {
        wx.showToast({ title: '请先关联学生身份', icon: 'none' })
        return
      }
      this.setData({ uploading: true, uploadKind: 'pdf' })
      try {
        const picked = await choosePdfs(maxFiles - this.data.files.length)
        const uploaded: LocalFile[] = []
        for (const [index, file] of picked.entries()) {
          if (file.size > maxFileBytes) {
            wx.showToast({ title: 'PDF 超过 10MB，请压缩后重传', icon: 'none' })
            continue
          }
          const ext = extensionOf(file.name) || 'pdf'
          if (mimeOf(ext) !== 'application/pdf') continue
          const cloudPath = 'exempt/' + student.id + '/' + Date.now() + '-' + index + '.' + ext
          const fileId = await uploadToCloud(cloudPath, file.path)
          uploaded.push({
            fileId, fileName: file.name, mime: 'application/pdf', sizeBytes: file.size,
            sizeText: sizeText(file.size), kind: 'pdf',
          })
        }
        await this.addFiles(uploaded)
      } catch (error) {
        const message = error instanceof Error ? error.message : '上传失败'
        if (!/cancel/i.test(message)) wx.showToast({ title: '上传失败，请重试', icon: 'none' })
      } finally {
        this.setData({ uploading: false, uploadKind: '' })
      }
    },
    async submit() {
      if (this.isReadOnly()) return
      if (this.data.submitting || this.data.uploading) return
      const round = this.data.rounds.find(item => item.roundId === this.data.roundId)
      if (!round) {
        wx.showToast({ title: '请选择要申请免测的轮次', icon: 'none' })
        return
      }
      const reasonText = this.data.reasonText.trim()
      if (reasonText.length < 2) {
        wx.showToast({ title: '请填写免测说明', icon: 'none' })
        return
      }
      if (!this.data.files.length) {
        wx.showToast({ title: '请上传医院诊断等证明材料', icon: 'none' })
        return
      }
      this.setData({ submitting: true })
      try {
        await exemptService.submitExemption({
          roundId: round.roundId,
          reasonCode: this.data.reasonCode,
          reasonText,
          attachments: this.data.files.map(file => ({
            fileId: file.fileId, fileName: file.fileName, mime: file.mime, sizeBytes: file.sizeBytes,
          })),
        })
        wx.showToast({ title: '已提交，等待审核', icon: 'success' })
        this.setData({ reasonText: '', files: [], uploadFiles: [], roundId: '' })
        await this.refresh()
      } catch (error) {
        wx.showToast({ title: error instanceof Error ? error.message : '提交失败', icon: 'none' })
      } finally {
        this.setData({ submitting: false })
      }
    },
    async withdraw(event: WechatMiniprogram.TouchEvent) {
      if (this.isReadOnly()) return
      const id = event.currentTarget.dataset.id
      const version = Number(event.currentTarget.dataset.version)
      if (typeof id !== 'string' || !Number.isInteger(version)) return
      try {
        await exemptService.withdrawExemption({ id, version })
        wx.showToast({ title: '已撤回', icon: 'success' })
        await this.refresh()
      } catch (error) {
        wx.showToast({ title: error instanceof Error ? error.message : '撤回失败', icon: 'none' })
      }
    },
    goBack() { wx.navigateBack() },
  },
})
