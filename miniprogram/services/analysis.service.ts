import type { AnalysisService } from '../models/analysis'
import { mockAnalysisService } from './mock/analysis.mock'

/**
 * 分析服务入口。
 *
 * 页面只通过这里取数据，不直接引用 `services/mock/*`。
 *
 * 接真实数据时的替换点：实现同一个 `AnalysisService` 接口，
 * 把下面这行换掉即可，页面一行都不用改。
 *
 * 真实数据来源（analysis 模块产出的 frontend.json）：
 * - 个人分析：`学生[]` 里对应学号的那条 + `群体维度` 做对照
 * - 提升建议：`训练方案` 按短板项目映射的动作
 */
export const analysisService: AnalysisService = mockAnalysisService
