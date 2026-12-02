import { read, type SqlPool } from './sql'
import { BusinessError } from '../core/errors'
import type { MyAnalysis, MyAdvice, HistoryPoint } from '../../miniprogram/models/analysis'

interface Payload { sourceVersion: number; 分析: MyAnalysis; 建议: MyAdvice | null }

export async function getPersonalAnalysis(pool: SqlPool, studentId: string, reportId: string, action: string) {
  return read(pool, async c => {
    const row = (await c.query(`SELECT f.version,f.total_score,f.grade,p.payload
      FROM fitness.fitness_reports f
      JOIN fitness.result_batches b ON b.id=f.batch_id
      LEFT JOIN fitness.analysis_personal p ON p.report_id=f.id
      WHERE f.id=$1 AND f.student_id=$2 AND b.published`, [reportId, studentId])).rows[0]
    if (!row) throw new BusinessError('NOT_FOUND', '成绩不存在或尚未发布')
    const payload = row.payload as Payload | null
    // 核分后旧方案失效，等待离线分析重新生成，避免建议与成绩不符。
    if (!payload || Number(payload.sourceVersion) !== Number(row.version)) return null
    if (action === 'getMyAdvice') return payload.建议
    const visible = (await c.query(`SELECT f.id,b.test_date::text AS date,f.total_score,f.grade
      FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id
      WHERE f.student_id=$1 AND b.published ORDER BY b.test_date,f.id`, [studentId])).rows
    const allowed = new Set(visible.map(r => String(r.id)))
    const history = visible.map(r => ({date: String(r.date), score: r.total_score === null ? null : Number(r.total_score), grade: String(r.grade || '待评定')}))
    return { ...payload.分析, totalScore: row.total_score === null ? null : Number(row.total_score),
      grade: String(row.grade || '待评定'), history,
      itemTrends: (payload.分析.itemTrends || []).map(t => ({...t,
        points: t.points.filter(p => allowed.has(String((p as HistoryPoint & {reportId?: string}).reportId))),
      })),
    }
  })
}
