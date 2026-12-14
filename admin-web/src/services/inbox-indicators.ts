import {ref} from 'vue'
import {access} from './auth'
import {callCloud} from './cloud-client'
export const unreadFeedback=ref(0),unreadNotices=ref(0)
let version=0
export async function refreshInbox(){const ticket=++version;if(!access.value||access.value.level==='system'){unreadFeedback.value=0;unreadNotices.value=0;return}const feedback=access.value.level==='school'?callCloud<{unread?:number}>('auth','getFeedbackPage',[{page:1,pageSize:1}]):Promise.resolve({unread:0});const results=await Promise.allSettled([feedback,callCloud<{unread?:number}>('auth','getMessagePage',[{page:1,pageSize:1}])]);if(ticket!==version)return;unreadFeedback.value=results[0].status==='fulfilled'?results[0].value.unread||0:0;unreadNotices.value=results[1].status==='fulfilled'?results[1].value.unread||0:0}
