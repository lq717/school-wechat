import type {SqlClient} from './sql'
import {BusinessError} from '../core/errors'
export async function exemptWindow(c:SqlClient,id:string,review=false){
 const row=(await c.query(`SELECT clock_timestamp() AS now,
 coalesce(exempt_open_at,make_timestamptz(academic_year_start,9,1,0,0,0,'Asia/Shanghai')) AS opens,
 coalesce(exempt_close_at,make_timestamptz(academic_year_start+1,9,1,0,0,0,'Asia/Shanghai')) AS closes,
 coalesce(exempt_review_until,make_timestamptz(academic_year_start+1,9,1,0,0,0,'Asia/Shanghai')) AS review_until
 FROM fitness.test_rounds WHERE id=$1 FOR SHARE`,[id])).rows[0]
 if(!row)throw new BusinessError('NOT_FOUND','体测轮次不存在')
 const now=Date.parse(String(row.now)),opens=Date.parse(String(row.opens))
 const reviewAvailable=now>=opens&&now<Date.parse(String(row.review_until))
 return {opens:row.opens,closes:row.closes,reviewUntil:row.review_until,
   available:review?reviewAvailable:now>=opens&&now<Date.parse(String(row.closes)),reviewAvailable}
}
export async function assertExemptWindow(c:SqlClient,id:string,review=false){if(!(await exemptWindow(c,id,review)).available)throw new BusinessError('EXEMPT_ROUND_NOT_ALLOWED',review?'不在免测审核时限内，请联系学校管理员':'不在免测申请开放时间内')}
