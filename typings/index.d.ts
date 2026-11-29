/// <reference path="./types/index.d.ts" />

interface IAppOption {
  globalData: {
    bookingToChange?: string,
    userInfo?: WechatMiniprogram.UserInfo,
  }
  userInfoReadyCallback?: WechatMiniprogram.GetUserInfoSuccessCallback,
}
