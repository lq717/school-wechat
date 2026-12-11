/** 免测申请契约：一次体测（轮次）对应一次整次免测，不按单项拆分。 */

export type ExemptReasonCode = 'injury' | 'disability' | 'physiological' | 'other'
export type ExemptStatus = 'pending' | 'pending_school' | 'approved' | 'rejected' | 'withdrawn'

export const exemptReasonLabels: Record<ExemptReasonCode, string> = {
  injury: '运动损伤',
  disability: '残疾',
  physiological: '生理原因',
  other: '其他身体原因',
}

export const exemptStatusLabels: Record<ExemptStatus, string> = {
  pending: '待学院审核',
  pending_school: '待学校审核',
  approved: '已通过',
  rejected: '已驳回',
  withdrawn: '已撤回',
}

/** 学生端可申请的轮次；grade 为「该轮次所属学年时」的年级，由在校年级反推。 */
export interface ExemptRoundOption {
  windowOpen?:boolean
  windowText?:string
  reviewWindowOpen?:boolean
  roundId: string
  roundName: string
  academicYear: string
  sequence: 1 | 2
  grade: number
  /** 该轮次是否已有正常成绩；有成绩时不允许再申请整次免测。 */
  hasReport: boolean
  /** 该轮次已有的申请状态，null 表示未申请。 */
  existingStatus: ExemptStatus | null
}

export interface ExemptAttachment {
  id: string
  fileName: string
  mime: 'application/pdf' | 'image/jpeg' | 'image/png'
  sizeBytes: number
  kind: 'pdf' | 'image'
  /** 仅详情接口返回，5 分钟有效的云存储临时链接。 */
  url?: string
}

export interface ExemptApplication {
  id: string
  studentId: string
  studentNo: string
  studentName: string
  college: string
  className: string
  roundId: string
  roundName: string
  academicYear: string
  reasonCode: ExemptReasonCode
  reasonText: string
  status: ExemptStatus
  statusText: string
  reviewReason: string
  collegeReviewReason?: string
  reviewerName: string
  reviewedAt: string | null
  submittedAt: string
  version: number
  attachments: ExemptAttachment[]
}

/** 小程序 wx.cloud.uploadFile 成功后回传的云存储描述。 */
export interface ExemptFileInput {
  fileId: string
  fileName: string
  mime: string
  sizeBytes: number
}

export interface ExemptSubmitInput {
  roundId: string
  reasonCode: ExemptReasonCode
  reasonText: string
  attachments: ExemptFileInput[]
  previousApplicationId?: string
  retainedAttachmentIds?: string[]
}

export interface ExemptWithdrawInput {
  id: string
  version: number
}

export interface ExemptReviewInput {
  id: string
  approve: boolean
  /** 通过和驳回都必须填写，学生端据此展示结论。 */
  reason: string
  version: number
}

export interface ExemptPageQuery {
  page: number
  pageSize: number
  status?: ExemptStatus | 'all'
  search?: string
}

export interface ExemptPage {
  items: ExemptApplication[]
  total: number
  page: number
  pageSize: number
  /** 全局待审数量，用于管理端角标。 */
  pendingTotal: number
}

export interface ExemptService {
  getExemptRounds(): Promise<ExemptRoundOption[]>
  submitExemption(input: ExemptSubmitInput): Promise<ExemptApplication>
  withdrawExemption(input: ExemptWithdrawInput): Promise<ExemptApplication>
  getMyExemptions(): Promise<ExemptApplication[]>
  getExemptionPage(query: ExemptPageQuery): Promise<ExemptPage>
  getExemptionDetail(id: string): Promise<ExemptApplication>
  reviewExemption(input: ExemptReviewInput): Promise<ExemptApplication>
}

/** 免测认定报告写入的成绩口径：整次认定 60 分，等级及格。 */
export const exemptScore = 60
export const exemptGrade = '及格'
export const exemptScoringVersion = 'exempt-60'
