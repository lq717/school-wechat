import { callCloud } from './cloud-client'
import type { AccountPage, ReportRevision, ReportRevisionInput, ManagementReadService, PageQuery, PageResult, CollegeReportRow, CollegeOverview } from '../../../shared/administration'
import type { AccountAccessInput } from '../../../shared/access'
import type {College} from '../../../shared/colleges'
import type {StatisticsQuery,StatisticsResult} from '../../../shared/statistics'
import type { ResultBatch } from './admin'
export interface Round { id:string; name:string; academicYear:string; sequence:number }
type ReadResult<K extends keyof ManagementReadService> = Awaited<ReturnType<ManagementReadService[K]>>
export const managementService = {
  getStatistics:(query:StatisticsQuery)=>callCloud<StatisticsResult>('admin','getStatistics',[query]),
  getColleges:()=>callCloud<College[]>('admin','getColleges'),
  saveCollege:(input:{id?:string;version?:number;name:string})=>callCloud<{id:string;name:string}>('admin','saveCollege',[input]),
  getCollegeOverview:()=>callCloud<CollegeOverview>('admin','getCollegeOverview'),
  getCollegeReportPage:(query:PageQuery & {academicYear?:string},exporting=false)=>callCloud<PageResult<CollegeReportRow>>('admin',exporting?'exportCollegeReportPage':'getCollegeReportPage',[query]),
  setAccountAccess:(input:AccountAccessInput)=>callCloud<{id:string;version:number}>('auth','setAccountAccess',[input]),
  getOverview: () => callCloud<ReadResult<'getOverview'>>('admin','getOverview'),
  getStudentPage: (query:PageQuery & {college?:string}) => callCloud<ReadResult<'getStudentPage'>>('admin','getStudentPage',[query]),
  getSessionPage: (query:PageQuery & {state?:string;date?:string}) => callCloud<ReadResult<'getSessionPage'>>('admin','getSessionPage',[query]),
  getResultBatchPage: (query:PageQuery & {published?:boolean}) => callCloud<ReadResult<'getResultBatchPage'>>('admin','getResultBatchPage',[query]),
  getResultBatch: (id:string) => callCloud<ResultBatch>('admin','getResultBatch',[id]),
  getRounds: () => callCloud<Round[]>('admin','getRounds'),
  createRound: (input:{name:string;academicYear:string;sequence:number}) => callCloud<Round>('admin','createRound',[input]),
  getAccounts: (query:{page:number;pageSize:number;search?:string;kind?:'managers'|'students'}) => callCloud<AccountPage>('auth','getAccounts',[query]),
  provisionAccount: (input:{username:string;password:string;studentId?:string;role?:string;college?:string;permissions?:AccountAccessInput['permissions']}) => callCloud('auth','provisionAccount',[input]),
  linkAccount: (accountId:string,uid:string,version:number) => callCloud('auth','linkAccount',[{accountId,uid,version}]),
  resetPassword: (id:string,password:string) => callCloud('auth','resetPassword',[id,password]),
  setDisabled: (id:string,disabled:boolean,version:number) => callCloud('auth','setAccountDisabled',[id,disabled,version]),
  reviseReport: (input:ReportRevisionInput) => callCloud<ResultBatch>('admin','reviseReport',[input]),
  getRevisions: (id:string) => callCloud<ReportRevision[]>('admin','getReportRevisions',[id]),
}
