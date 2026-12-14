import type { IdentityService, Student } from './frontend'
import type { AccountPage, AccountPageQuery } from './administration'
import type { AccessContext, AccountAccessInput } from './access'
export type AdminRole = 'administrator' | 'college_administrator' | 'checkin_staff' | 'super_administrator'
export interface AuthLoginResult {
  uid: string
  accessToken: string
  refreshToken: string
  expiresIn: number
  expiresAt: number
  student: Student | null
  roles: AdminRole[]
  access: AccessContext
}
export interface ProvisionAccount {
  username: string
  password: string
  studentId?: string
  role?: Exclude<AdminRole, 'super_administrator'>
  college?: string
  permissions?: AccountAccessInput['permissions']
}
export interface BackendAuthService extends IdentityService {
  getAccounts(query: AccountPageQuery): Promise<AccountPage>
  setAccountDisabled(id: string, disabled: boolean, version: number): Promise<{ id: string; disabled: boolean; version: number }>
  login(username: string, password: string): Promise<AuthLoginResult>
  refresh(refreshToken: string): Promise<AuthLoginResult>
  getSession(): Promise<{ student: Student | null; roles: AdminRole[]; access: AccessContext }>
  setAccountAccess(input: AccountAccessInput): Promise<{ id: string; version: number }>
  logout(): Promise<null>
  provisionAccount(input: ProvisionAccount): Promise<{
    id: string; uid: string; username: string; studentId: string | null; role: AdminRole | null
  }>
  resetPassword(accountId: string, newPassword: string): Promise<null>
  linkAccount(input: { accountId: string; uid: string; version: number }): Promise<{ id: string; uid: string }>
}
export interface TestRound { id: string; name: string; academicYear: string; sequence: number }
