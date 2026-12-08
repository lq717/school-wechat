import type {SubscriptionScene,VenueFence} from '../../shared/wechat-capabilities'
export const wechatCapabilities: {
 templates:Record<SubscriptionScene,string>; locationEnabled:boolean; venue:VenueFence|null
}={
 templates:{appointment_reminder:'',session_changed:'',results_published:''},
 // Enable only after the WeChat location permission and privacy declaration are approved.
 locationEnabled:false,venue:null,
}
