const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
const {PGlite}=require('@electric-sql/pglite'),{statistics}=require('../dist/.build/cloudfunctions/backend/statistics')
async function fixture(t){
 const db=new PGlite();t.after(()=>db.close());const dir=path.resolve(__dirname,'../../database/migrations')
 for(const name of fs.readdirSync(dir).filter(x=>x.endsWith('.sql')).sort())await db.exec(fs.readFileSync(path.join(dir,name),'utf8'))
 const actor=randomUUID();await db.query("INSERT INTO fitness.accounts(id,provider,provider_scope,subject,cloudbase_uid) VALUES($1,'cloudbase','charts','chart-admin',$2)",[actor,actor])
 const queries=[],pool={async connect(){return{query:async(sql,args)=>{queries.push(sql);const r=await db.query(sql,args);return{rows:r.rows,rowCount:r.affectedRows??r.rows.length}},release(){}}}}
 async function batch({year=2026,date='2026-12-05',published=true}={}){const id=randomUUID();await db.query("INSERT INTO fitness.result_batches(id,name,academic_year_start,test_date,published,published_at,published_by,created_by) VALUES($1,'图表测试',$2,$3,$4,CASE WHEN $4 THEN now() ELSE NULL END,CASE WHEN $4 THEN $5::uuid ELSE NULL END,$5)",[id,year,date,published,actor]);return id}
 let n=0;async function person({college='甲学院',sex='male',grade=1}={}){const id=randomUUID();await db.query('INSERT INTO fitness.students(id,student_no,name,sex,college_year,college,class_name) VALUES($1,$2,$3,$4,$5,$6,\'一班\')',[id,'99991000'+(++n),'图表学生'+n,sex,grade,college]);return{id,sex,grade,college}}
 async function report(batchId,p,{value=3000,score=80,version='college-2014-v1',missing=false,source='import'}={}){const id=randomUUID();await db.query("INSERT INTO fitness.fitness_reports(id,batch_id,student_id,student_no_snapshot,name_snapshot,sex_snapshot,college_year_snapshot,total_score,standard_score,bonus_score,grade,scoring_version,source) VALUES($1,$2,$3,'测试学号','测试学生',$4,$5,80,80,0,'良好',$6,$7)",[id,batchId,p.id,p.sex,p.grade,version,source]);for(const code of ['vital','sprint','reach','jump',p.sex==='male'?'pullup':'situp',p.sex==='male'?'run1000':'run800'])await db.query('INSERT INTO fitness.report_items(report_id,item_code,unit,status,measured_value,score) VALUES($1,$2,$3,$4,$5,$6)',[id,code,code==='vital'?'mL':['reach','jump'].includes(code)?'cm':['pullup','situp'].includes(code)?'count':'s',missing&&code==='sprint'?'missing':'measured',missing&&code==='sprint'?null:code==='vital'?value:8,missing&&code==='sprint'?null:code==='vital'?score:80]);return id}
 return{db,pool,queries,batch,person,report}
}
test('真实统计图：同评分组聚合均分、失败率及真实四分位；不混入未发布/男女/年级/标准和免测',async t=>{
 const f=await fixture(t),b=await f.batch(),people=[]
 for(const [value,score]of [[1000,20],[2000,40],[3000,60],[4000,80]]){const p=await f.person();people.push(p);await f.report(b,p,{value,score})}
 await f.report(b,await f.person({sex:'female'}),{value:9900,score:100});await f.report(b,await f.person({grade:3}),{value:9800,score:100})
 await f.report(await f.batch({date:'2026-12-01'}),await f.person(),{value:9700,score:100,version:'old-standard'})
 await f.report(await f.batch({published:false}),await f.person(),{value:9600,score:100});await f.report(b,await f.person(),{value:9500,score:100,source:'exempt'})
 const r=await statistics(f.pool,{page:1,pageSize:20,itemCode:'vital'}),c=r.charts
 assert(c);assert.deepEqual(c.cohort,{year:2026,sex:'male',gradeGroup:'lower',scoringVersion:'college-2014-v1'});assert.equal(c.totalColleges,1)
 const vital=c.colleges[0].items.find(x=>x.code==='vital');assert.equal(vital.scored,4);assert.equal(vital.averageScore,50);assert.equal(vital.failed,2);assert.equal(vital.failureRate,50);assert.deepEqual(vital.box,[1000,1750,2500,3250,4000])
 assert.deepEqual(c.projects,['vital','sprint','reach','jump','pullup','run1000'])
 await f.report(await f.batch({date:'2026-12-06'}),people[0],{value:8000,score:100})
 const latest=(await statistics(f.pool,{itemCode:'vital'})).charts.colleges[0].items.find(x=>x.code==='vital');assert.equal(latest.scored,4);assert.deepEqual(latest.box,[2000,2750,3500,5000,8000])
 assert.equal((await statistics(f.pool,{includeCharts:false})).charts,undefined)
})
test('真实统计图：学院SQL分页、空页总数、外院拒绝和缺失值不补零',async t=>{
 const f=await fixture(t),b=await f.batch()
 for(let n=0;n<21;n++)await f.report(b,await f.person({college:'学院'+String(n).padStart(2,'0')}),{missing:n===0})
 f.queries.length=0;const first=(await statistics(f.pool,{chartPage:1})).charts;assert.equal(first.pageSize,20);assert.equal(first.totalColleges,21);assert.equal(first.colleges.length,20);assert(f.queries.length<=10)
 assert.equal(first.colleges[0].items.find(x=>x.code==='sprint').averageScore,null)
 const second=(await statistics(f.pool,{chartPage:2})).charts;assert.equal(second.colleges.length,1)
 const empty=(await statistics(f.pool,{chartPage:3})).charts;assert.equal(empty.totalColleges,21);assert.deepEqual(empty.colleges,[])
 const own=(await statistics(f.pool,{},'学院00')).charts;assert.equal(own.totalColleges,1);assert(own.colleges.every(x=>x.name==='学院00'))
 await assert.rejects(statistics(f.pool,{college:'学院01'},'学院00'),e=>e.code==='FORBIDDEN')
 const noData=(await statistics(f.pool,{sex:'female'})).charts;assert.equal(noData.cohort,null);assert.deepEqual(noData.colleges,[])
})
