export interface AdminContact {
  name: string
  phone: string
  wechat: string
  email: string
  office: string
  hours: string
}
export interface SupportService {
  getAdminContact(): Promise<AdminContact>
}
