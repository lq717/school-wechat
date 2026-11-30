import type { ExemptService } from '../models/exemption'
import { callCloud } from './cloud-client'
export const exemptService: ExemptService = {
  getExemptRounds: () => callCloud('exempt', 'getExemptRounds'),
  submitExemption: input => callCloud('exempt', 'submitExemption', [input]),
  withdrawExemption: input => callCloud('exempt', 'withdrawExemption', [input]),
  getMyExemptions: () => callCloud('exempt', 'getMyExemptions'),
}
