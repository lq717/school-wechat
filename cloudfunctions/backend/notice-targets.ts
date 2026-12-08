import {object,text,bad,academicYear} from './validation'
import type {NoticeTarget} from '../../shared/notifications'
import type {Row} from './sql'
export function noticeTarget(value:unknown):NoticeTarget{
 if(value===undefined)return {mode:'all'}
 const q=object(value),mode=q.mode===undefined?'all':text(q.mode)
 if(!['all','failed'].includes(mode))bad('通知对象无效')
 return {mode:mode as NoticeTarget['mode'],...(q.academicYear?{academicYear:String(q.academicYear)}:{}),...(q.className?{className:text(q.className,100)}:{}),...(q.major?{major:text(q.major,100)}:{})}
}
export function recipientQuery(notice:Row,actorId:string){
 const target=noticeTarget(notice.target_filter),values:unknown[]=[actorId,notice.college_ids,notice.origin_college||null,target.className||'',target.major||'',target.academicYear?academicYear(target.academicYear):null]
 const audience=notice.audience==='college_admin'
 const joins=audience?"JOIN fitness.admin_roles ar ON ar.account_id=a.id AND ar.role='college_administrator' JOIN fitness.college_access s ON s.account_id=a.id":"JOIN fitness.student_bindings binding ON binding.account_id=a.id AND binding.revoked_at IS NULL JOIN fitness.students s ON s.id=binding.student_id"
 const filter=" FROM fitness.accounts a "+joins+" WHERE NOT a.disabled AND a.provider_scope=(SELECT provider_scope FROM fitness.accounts WHERE id=$1) AND (cardinality($2::uuid[])=0 OR s.college IN (SELECT name FROM fitness.colleges WHERE id=ANY($2::uuid[]))) AND ($3::text IS NULL OR s.college=$3)"
 const personal=audience?'':" AND NOT EXISTS(SELECT 1 FROM fitness.admin_roles roles WHERE roles.account_id=a.id) AND ($4='' OR s.class_name=$4) AND ($5='' OR s.major=$5)"
 // Most recent published report within the chosen year; no earlier failing score if later passed.
 const failure=audience||target.mode!=='failed'?'':" AND (SELECT f.total_score FROM fitness.fitness_reports f JOIN fitness.result_batches b ON b.id=f.batch_id WHERE f.student_id=s.id AND b.published AND ($6::int IS NULL OR b.academic_year_start=$6) ORDER BY b.test_date DESC,f.updated_at DESC,f.id DESC LIMIT 1)<60"
 // Reference all parameters even when they are unused by this audience/mode.
 return {values,sql:"SELECT DISTINCT a.id,a.subject AS username"+filter+personal+failure+" AND ($4::text IS NOT NULL AND $5::text IS NOT NULL AND ($6::int IS NULL OR $6::int IS NOT NULL))"}
}
