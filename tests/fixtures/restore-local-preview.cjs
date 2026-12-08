// Explicit one-time local preview restore. Never packaged or used by production.
const fs=require('node:fs'),path=require('node:path')
exports.restore=async(db,provider)=>{
 const file=path.resolve(__dirname,'../../.local-tools/feedback-preview-backup.json')
 const backup=JSON.parse(fs.readFileSync(file,'utf8'))
 const accounts=new Map((await db.query('SELECT id,subject FROM fitness.accounts')).rows.map(a=>[a.subject,a.id]))
 for(const account of backup.accounts){
  if(accounts.has(account.username))continue
  if(!['college-test','college-other'].includes(account.username))throw Error('Unknown local account; preserve its credentials before restore')
  await provider.ensureUser({uid:account.uid,username:account.username,password:'College-test-123!'})
  await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid,disabled) VALUES($1,'cloudbase','browser-test',$2,$3,$4)",[account.id,account.username,account.uid,account.disabled])
  for(const role of account.roles)await db.query('INSERT INTO fitness.admin_roles(account_id,role) VALUES($1,$2)',[account.id,role])
  if(account.access?.level==='college')await db.query('INSERT INTO fitness.college_access(account_id,college,permissions) VALUES($1,$2,$3)',[account.id,account.access.college,account.access.permissions])
  accounts.set(account.username,account.id)
 }
 const colleges=new Map((await db.query('SELECT id,name FROM fitness.colleges')).rows.map(c=>[c.name,c.id]))
 await db.exec('BEGIN')
 try{
  if(backup.aiSettings){
   const a=backup.aiSettings
   await db.query('UPDATE fitness.ai_settings SET version=$1,enabled=$2,provider=$3,endpoint=$4,model=$5,secret_ref=$6,delay_hours=$7,timeout_seconds=$8,max_retries=$9,template=$10 WHERE id=true',[a.version,a.enabled,a.provider,a.endpoint,a.model,a.secretRef,a.delayHours,a.timeoutSeconds,a.maxRetries,a.template])
  }
  for(const student of backup.students||[])await db.query('UPDATE fitness.students SET major=$2 WHERE student_no=$1',[student.studentNo,student.major||''])
  for(const n of backup.notices){
   const collegeIds=n.collegeIds.map(id=>{const old=backup.colleges.find(c=>c.id===id);const current=old&&colleges.get(old.name);if(!current)throw Error('Missing college in restore');return current})
   const creator=n.originCollege?backup.accounts.find(a=>a.access?.level==='college'&&a.access.college===n.originCollege)?.username:'admin-test'
   if(!creator)throw Error('Missing college sender during restore')
   await db.query('INSERT INTO fitness.notifications(id,title,body,category,audience,college_ids,status,version,published_at,created_by,origin_college,target_filter) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[n.id,n.title,n.body,n.category,n.audience,collegeIds,n.status,n.version,n.publishedAt,accounts.get(creator),n.originCollege||null,JSON.stringify(n.target||{mode:'all'})])
   for(const r of n.receiptRows)await db.query('INSERT INTO fitness.notification_receipts(notice_id,account_id,delivered_at,read_at) VALUES($1,$2,$3,$4)',[n.id,accounts.get(r.username),r.delivered_at,r.read_at])
  }
  for(const f of backup.feedback||[]){
   const student=(await db.query('SELECT id FROM fitness.students WHERE student_no=$1',[f.studentNo])).rows[0]
   const account=backup.accounts.find(a=>a.studentNo===f.studentNo&&!a.roles.length)
   if(!student||!account)throw Error('Missing feedback identity')
   await db.query(`INSERT INTO fitness.feedback(id,account_id,student_id,request_id,category,description,context,student_name,student_no,college,class_name,status,created_at,created_day,reply,replied_at,version,read_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,($13::timestamptz AT TIME ZONE 'Asia/Shanghai')::date,$14,$15,$16,$17)`,[f.id,accounts.get(account.username),student.id,'restored-'+f.id,f.category,f.description,f.context,f.studentName,f.studentNo,f.college,f.className,f.status,f.createdAt,f.reply,f.repliedAt,f.version,f.isRead?[accounts.get('admin-test')]:[]])
  }
  await db.exec('COMMIT')
 }catch(error){await db.exec('ROLLBACK');throw error}
 console.log('Restored local notifications and read receipts')
}
