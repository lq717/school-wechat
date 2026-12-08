// 学生端与现场工作台共用已部署的五个 CloudBase 业务函数。
export const backendConfig = {
  cloudEnvId: 'sports-project-dev-d0c0vbf2ec085',
  // 当前连接真实云环境；本地数据测试需显式开启。
  useLocalInDevtools: false,
  localBaseUrl: 'http://127.0.0.1:5200',
  // 显式本地分析页面测试服务，仅开发者工具生效。
  localAnalysisPreviewUrl: 'http://127.0.0.1:5210',
}

// Local fixture authentication is available only in the desktop simulator.
// Preview/release clients always retain the real CloudBase authentication path.
export function getLocalBackendUrl(): string {
  if (!backendConfig.useLocalInDevtools) return ''
  try {
    if (wx.getSystemInfoSync().platform !== 'devtools' || wx.getAccountInfoSync().miniProgram.envVersion !== 'develop') return ''
  } catch { return '' }
  if (!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(backendConfig.localBaseUrl)) throw new Error('本地服务地址必须为本机回环地址')
  return backendConfig.localBaseUrl
}
