import type { AnalysisService } from '../models/analysis'
import { callCloud } from './cloud-client'

export const analysisService: AnalysisService = {
  getAdviceStatus:id=>callCloud('fitness','getAdviceStatus',[id]),
  getMyComparison:(id,scope,historyPage=1)=>callCloud('fitness','getMyComparison',[id,scope,historyPage]),
  getMyAnalysis: id => callCloud('fitness', 'getMyAnalysis', [id]),
  getMyAdvice: id => callCloud('fitness', 'getMyAdvice', [id]),
}
