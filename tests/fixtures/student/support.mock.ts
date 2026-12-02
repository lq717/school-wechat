import type { AdminContact, SupportService } from '../../../miniprogram/models/support'

// 在取得学校确认的真实联系方式后填写；留空的渠道不在界面上显示。
const adminContact: AdminContact = {
  name: '体测管理员', phone: '', wechat: '', email: '', office: '', hours: '',
}
export const mockSupportService: SupportService = {
  async getAdminContact() { return { ...adminContact } },
}
