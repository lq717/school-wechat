import type { SqlClient, Row } from './sql'
import { millis } from './sql'
import type { AdminStudent, AdminBooking, AdminSession } from '../../miniprogram/admin/models'
import type { Booking, TestSlot, FitnessReport, TestItem } from '../../miniprogram/models/fitness'
import { shanghaiDay } from './validation'
import { isSchool, type AccessContext } from '../../shared/access'
export interface Actor { accountId: string; studentId?: string; roles: string[]; access?: AccessContext }
export function systemAdministrator(actor:Actor){if(!actor.roles.includes('super_administrator'))throw new BusinessError('FORBIDDEN','需要系统管理员权限')}
export function administrator(actor: Actor) {
  if (!isSchool(actor.roles)) throw new BusinessError('FORBIDDEN','需要学校管理员权限')
}
export function checkinStaff(actor: Actor) {
  if (!isSchool(actor.roles) && (actor.roles.includes('college_administrator') || !actor.roles.includes('checkin_staff'))) throw new BusinessError('FORBIDDEN','需要签到权限')
}
export function studentId(actor: Actor) {
  if(actor.access?.level==='college')throw new BusinessError('FORBIDDEN','学院账号不能使用学生个人数据入口')
  if (!actor.studentId) throw new BusinessError('STUDENT_NOT_BOUND','请联系管理员核实学生账号')
  return actor.studentId
}
import { BusinessError } from '../core/errors'
export function student(row: Row): AdminStudent {
  return {major:String(row.major||''),id:String(row.id),studentNo:String(row.student_no),name:String(row.name),college:String(row.college),
    className:String(row.class_name),sex:row.sex as AdminStudent['sex'],collegeYear:Number(row.college_year) as AdminStudent['collegeYear']}
}
const clockTime = (value: unknown) => new Date(millis(value)+8*3600000).toISOString().slice(11,16)
const dateKey = (value: unknown) => shanghaiDay(millis(value))
const states: Record<string,string> = {reserved:'已预约',checked_in:'已签到',cancelled:'已取消',absent:'未到场',withdrawn:'已放弃'}
export const sessionSelect = "SELECT s.*,ARRAY(SELECT college_id FROM fitness.session_colleges sc WHERE sc.session_id=s.id ORDER BY college_id) AS college_ids,r.name AS round_name,a.occupied_count,a.checked_in_count,a.remaining FROM fitness.sessions s JOIN fitness.test_rounds r ON r.id=s.round_id JOIN fitness.session_attendance a ON a.session_id=s.id"
export function adminSession(row: Row): AdminSession {
  return {id:String(row.id),roundId:String(row.round_id),version:Number(row.version),title:String(row.title),date:dateKey(row.start_at),
    collegeIds:row.college_ids as string[],collegeYears:row.college_years as number[],bookingOpenAt:row.booking_open_at?new Date(millis(row.booking_open_at)+8*3600000).toISOString().slice(0,16):null,
    startTime:clockTime(row.start_at),endTime:clockTime(row.end_at),location:String(row.location),
    capacity:Number(row.capacity),state:row.state as AdminSession['state'],
    cancelUntil:new Date(millis(row.cancel_until)+8*3600000).toISOString().slice(0,16),
    bookingDeadline:new Date(millis(row.booking_deadline)+8*3600000).toISOString().slice(0,16),
    checkInDeadline:new Date(millis(row.end_at)+8*3600000).toISOString().slice(0,16),
    booked:Number(row.occupied_count),checkedIn:Number(row.checked_in_count),entered:0,completed:0}
}
export function slot(row: Row, now: number): TestSlot {
  const notOpen=!!row.booking_open_at&&now<millis(row.booking_open_at)
  const status = notOpen || row.state === 'closed' || now >= millis(row.booking_deadline) ? 'closed' :
    row.state === 'paused' ? 'paused' : Number(row.remaining)<=0 ? 'full' : 'open'
  return {id:String(row.id),roundId:String(row.round_id),date:dateKey(row.start_at),
    time:clockTime(row.start_at)+'—'+clockTime(row.end_at),location:String(row.location),
    startAt:new Date(millis(row.start_at)).toISOString(),endAt:new Date(millis(row.end_at)).toISOString(),
    cancelUntil:new Date(millis(row.cancel_until)).toISOString(),remaining:Number(row.remaining),
    capacity:Number(row.capacity),status,statusText:notOpen?'预约尚未开放':{closed:'预约已截止',paused:'暂停预约',full:'已约满',open:'可预约'}[status],
    bookingDeadline:new Date(millis(row.booking_deadline)).toISOString(),checkInDeadline:new Date(millis(row.end_at)).toISOString()}
}
export const bookingSelect = 'SELECT b.*,s.start_at,s.end_at,s.cancel_until,s.location,r.name AS round_name FROM fitness.bookings b JOIN fitness.sessions s ON s.id=b.session_id JOIN fitness.test_rounds r ON r.id=b.round_id'
export function booking(row: Row, now: number, decrypt: (value:string)=>string): Booking {
  const reserved = row.status==='reserved', before=now<millis(row.cancel_until)
  return {id:String(row.id),slotId:String(row.session_id),roundName:String(row.round_name),
    date:dateKey(row.start_at),time:clockTime(row.start_at)+'—'+clockTime(row.end_at),location:String(row.location),
    status:row.status as Booking['status'],statusText:states[String(row.status)] || '状态异常',
    credential:reserved && row.credential_ciphertext ? decrypt(String(row.credential_ciphertext)) : '',
    notice:reserved?'请携带学生证，按预约时间到场签到':'请以当前预约状态为准',
    actions:{cancel:reserved&&before,reschedule:reserved&&before,abandon:reserved&&now>=millis(row.start_at)}}
}
export async function adminBooking(client: SqlClient, row: Row, decrypt?: (value: string) => string, personRow?: Row): Promise<AdminBooking> {
  const person=personRow||(await client.query('SELECT * FROM fitness.students WHERE id=$1',[row.student_id])).rows[0]
  return {id:String(row.id),sessionId:String(row.session_id),student:student(person),
    credential:decrypt && row.credential_ciphertext ? decrypt(String(row.credential_ciphertext)) : '',
    status:row.status as AdminBooking['status'],version:Number(row.version),
    ...(row.checked_in_at?{checkedInAt:new Date(millis(row.checked_in_at)).toISOString()}: {})}
}
const names:Record<string,string>={height:'身高',weight:'体重',vital:'肺活量',sprint:'50 米跑',reach:'坐位体前屈',jump:'立定跳远',pullup:'引体向上',situp:'1 分钟仰卧起坐',run800:'800 米跑',run1000:'1000 米跑'}
export async function report(client:SqlClient,row:Row,preloadedItems?:Row[]):Promise<FitnessReport>{
  const raw=preloadedItems||(await client.query('SELECT * FROM fitness.report_items WHERE report_id=$1 ORDER BY item_code',[row.id])).rows
  const items:TestItem[]=raw.map(x=>({id:String(x.item_code),name:names[String(x.item_code)]||String(x.item_code),
    value:x.measured_value===null?null:Number(x.measured_value),unit:x.unit==='s'?'秒':x.unit==='count'?'次':String(x.unit),
    ...(x.review_score!==null&&x.review_score!==undefined?{scoreSource:'school_review' as const,reviewReason:String(x.review_reason),reviewBonus:Number(x.review_bonus)}:{}),
    score:x.review_score!=null?Number(x.review_score):x.score===null?null:Number(x.score),status:x.status as TestItem['status'],
    statusText:({measured:'已测量',missing:'缺测',exempt:'免测',pending:'待核分'} as Record<string,string>)[String(x.status)]}))
  const start=Number(row.academic_year_start)
  return {id:String(row.id),academicYear:start+'—'+(start+1),batch:String(row.batch_name),date:String(row.test_date).slice(0,10),
    totalScore:row.total_score===null?null:Number(row.total_score),grade:row.grade?String(row.grade):'待评定',
    source:row.source === 'exempt' ? 'exempt' : 'import',scoringVersion:String(row.scoring_version),
    updatedAt:new Date(millis(row.updated_at)).toISOString(),sex:row.sex_snapshot as FitnessReport['sex'],
    collegeYear:Number(row.college_year_snapshot) as FitnessReport['collegeYear'],items}
}
export const reportSelect="SELECT f.*,b.name AS batch_name,b.academic_year_start,b.test_date::text AS test_date FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id"
