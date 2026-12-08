export const noticeLabels={arrangement:'体测安排',policy:'政策变更',feedback:'反馈回复',booking:'预约提醒',results:'成绩发布',advice:'处方更新',review:'审核结果',warning:'异常预警'}
export interface NoticeTarget {mode?:'all'|'failed';academicYear?:string;className?:string;major?:string}
export interface Notice {categoryLabel?:string;eventType?:string|null;destination?:Record<string,string>;originCollege?:string|null;target?:NoticeTarget;id:string;title:string;body:string;category:keyof typeof noticeLabels;audience:'students'|'college_admin'|'managers';collegeIds:string[];status:'draft'|'published';version:number;publishedAt:string|null;readAt?:string|null;recipients:number;readCount:number}
export interface NoticePage {items:Notice[];total:number;unread?:number}
export interface NoticeInput {target?:NoticeTarget;id?:string;version?:number;title:string;body:string;category:Notice['category'];audience:Notice['audience'];collegeIds:string[]}
export interface NoticePageQuery {page:number;pageSize:number}
export interface NoticeReceipt {username:string;delivered_at:string;read_at:string|null}
export interface NotificationService {
 getNotificationTargetPage(query:NoticePageQuery&{id:string}):Promise<{items:{id:string;username:string}[];total:number}>
 getMessagePage(query:NoticePageQuery):Promise<NoticePage>
 getMessage(id:string):Promise<Notice>
 getNotificationPage(query:NoticePageQuery):Promise<NoticePage>
 getNotificationReceipts(query:NoticePageQuery&{id:string}):Promise<{items:NoticeReceipt[];total:number}>
 saveNotification(input:NoticeInput):Promise<Notice>
 publishNotification(input:{id:string;version:number}):Promise<Notice>
}
