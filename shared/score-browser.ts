import type {CollegeReportRow,PageResult} from './administration'
import type {ResultBatch} from '../miniprogram/admin/models'
export interface ScoreQuery {
 page:number;pageSize:number;search?:string;academicYear?:string;batchId?:string;studentId?:string;college?:string;major?:string;className?:string;sex?:string;collegeYear?:number;
 published?:string;minScore?:number;maxScore?:number;itemCode?:string;minItemScore?:number;maxItemScore?:number;
 flag?:string;difference?:number;sort?:string;direction?:string
}
export interface ScoreRow extends CollegeReportRow {batchId:string;published:boolean;spread:number|null;delta:number|null;previousScore:number|null}
export interface ScoreDetail {row:ScoreRow;batch:ResultBatch}
export type ScorePage=PageResult<ScoreRow>
export const scoreItems=[{id:'vital',name:'肺活量'},{id:'sprint',name:'50米跑'},{id:'reach',name:'坐位体前屈'},{id:'jump',name:'立定跳远'},{id:'pullup',name:'引体向上'},{id:'situp',name:'仰卧起坐'},{id:'run800',name:'800米跑'},{id:'run1000',name:'1000米跑'}]
