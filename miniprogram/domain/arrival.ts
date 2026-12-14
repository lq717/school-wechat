import type {LocationSample,VenueFence} from '../../shared/wechat-capabilities'
export function arrivalAssessment(sample:LocationSample,fence:VenueFence,now=Date.now()) {
 const valid=(lat:number,lng:number)=>Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180
 if(!valid(sample.latitude,sample.longitude)||!valid(fence.latitude,fence.longitude)||!Number.isFinite(sample.accuracy)||sample.accuracy<0||!Number.isFinite(fence.radiusMeters)||fence.radiusMeters<=0||!Number.isFinite(fence.maxAccuracyMeters)||fence.maxAccuracyMeters<=0)throw new Error('位置或场馆配置无效')
 if(!Number.isFinite(sample.capturedAt)||now-sample.capturedAt>60000||sample.capturedAt>now+5000)throw new Error('位置已过期，请重新获取')
 const rad=(v:number)=>v*Math.PI/180,dLat=rad(sample.latitude-fence.latitude),dLng=rad(sample.longitude-fence.longitude)
 const a=Math.sin(dLat/2)**2+Math.cos(rad(sample.latitude))*Math.cos(rad(fence.latitude))*Math.sin(dLng/2)**2
 const distance=6371000*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,a))))
 const uncertain=sample.accuracy>fence.maxAccuracyMeters||Math.abs(distance-fence.radiusMeters)<=sample.accuracy
 return {distanceMeters:Math.round(distance),status:uncertain?'uncertain' as const:distance<fence.radiusMeters?'inside' as const:'outside' as const}
}
