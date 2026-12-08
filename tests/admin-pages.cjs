const assert = require('node:assert/strict')
function page(file) {
  let definition
  global.Component = (value) => (definition = value)
  try {
    delete require.cache[require.resolve(file)]
    require(file)
  } finally {
    delete global.Component
  }
  const owner = {
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(value) {
      Object.assign(this.data, value)
    },
  }
  for (const [key, method] of Object.entries(definition.methods))
    owner[key] = method.bind(owner)
  return owner
}
exports.run = async () => {
  const oldWx = global.wx,
    calls = []
  global.wx = {
    ...oldWx,
    showToast() {},
    switchTab(options) {
      calls.push(options.url)
      options.complete?.()
    },
    navigateTo(options) {
      calls.push(options.url)
      options.complete?.()
    },
  }
  try {
    const login = page('../miniprogram/pages/login/login.ts')
    login.enter({ currentTarget: { dataset: { role: 'student' } } })
    assert.equal(calls.pop(), '/pages/account-login/account-login?role=student')
    assert.equal(login.data.busy, false)
    login.enter({ currentTarget: { dataset: { role: 'admin' } } })
    assert.equal(calls.pop(), '/pages/account-login/account-login?role=admin')
    const account = page('../miniprogram/pages/account-login/account-login.ts')
    const { authService } = require('../miniprogram/services/auth.service.ts')
    const realLogin = authService.login
    authService.login = async (username, password) => {
      assert.equal(username, 'test-only-account')
      assert.equal(password, 'test-only-password')
    }
    account.onLoad({ role: 'student' })
    await account.submit()
    assert.equal(calls.length, 0, '空账号密码不得跳过认证')
    account.setData({ account: 'test-only-account', password: 'test-only-password' })
    await account.submit()
    assert.equal(calls.pop(), '/pages/index/index')
    account.onLoad({ role: 'admin' })
    account.setData({ password: 'test-only-password' })
    await account.submit()
    assert.equal(
      calls.pop(),
      '/admin/pages/workbench/workbench',
      '账号认证成功后进入现场工作台',
    )
    assert.equal(account.data.busy, false)
    authService.login = realLogin
    const {
      adminService,
    } = require('../miniprogram/admin/services/admin.service.ts')
    const list = page('../miniprogram/admin/pages/bookings/bookings.ts')
    list.onLoad({ sessionId: 'session-1' })
    await list.refresh()
    assert(list.data.visible.length)
    assert.deepEqual(
      list.data.filters.map((item) => item.label),
      ['全部', '待签到', '已签到'],
    )
    assert.equal(typeof list.ask, 'undefined')
    assert.equal(typeof list.confirmBatch, 'undefined')
    await list.openSessionPicker()
    assert.equal(list.data.sessionPickerVisible, true)
    list.closeSessionPicker()
    assert.equal(list.data.sessionPickerVisible, false)
    assert.equal(list.data.sessionId, 'session-1', '取消选择不改变筛选')
    list.chooseSession({currentTarget:{dataset:{id:'session-2'}}});await list.loadPage(1)
    assert.equal(list.data.sessionId, 'session-2')
    assert.equal(list.data.page, 1)
    assert(list.data.visible.every((item) => item.sessionId === 'session-2'))
    list.chooseSession({currentTarget:{dataset:{id:''}}});await list.loadPage(1)
    assert.equal(list.data.sessionId, '')
    const originalPage = adminService.getBookingPage,
      originalAll = adminService.getBookings
    const sample = (await originalPage({ page: 1, pageSize: 1 })).items[0]
    const many = Array.from({ length: 75 }, (_, index) => ({
      ...sample,
      id: 'many-' + index,
    }))
    adminService.getBookings = async () => {
      throw new Error('手机名单不能请求全部记录')
    }
    adminService.getBookingPage = async (query) => ({
      items: many.slice(
        (query.page - 1) * query.pageSize,
        query.page * query.pageSize,
      ),
      total: 75,
      page: query.page,
      pageSize: query.pageSize,
    })
    try {
      await list.loadPage(1)
      assert.equal(list.data.total, 75)
      assert.equal(list.data.visible.length, 20)
      await list.loadPage(2)
      assert.equal(list.data.visible[0].id, 'many-20')
      assert.equal(list.data.visible.length, 20)
      await list.loadPage(4)
      assert.equal(list.data.visible.length, 15)
      list.toggleDetail({ currentTarget: { dataset: { id: 'many-60' } } })
      assert.equal(list.data.expandedId, 'many-60')
      await list.refresh()
      assert.equal(list.data.page, 1)
      assert.equal(list.data.expandedId, '')
    } finally {
      adminService.getBookingPage = originalPage
      adminService.getBookings = originalAll
    }
    const savedPage = adminService.getBookingPage
    let finishHidden
    adminService.getBookingPage = () =>
      new Promise((resolve) => (finishHidden = resolve))
    try {
      await list.openSessionPicker()
      const pending = list.loadPage(1),
        previous = list.data.visible
      list.onHide()
      assert.equal(list.data.pageVisible, false)
      assert.equal(list.data.sessionPickerVisible, false)
      finishHidden({ items: [], total: 0, page: 1, pageSize: 20 })
      await pending
      assert.deepEqual(list.data.visible, previous, '隐藏页面不接收旧请求回写')
    } finally {
      adminService.getBookingPage = savedPage
    }
    list.onShow()
    await list.refresh()
    assert.equal(list.data.pageVisible, true)
    const workbench = page('../miniprogram/admin/pages/workbench/workbench.ts')
    await workbench.refresh()
    assert.equal(workbench.data.loaded, true)
    const refreshing = workbench.refresh()
    assert.equal(
      workbench.data.loading,
      false,
      '返回工作台刷新时保留页面，不切回整页加载',
    )
    await refreshing
    const scanner = page('../miniprogram/admin/pages/checkin/checkin.ts')
    scanner.onLoad({ sessionId: 'session-2' })
    const credential = (await adminService.getBookings('session-1'))[0]
      .credential
    scanner.setData({ credential })
    await scanner.lookup()
    assert.equal(scanner.data.booking, null)
    assert(scanner.data.actionError.includes('不属于当前场次'))
    scanner.setData({ sessionId: '', credential: '不存在' })
    await scanner.lookup()
    assert.equal(scanner.data.booking, null)
    assert(scanner.data.actionError)
    scanner.setData({ credential })
    await scanner.lookup()
    assert.equal(scanner.data.booking.student.name, '陈同学')
    await scanner.lookup(true)
    assert.equal(scanner.data.booking.status, 'checked_in', '扫码成功自动签到')
    assert(scanner.data.booking.checkedInAt)
    const version = scanner.data.booking.version
    await scanner.lookup(true)
    assert.equal(scanner.data.booking.version, version, '重复扫码不重复签到')
    scanner.input({ detail: { value: '其他预约码' } })
    assert.equal(scanner.data.booking, null, '更换输入必须清除旧凭证')
    const savedCheckin = {
      find: adminService.findCredential,
      sessions: adminService.getSession,
      change: adminService.changeBooking,
    }
    let changes = 0,
      resolveRead
    const reserved = {
      ...(await adminService.getBookings('session-1'))[0],
      status: 'reserved',
    }
    adminService.changeBooking = async () => {
      changes++
      return { ...reserved, status: 'checked_in' }
    }
    try {
      const leaving = page('../miniprogram/admin/pages/checkin/checkin.ts')
      leaving.setData({ credential: reserved.credential })
      adminService.findCredential = () =>
        new Promise((resolve) => (resolveRead = resolve))
      const pendingRead = leaving.lookup(true)
      leaving.onUnload()
      resolveRead(reserved)
      await pendingRead
      assert.equal(changes, 0, '退出页面后预约查询才返回，不得继续写入签到')
      adminService.findCredential = async () => reserved
      adminService.getSession = async () => {
        throw new Error('场次查询失败')
      }
      const failed = page('../miniprogram/admin/pages/checkin/checkin.ts')
      failed.setData({ credential: reserved.credential })
      await failed.lookup(true)
      assert.equal(changes, 0, '展示查询失败时不得先写签到再报失败')
      assert.equal(failed.data.actionError, '场次查询失败')
    } finally {
      adminService.findCredential = savedCheckin.find
      adminService.getSession = savedCheckin.sessions
      adminService.changeBooking = savedCheckin.change
    }
    const { runAction, retire } = require('../miniprogram/admin/view.ts')
    let resolve
    const retired = {
      data: { busy: false },
      updates: [],
      setData(value) {
        Object.assign(this.data, value)
        this.updates.push(value)
      },
    }
    const task = runAction(
      retired,
      () => new Promise((done) => (resolve = done)),
      () => assert.fail('卸载后不能回写'),
    )
    retire(retired)
    const count = retired.updates.length
    resolve({})
    await task
    assert.equal(retired.updates.length, count)
    console.log(
      'PASS 身份直达、75人分页、详情折叠、扫码自动签到、防重复与卸载隔离',
    )
  } finally {
    global.wx = oldWx
  }
}
