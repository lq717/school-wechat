export type SubscriptionScene='appointment_reminder'|'session_changed'|'results_published'
export interface VenueFence { latitude:number; longitude:number; radiusMeters:number; maxAccuracyMeters:number }
export interface LocationSample { latitude:number; longitude:number; accuracy:number; capturedAt:number }
// These are business API contracts, not proof of a WeChat delivery or physical presence.
export interface SubscriptionReceipt {requestId:string;scene:SubscriptionScene;templateId:string;decision:'accept'|'reject'|'ban';bookingId?:string}
export interface ArrivalInput {bookingId:string;requestId:string;sample:LocationSample}
