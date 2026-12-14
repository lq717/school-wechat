/**
 * 小程序侧免测契约。
 * 字段与 shared/exemption.ts 保持一致；小程序 tsconfig 不包含 shared 目录，
 * 项目约定小程序端使用本地 models，改动时两处同步。
 */
export type ExemptReasonCode = 'injury' | 'disability' | 'physiological' | 'other'
export type ExemptStatus = 'pending' | 'pending_school' | 'approved' | 'rejected' | 'withdrawn'

export interface ExemptRoundOption {
  windowOpen?:boolean
  windowText?:string
  reviewWindowOpen?:boolean
  roundId: string
  roundName: string
  academicYear: string
  sequence: 1 | 2
  grade: number
  hasReport: boolean
  existingStatus: ExemptStatus | null
}

export interface ExemptAttachment {
  id: string
  fileName: string
  mime: 'application/pdf' | 'image/jpeg' | 'image/png'
  sizeBytes: number
  kind: 'pdf' | 'image'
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

export interface ExemptPage {
  items: ExemptApplication[]
  total: number
  page: number
  pageSize: number
  pendingTotal: number
}

export interface ExemptService {
  getExemptRounds(): Promise<ExemptRoundOption[]>
  submitExemption(input: ExemptSubmitInput): Promise<ExemptApplication>
  withdrawExemption(input: { id: string; version: number }): Promise<ExemptApplication>
  getMyExemptions(): Promise<ExemptApplication[]>
}
