const assert = require('node:assert/strict')
exports.run = async () => {
  const {
    supportService,
  } = require('../miniprogram/services/support.service.ts')
  let definition
  global.Component = (value) => (definition = value)
  require('../miniprogram/components/admin-contact/admin-contact.ts')
  delete global.Component
  const oldWx = global.wx,
    original = supportService.getAdminContact,
    calls = [],
    copies = []
  global.wx = {
    ...oldWx,
    makePhoneCall: (input) => calls.push(input.phoneNumber),
    setClipboardData: (input) => {
      copies.push(input.data)
      input.success()
    },
    showToast() {},
  }
  const contact = {
    name: '体测管理员',
    phone: '',
    wechat: '',
    email: '',
    office: '',
    hours: '',
  }
  const instance = {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(value) {
      Object.assign(this.data, value)
    },
    triggerEvent() {},
  }
  for (const [key, fn] of Object.entries(definition.methods))
    instance[key] = fn.bind(instance)
  try {
    supportService.getAdminContact = async () => ({ ...contact })
    await instance.loadContact()
    assert.equal(instance.data.hasContact, false)
    instance.callPhone()
    instance.copyContact({ currentTarget: { dataset: { field: 'wechat' } } })
    assert.equal(calls.length, 0)
    assert.equal(copies.length, 0)
    supportService.getAdminContact = async () => ({
      ...contact,
      phone: '01012345678',
      wechat: 'test-admin',
      email: 'admin@example.com',
    })
    await instance.loadContact()
    assert(instance.data.hasContact)
    instance.callPhone()
    assert.deepEqual(calls, ['01012345678'])
    instance.copyContact({ currentTarget: { dataset: { field: 'wechat' } } })
    assert.deepEqual(copies, ['test-admin'])
    supportService.getAdminContact = async () => {
      throw new Error('联系方式加载失败')
    }
    await instance.loadContact()
    assert.equal(instance.data.error, '联系方式加载失败')
    assert.equal(instance.data.loading, false)
    console.log('PASS 管理员联系入口：未配置不拨号、电话/复制操作及加载失败')
  } finally {
    global.wx = oldWx
    supportService.getAdminContact = original
  }
}
