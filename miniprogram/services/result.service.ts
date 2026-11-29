import type { ResultService } from '../models/fitness'
import { callCloud } from './cloud-client'
export const resultService: ResultService = {
  getReports: query => callCloud('fitness', 'getReports', query ? [query] : []),
  getReport: id => callCloud('fitness', 'getReport', [id]),
}

