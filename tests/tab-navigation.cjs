const assert = require('node:assert/strict');

function definition(file) {
  let result;
  global.Component = value => { result = value; };
  try {
    delete require.cache[require.resolve(file)];
    require(file);
    return result;
  } finally { delete global.Component; }
}

function instance(config) {
  const owner = {
    data: JSON.parse(JSON.stringify(config.data)),
    setData(value) { Object.assign(this.data, value); },
  };
  for (const [key, method] of Object.entries(config.methods)) owner[key] = method.bind(owner);
  return owner;
}

exports.run = async () => {
  const oldWx = global.wx, oldPages = global.getCurrentPages, oldApp = global.getApp;
  const tabs = ['/pages/index/index', '/pages/sessions/sessions', '/pages/results/results', '/pages/profile/profile'];
  const config = definition('../miniprogram/custom-tab-bar/index.ts');
  const bars = tabs.map(() => instance(config));
  const pages = tabs.map(url => instance(definition('../miniprogram' + url + '.ts')));
  let current = 0, pending = null, calls = 0;
  global.getCurrentPages = () => [{ route: tabs[current].slice(1) }];
  global.getApp = () => ({ globalData: {} });
  global.wx = {
    ...oldWx, showToast() {},
    switchTab(options) { calls++; pending = options; },
  };
  pages.forEach((page, index) => {
    page.getTabBar = () => bars[index];
    page.refresh = async () => {};
  });
  function show(index) {
    if (pages[current].onHide) pages[current].onHide();
    current = index;
    pages[index].onShow();
  }
  function click(index) { bars[current].change({ detail: { value: tabs[index] } }); }
  try {
    bars.forEach((bar, index) => {
      current = index;
      config.lifetimes.attached.call(bar);
    });
    show(0);
    click(1);
    assert(pending, '点击预约必须发起切换');
    const first = pending; pending = null;
    show(1);
    if (first.success) first.success();
    assert.equal(bars[0].data.value, tabs[0], '成功回调不能把已隐藏首页的导航选中值改为预约');

    // 页面可能通过首页入口/详情页改约等方式切换，不能只依赖导航栏点击。
    for (let round = 0; round < 5; round++) {
      for (const target of [2, 3, 0, 1, 0, 3, 2, 1]) {
        const before = calls;
        click(target);
        assert.equal(calls, before + 1, '反复往返后仍能发起跳转');
        const request = pending; pending = null;
        show(target);
        if (request.success) request.success();
        assert.equal(bars[target].data.value, tabs[target], '缓存页面显示时必须同步当前选中项');
      }
    }
    show(3);
    assert.equal(bars[3].data.value, tabs[3], '程序跳转也要同步导航');
    const before = calls;
    click(3);
    assert.equal(calls, before, '点击当前页面无需重复跳转');

    // 即便视图状态陈旧，是否需要跳转也应以实际路由为准。
    bars[current].setData({ value: tabs[0] });
    click(0);
    assert.equal(calls, before + 1, '错误的历史选中值不能阻止跳转');
    const failed = pending; pending = null;
    if (failed.fail) failed.fail({ errMsg: 'switchTab:fail' });
    assert.equal(bars[current].data.value, tabs[current], '失败后恢复实际页面的选中值');
    click(0);
    assert(pending, '失败后允许再次点击重试');
    console.log('PASS 底部导航：缓存实例、40 次往返、程序跳转、陈旧状态与失败重试');
  } finally {
    for (const page of pages) if (page.onHide) page.onHide();
    global.wx = oldWx; global.getCurrentPages = oldPages; global.getApp = oldApp;
  }
};
