import type { StudentActor, MutationResult } from '../../shared/booking'
import type { AppointmentCommand } from '../../shared/contracts'
import type { ApiResult } from '../../shared/errors'
import { BusinessError, failure } from '../core/errors'
import { parseAppointmentCommand } from '../core/validation'
import { invoke } from '../backend/runtime'

interface Core {
  execute(actor: StudentActor, command: AppointmentCommand): Promise<MutationResult>
}
export function createAppointmentHandler(
  core: Core,
  resolveActor: (context: unknown) => Promise<{ accountId: string; studentId?: string } | null>,
) {
  return async (event: unknown, context: unknown): Promise<ApiResult<MutationResult>> => {
    try {
      const identity = await resolveActor(context)
      if (!identity?.accountId) throw new BusinessError('UNAUTHENTICATED', '请先登录')
      if (!identity.studentId) throw new BusinessError('STUDENT_NOT_BOUND', '请先关联学生身份')
      const command = parseAppointmentCommand(event)
      const data = await core.execute({ accountId: identity.accountId, studentId: identity.studentId }, command)
      return { success: true, data }
    } catch (error) {
      return failure(error)
    }
  }
}

/** 真实认证与数据库适配未配置，默认入口不启动内存后端。 */
export async function main(event: unknown, context: unknown) {
  return invoke('appointment', event, context)
}
