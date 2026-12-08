import {callCloud} from './cloud-client'
import type {Feedback,FeedbackInput,FeedbackPage,FeedbackQuota} from '../../shared/feedback'
export const feedbackService={
 quota:()=>callCloud<FeedbackQuota>('auth','getFeedbackQuota'),
 submit:(input:FeedbackInput)=>callCloud<Feedback>('auth','submitFeedback',[input]),
 page:(page:number)=>callCloud<FeedbackPage>('auth','getMyFeedbackPage',[{page,pageSize:20}]),
 detail:(id:string)=>callCloud<Feedback>('auth','getMyFeedbackDetail',[id]),
}
