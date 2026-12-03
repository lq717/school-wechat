import {callCloud} from './cloud-client'
import {noticeLabels,type Notice,type NoticePage} from '../../shared/notifications'
export const notificationService={
 page:(page:number,pageSize=20)=>callCloud<NoticePage>('auth','getMessagePage',[{page,pageSize}]).then(value=>({...value,items:value.items.map(n=>({...n,categoryLabel:noticeLabels[n.category]}))})),
 detail:(id:string)=>callCloud<Notice>('auth','getMessage',[id]).then(n=>({...n,categoryLabel:noticeLabels[n.category]})),
}
