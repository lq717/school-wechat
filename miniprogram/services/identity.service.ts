import type { IdentityService } from '../models/fitness'
import { callCloud } from './cloud-client'
export const identityService: IdentityService = {
  getStudent: () => callCloud('auth', 'getStudent'),
  bindStudent: input => callCloud('auth', 'bindStudent', [input]),
}

