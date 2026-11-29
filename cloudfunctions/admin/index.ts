import { invoke } from '../backend/runtime'

/** 场次、名单、学生及成绩导入发布管理；CloudBase index.main。 */
export async function main(event: unknown, context: unknown) {
  return invoke('admin', event, context)
}
