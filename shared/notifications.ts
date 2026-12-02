export interface Notice {id:string;title:string;body:string;category:'arrangement'|'policy';audience:'students'|'college_admin';collegeIds:string[];status:'draft'|'published';version:number;publishedAt:string|null;readAt?:string|null;recipients:number;readCount:number}
export interface NoticePage {items:Notice[];total:number;unread?:number}
export interface NoticeInput {id?:string;version?:number;title:string;body:string;category:Notice['category'];audience:Notice['audience'];collegeIds:string[]}
export interface NoticePageQuery {page:number;pageSize:number}
export interface NoticeReceipt {username:string;delivered_at:string;read_at:string|null}
export interface NotificationService {
 getMessagePage(query:NoticePageQuery):Promise<NoticePage>
 getMessage(id:string):Promise<Notice>
 getNotificationPage(query:NoticePageQuery):Promise<NoticePage>
 getNotificationReceipts(query:NoticePageQuery&{id:string}):Promise<{items:NoticeReceipt[];total:number}>
 saveNotification(input:NoticeInput):Promise<Notice>
 publishNotification(input:{id:string;version:number}):Promise<Notice>
}
