export const eventLabels={booking:'预约开放',results:'成绩发布',advice:'处方更新',review:'审核结果',warning:'异常预警',feedback:'反馈回复'}
export type EventKind=keyof typeof eventLabels
export interface AutomationSettings {version:number;rules:Record<EventKind,boolean>;failedScore:number;declineDelta:number;exemptMin:number;exemptPercent:number;exemptDays:number}
export interface AutomationEvent {id:string;event_type:EventKind;status:'delivered'|'disabled'|'empty';recipients:number;created_at:string;read_count:number}
export interface HealthAlert {id:string;kind:'failed'|'decline'|'exempt_cluster';academic_year_start:number;college:string;class_name:string;title:string;body:string;created_at:string;notice_id:string|null}
