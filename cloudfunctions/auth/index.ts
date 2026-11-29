import { invoke } from '../backend/runtime'

/** 登录、学生身份绑定与管理员身份校验；CloudBase index.main。 */
export async function main(event: unknown, context: unknown) {
  return invoke('auth', event, context)
}
