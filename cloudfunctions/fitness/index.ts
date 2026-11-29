import { invoke } from '../backend/runtime'

/** 学生本人成绩查询；CloudBase index.main。 */
export async function main(event: unknown, context: unknown) {
  return invoke('fitness', event, context)
}
