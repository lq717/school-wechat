import {callCloud} from './cloud-client'
export interface WeekLog {completed:boolean;note:string;version:number}
export const adviceLogService={
 get:(reportId:string,week:number)=>callCloud<WeekLog>('fitness','getAdviceWeekLog',[{reportId,week}]),
 save:(input:WeekLog&{reportId:string;week:number;planId:string})=>callCloud('fitness','saveAdviceWeekLog',[input]),
}
