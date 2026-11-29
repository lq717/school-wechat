import type { SupportService } from '../models/support'
import { callCloud } from './cloud-client'
export const supportService: SupportService = { getAdminContact: () => callCloud('auth', 'getAdminContact') }

