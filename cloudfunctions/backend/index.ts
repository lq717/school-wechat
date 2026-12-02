import type { ApiResult } from '../../shared/errors'
import type { AppointmentCommand } from '../../shared/contracts'
import { createAppointmentCore } from '../core/appointment'
import { failure, BusinessError } from '../core/errors'
import { createPgBookingStore, dbNow, read, type SqlPool } from './sql'
import { createCrypto } from './crypto'
import { createAuth } from './auth'
import { createAdmin } from './admin'
import {createImpersonation} from './impersonation'
import { getPersonalAnalysis } from './analysis'
import {createQueryPages} from './query-pages'
import {createExemptions} from './exemptions'
import {checkinStaff} from './models'
import {createSlotBrowser} from './slot-browser'
import { envelope, object, uuid, academicYear, bad } from './validation'
import { studentId, booking, bookingSelect, slot, sessionSelect, report, reportSelect } from './models'
import type { AuthProvider } from '../../shared/platform-auth'
export interface BackendConfig { scope: string; credentialKey: string }
export interface WechatIdentity { appId: string; openId: string }
export function createBackend(pool:SqlPool,config:BackendConfig,provider?:AuthProvider) {
  const unavailable=async():Promise<never>=>{throw new BusinessError('BACKEND_NOT_CONFIGURED','尚未配置 CloudBase Auth')}
  const authProvider=provider||{login:unavailable,refresh:unavailable,verify:unavailable,logout:unavailable,
    ensureUser:unavailable,resetPassword:unavailable,getUser:unavailable}
  const crypto=createCrypto(config.credentialKey),auth=createAuth(pool,config.scope,authProvider),admin=createAdmin(pool,crypto.open)
  const core=createAppointmentCore(createPgBookingStore(pool,crypto),crypto.issuer)
  const impersonation=createImpersonation(pool,config.scope)
  const pages=createQueryPages(pool,crypto.open)
  const browseSlots=createSlotBrowser(pool,crypto.open)
  const exemptions=createExemptions(pool)
  return {
    async dispatch(group:string,value:unknown,wechat?:WechatIdentity):Promise<ApiResult<unknown>>{
      try{
        const {action,args,accessToken,impersonationId}=envelope(value)
        if(impersonationId&&group==='auth'&&['login','refresh','logout','startImpersonation','endImpersonation'].includes(action))bad('身份操作不能携带代入上下文')
        let data:unknown
        if(group==='auth'&&action==='login'){
          if(args.length!==2)bad()
          data=await auth.login(args,wechat)
        }else if(group==='auth'&&action==='refresh'){
          if(args.length!==1)bad()
          data=await auth.refresh(args[0])
        }else if(group==='auth'&&action==='logout'){
          if(args.length||!accessToken)bad()
          data=await auth.logout(accessToken)
        }else{
          const owner=await auth.resolve(accessToken)
          if(group==='auth'&&action==='startImpersonation')return {success:true,data:await impersonation.start(owner,args[0])}
          if(group==='auth'&&action==='endImpersonation')return {success:true,data:await impersonation.end(owner,args[0])}
          const actor=impersonationId?await impersonation.resolve(owner,impersonationId,group,action):owner
          if(group==='auth'){
            switch(action){
              case 'getStudent':data=await auth.getStudent(actor);break
              case 'getSession':data={student:await auth.getStudent(actor),roles:actor.roles};break
              case 'provisionAccount':data=await auth.provision(actor,args[0]);break
              case 'resetPassword':data=await auth.resetPassword(actor,args[0],args[1]);break
              case 'linkAccount':data=await auth.linkAccount(actor,args[0]);break
              case 'getAccounts':data=await auth.getAccounts(actor,args[0]);break
              case 'setAccountDisabled':data=await auth.setAccountDisabled(actor,args[0],args[1],args[2]);break
              case 'bindStudent':throw new BusinessError('FORBIDDEN','学生身份由学校预录账号关联，请联系管理员核实名单')
              case 'getAdminContact':data=await read(pool,async c=>(await c.query("SELECT value FROM fitness.settings WHERE key='admin_contact'")).rows[0]?.value||
                {name:'',phone:'',wechat:'',email:'',office:'',hours:''});break
              default:bad('未知身份操作')
            }
          }else if(group==='admin'||group==='checkin'){
            if(group==='admin'&&['getExemptionPage','getExemptionDetail','reviewExemption'].includes(action))return {success:true,data:await exemptions.dispatch(actor,action,args)}
            if(group==='admin'&&action==='getSessionOptionPage'){checkinStaff(actor);return {success:true,data:await pages.sessionOptions(args[0])}}
            if(group==='admin'&&action==='getWorkbenchPage'){checkinStaff(actor);return {success:true,data:await pages.workbench(args[0])}}
            if(group==='checkin'&&!['findCredential','changeBooking','getSessions','getBookingPage'].includes(action))bad('未知签到操作')
            data=await admin.dispatch(actor,action,args)
          }else if(group==='appointment'){
            const person=studentId(actor)
            if(['getExemptRounds','submitExemption','withdrawExemption','getMyExemptions'].includes(action))return {success:true,data:await exemptions.dispatch(actor,action,args)}
            if(action==='getSlotBrowser')return {success:true,data:await browseSlots(person,args[0])}
            if(action==='getBookingPage')return {success:true,data:await pages.bookings(person,args[0])}
            if(['getSlots','getSlot'].includes(action)){
              const id=action==='getSlot'?uuid(args[0]):null
              data=await read(pool,async c=>{
                const rows=(await c.query(sessionSelect+(id?' WHERE s.id=$1':" WHERE s.end_at >= (date_trunc('day',clock_timestamp() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai') ORDER BY s.start_at"),id?[id]:[])).rows
                const now=await dbNow(c),result=rows.map(x=>slot(x,now))
                if(id&&!result.length)throw new BusinessError('NOT_FOUND','场次不存在')
                return id?result[0]:result
              })
            }else if(['getBookings','getBooking'].includes(action)){
              const id=action==='getBooking'?uuid(args[0]):null
              const query=!id&&args[0]?object(args[0]):{},values:unknown[]=[person]
              let filter=' WHERE b.student_id=$1'
              if(id){values.push(id);filter+=' AND b.id=$2'}
              else{if(query.status==='active')filter+=" AND b.status IN ('reserved','checked_in','entered') AND s.end_at>clock_timestamp()";if(query.slotId){values.push(uuid(query.slotId));filter+=' AND b.session_id=$'+values.length}}
              data=await read(pool,async c=>{
                const rows=(await c.query(bookingSelect+filter+' ORDER BY b.created_at DESC',values)).rows
                const now=await dbNow(c),result=rows.map(x=>booking(x,now,crypto.open))
                if(id&&!result.length)throw new BusinessError('NOT_FOUND','预约不存在')
                return id?result[0]:result
              })
            }else{
              let command:AppointmentCommand
              switch(action){
                case 'createBooking':{
                  const input=object(args[0]);uuid(input.slotId)
                  command={action,input:input as unknown as Extract<AppointmentCommand,{action:'createBooking'}>['input']};break
                }
                case 'rescheduleBooking':{
                  const input=object(args[0]);uuid(input.slotId);uuid(input.bookingId)
                  command={action,input:input as unknown as Extract<AppointmentCommand,{action:'rescheduleBooking'}>['input']};break
                }
                case 'cancelBooking':case 'abandonBooking':{
                  uuid(args[0]);const input=object(args[1])
                  command={action,input:{...input,bookingId:String(args[0]),requestId:input.requestId as string}};break
                }
                default:bad('未知预约操作')
              }
              const result=await core.execute({accountId:actor.accountId,studentId:person},command)
              // 从核心结果的快照映射，重放旧 requestId 不会被当前预约状态改写。
              data=await read(pool,async c=>{
                const s=(await c.query(sessionSelect+' WHERE s.id=$1',[result.booking.sessionId])).rows[0],b=result.booking
                const dto=booking({...s,id:b.id,status:b.status,session_id:b.sessionId,credential_ciphertext:null},
                  b.updatedAt,crypto.open)
                dto.credential=b.status==='reserved'?(result.credential||''):''
                return dto
              })
            }
          }else if(group==='fitness'){
            const person=studentId(actor)
            if(action==='getMyAnalysis'||action==='getMyAdvice')return {success:true,data:await getPersonalAnalysis(pool,person,uuid(args[0]),action)}
            if(action==='getReportPage')return {success:true,data:await pages.reports(person,args[0])}
            if(!['getReports','getReport'].includes(action))bad('未知成绩操作')
            const id=action==='getReport'?uuid(args[0]):null
            const query=args[0]&&action==='getReports'?object(args[0]):{}
            const year=query.academicYear?academicYear(query.academicYear):null
            data=await read(pool,async c=>{
              const rows=(await c.query(reportSelect+' WHERE f.student_id=$1 AND b.published'+(id?' AND f.id=$2':' AND ($2::int IS NULL OR b.academic_year_start=$2)')+' ORDER BY b.test_date DESC,f.updated_at DESC',[person,id||year])).rows
              const ids=rows.map(r=>r.id)
              const items=ids.length?(await c.query('SELECT * FROM fitness.report_items WHERE report_id=ANY($1::uuid[]) ORDER BY report_id,item_code',[ids])).rows:[]
              const result=[]
              for(const row of rows)result.push(await report(c,row,items.filter(item=>item.report_id===row.id)))
              if(id&&!result.length)throw new BusinessError('NOT_FOUND','成绩不存在或尚未发布')
              return id?result[0]:result
            })
          }else bad('未知云函数')
        }
        return {success:true,data}
      }catch(error){return failure(error)}
    },
  }
}
