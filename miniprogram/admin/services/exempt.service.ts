import type { ExemptApplication, ExemptPage, ExemptStatus } from '../../models/exemption'
import { callCloud } from '../../services/cloud-client'

export interface ExemptPageQuery {
  page: number
  pageSize: number
  status?: ExemptStatus | 'all'
  search?: string
}

export interface ExemptReviewInput {
  id: string
  approve: boolean
  reason: string
  version: number
}

export const teacherExemptService = {
  page: (query: ExemptPageQuery) => callCloud<ExemptPage>('admin', 'getExemptionPage', [query]),
  detail: (id: string) => callCloud<ExemptApplication>('admin', 'getExemptionDetail', [id]),
  review: (input: ExemptReviewInput) => callCloud<ExemptApplication>('admin', 'reviewExemption', [input]),
}
