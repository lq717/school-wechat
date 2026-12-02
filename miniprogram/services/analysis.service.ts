import type { AnalysisService } from '../models/analysis'
import { callCloud } from './cloud-client'

export const analysisService: AnalysisService = {
  getMyAnalysis: id => callCloud('fitness', 'getMyAnalysis', [id]),
  getMyAdvice: id => callCloud('fitness', 'getMyAdvice', [id]),
}
