import {callCloud} from './cloud-client'

export interface AccessLog {
  id:string
  actor_name:string
  role:string
  operation:string
  success:boolean
  error_code:string
  occurred_at:string
}
export interface AccessLogQuery {
  page:number
  pageSize:number
  search:string
  result:string
  startDate?:string
  endDate?:string
}
export const accessLogsService={
  getPage:(query:AccessLogQuery)=>callCloud<{items:AccessLog[];total:number}>('auth','getAccessLogPage',[query]),
}
