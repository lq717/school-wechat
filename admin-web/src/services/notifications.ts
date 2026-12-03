import {callCloud} from './cloud-client'
import type {Notice,NoticeInput,NoticePage,NoticeReceipt} from '../../../shared/notifications'
export type Receipt=NoticeReceipt
export const notificationService={
 targets:(id:string,page:number)=>callCloud<{items:{id:string;username:string}[];total:number}>('auth','getNotificationTargetPage',[{id,page,pageSize:20}]),
 list:(page:number,pageSize:number,school:boolean)=>callCloud<NoticePage>('auth',school?'getNotificationPage':'getMessagePage',[{page,pageSize}]),
 detail:(id:string)=>callCloud<Notice>('auth','getMessage',[id]),
 save:(input:NoticeInput)=>callCloud<Notice>('auth','saveNotification',[input]),
 publish:(notice:Notice)=>callCloud<Notice>('auth','publishNotification',[{id:notice.id,version:notice.version}]),
 receipts:(id:string,page:number,pageSize:number)=>callCloud<{items:Receipt[];total:number}>('auth','getNotificationReceipts',[{id,page,pageSize}]),
}
