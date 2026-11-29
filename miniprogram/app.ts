import { backendConfig } from './config/backend'
App<IAppOption>({
  globalData: {},
  onLaunch() {
    if (backendConfig.cloudEnvId) wx.cloud.init({ env: backendConfig.cloudEnvId, traceUser: false })
  },
})
