import {callCloud} from './cloud-client'
import type {Feedback,FeedbackPage,FeedbackQuery} from '../../../shared/feedback'
export const feedbackService={
 page:(query:FeedbackQuery)=>callCloud<FeedbackPage>('auth','getFeedbackPage',[query]),
 detail:(id:string)=>callCloud<Feedback>('auth','getFeedbackDetail',[id]),
 handle:(row:Feedback,status:string,reply='')=>callCloud<Feedback>('auth','handleFeedback',[{id:row.id,version:row.version,status,reply}]),
}
