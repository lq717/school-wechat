export interface ArchiveRow {id:string;report_id:string;report_version:number;student_id:string;student_no:string;student_name:string;college:string;major:string;class_name:string;sex:string;college_year:number;total_score:number|null;grade:string;scoring_version:string;academic_year_start:number;batch_name:string;test_date:string;created_at:string;batch_version:number;published:boolean;payload?:ArchivePayload}
export interface ArchivePayload {report:Record<string,unknown>;items:Array<{item_code:string;unit:string;measured_value:number|null;score:number|null;status:string}>}
export interface ArchiveQuery {page:number;pageSize:number;year?:string;college?:string;className?:string;search?:string;reportId?:string}
export const archiveItemLabels:Record<string,string>={height:'身高',weight:'体重',vital:'肺活量',sprint:'50米跑',reach:'坐位体前屈',jump:'立定跳远',pullup:'引体向上',situp:'仰卧起坐',run800:'800米跑',run1000:'1000米跑'}
export const archiveUnitLabels:Record<string,string>={s:'秒',count:'次',cm:'厘米',kg:'千克',mL:'毫升'}
export const archiveStatusLabels:Record<string,string>={measured:'已测',missing:'缺测',exempt:'免测',pending:'待核分'}
