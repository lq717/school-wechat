export interface StatisticsQuery {itemCode?:string; year?:number; college?:string; grade?:number; sex?:string; className?:string;major?:string;page?:number;pageSize?:number;group?:'college'|'grade'|'sex'|'className'|'major'|'year' }
export interface StatisticsRow { name:string; count:number; scored:number; passed:number; excellent:number; passRate:number|null; excellentRate:number|null }
export interface StatisticsResult { groupTotal?:number;years:number[]; summary:StatisticsRow; groups:StatisticsRow[]; trend:StatisticsRow[]; weak:{name:string;count:number;failed:number;rate:number|null}[] }
