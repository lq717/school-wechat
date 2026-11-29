export interface PlatformIdentity { uid: string }
export interface PlatformSession extends PlatformIdentity {
  accessToken: string
  refreshToken: string
  expiresIn: number
}
export interface AuthProvider {
  login(username: string, password: string): Promise<PlatformSession>
  refresh(refreshToken: string): Promise<PlatformSession>
  verify(accessToken: string): Promise<PlatformIdentity>
  logout(accessToken: string): Promise<void>
  ensureUser(input: { uid: string; username: string; password: string }): Promise<PlatformIdentity>
  resetPassword(uid: string, password: string): Promise<void>
  getUser(uid: string): Promise<{ uid: string; username: string }>
}
