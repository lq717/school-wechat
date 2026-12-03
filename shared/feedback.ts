export interface Feedback {
 isRead?:boolean;id:string;category:string;description:string;context:string;status:'pending'|'processing'|'resolved';
 studentName:string;studentNo:string;college:string;className:string;createdAt:string;reply:string;repliedAt:string|null;version:number
}
export interface FeedbackQuery {page:number;pageSize:number;status?:string;category?:string;search?:string;college?:string;startDate?:string;endDate?:string}
export interface FeedbackPage {items:Feedback[];total:number;unread?:number}
export interface FeedbackQuota {remaining:number;limit:number;retryAfter:number}
export interface FeedbackInput {requestId:string;category:string;description:string;context:string}
export {feedbackCategories} from '../miniprogram/models/feedback'

export interface FeedbackService {
 getFeedbackQuota():Promise<FeedbackQuota>
 submitFeedback(input:FeedbackInput):Promise<Feedback>
 getMyFeedbackPage(query:FeedbackQuery):Promise<FeedbackPage>
 getMyFeedbackDetail(id:string):Promise<Feedback>
 getFeedbackPage(query:FeedbackQuery):Promise<FeedbackPage>
 getFeedbackDetail(id:string):Promise<Feedback>
 handleFeedback(input:{id:string;version:number;status:'processing'|'resolved';reply?:string}):Promise<Feedback>
}
