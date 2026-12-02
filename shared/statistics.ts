export interface StatisticsQuery { year?:number; college?:string; grade?:number; sex?:string; group?:'college'|'grade'|'sex' }
export interface StatisticsRow { name:string; count:number; scored:number; passed:number; excellent:number; passRate:number|null; excellentRate:number|null }
export interface StatisticsResult { years:number[]; summary:StatisticsRow; groups:StatisticsRow[]; trend:StatisticsRow[]; weak:{name:string;count:number;failed:number;rate:number|null}[] }
