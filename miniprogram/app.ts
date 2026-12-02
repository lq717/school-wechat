import { backendConfig, getLocalBackendUrl } from './config/backend'
App<IAppOption>({
  globalData: {},
  onLaunch() {
    if (!getLocalBackendUrl() && backendConfig.cloudEnvId) wx.cloud.init({ env: backendConfig.cloudEnvId, traceUser: false })
  },
})
