import {callCloud} from './cloud-client'
import type {Notice,NoticePage} from '../../shared/notifications'
export const notificationService={
 page:(page:number,pageSize=20)=>callCloud<NoticePage>('auth','getMessagePage',[{page,pageSize}]),
 detail:(id:string)=>callCloud<Notice>('auth','getMessage',[id]),
}
