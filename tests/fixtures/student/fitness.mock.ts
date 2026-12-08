import type { IdentityService, ResultService } from '../../../miniprogram/models/fitness'
import { ServiceError } from '../../../miniprogram/services/service-error'
import { evaluateReport } from '../../../miniprogram/domain/scoring'
import type { FitnessReport } from '../../../miniprogram/models/fitness'
import { student, reports } from './data'

function copy<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T }
function find<T extends { id: string }>(rows: T[], id: string): T {
  const row = rows.find((item) => item.id === id)
  if (!row) throw new ServiceError('NOT_FOUND', '记录不存在，请返回列表重新选择')
  return copy(row)
}
async function pending(): Promise<never> {
  throw new ServiceError('NOT_IMPLEMENTED', '暂无法完成身份关联，请联系学校管理员')
}
export const mockIdentityService: IdentityService = {
  async getStudent() { return copy(student) },
  bindStudent: pending,
}
export { mockAppointmentService } from './appointment.mock'
function scored(report: FitnessReport): FitnessReport {
  const assessment = evaluateReport(report)
  return { ...report, totalScore: assessment.totalScore, grade: assessment.grade,
    items: report.items.map(item => ({ ...item, score: assessment.rows.find(row => row.id === item.id)?.score ?? null })) }
}
export const mockResultService: ResultService = {
  async getReports(query = {}) {
    return copy(reports.filter((item) => !query.academicYear || item.academicYear === query.academicYear).map(scored))
  },
  async getReport(id) { return scored(find(reports, id)) },
}

