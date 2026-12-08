// The installed platform typings predate this documented privacy API.
declare namespace WechatMiniprogram {
 interface Wx {
  requirePrivacyAuthorize(options:{success:()=>void;fail:()=>void}):void
 }
}
