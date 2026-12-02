export interface StudentReportPageQuery {page:number;pageSize:number;search:string;abnormal:boolean}
export type StudentReportRow=Record<string,unknown>
export async function getStudentReportPage(query:StudentReportPageQuery):Promise<{items:StudentReportRow[];total:number}>{
 if(import.meta.env.DEV){
  const fixture=await import('../../../tests/fixtures/report-preview.ts')
  return fixture.studentReportPage(query)
 }
 throw new Error('学生报表明细服务尚未配置')
}

export interface ReportPageQuery extends StudentReportPageQuery {tab:string;item:string}
export async function getReportPage(query:ReportPageQuery):Promise<{items:StudentReportRow[];total:number}>{
 if(query.tab==='details')return getStudentReportPage(query)
 if(import.meta.env.DEV){
  const fixture=await import('../../../tests/fixtures/report-preview.ts')
  return {items:fixture.createReportPreview().rows(query.tab,query.item,query.page,query.pageSize),total:query.tab==='history'?5:3}
 }
 throw new Error('统计报表分页服务尚未配置')
}
