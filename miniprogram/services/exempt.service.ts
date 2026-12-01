import type { ExemptService } from '../models/exemption'
import { callCloud } from './cloud-client'
export const exemptService: ExemptService = {
  getExemptRounds: () => callCloud('appointment', 'getExemptRounds'),
  submitExemption: input => callCloud('appointment', 'submitExemption', [input]),
  withdrawExemption: input => callCloud('appointment', 'withdrawExemption', [input]),
  getMyExemptions: () => callCloud('appointment', 'getMyExemptions'),
}
