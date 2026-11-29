import { invoke } from '../backend/runtime'

/** 预约凭证核验与到场签到；CloudBase index.main。 */
export async function main(event: unknown, context: unknown) {
  return invoke('checkin', event, context)
}
