const assert=require('node:assert/strict')
const {test}=require('node:test')
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto')
const ts=require('../cloudfunctions/node_modules/typescript')
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},fileName:f}).outputText,f)
const {getPeerComparison}=require('../cloudfunctions/backend/peer-comparison.ts')
const {comparisonOptions,distributionOptions,comparisonDimensions}=require('../miniprogram/analysis/pages/analysis/chart-options.ts')

test('SQL cohort isolation, redaction, valid zero, missing items and 20-record history pages',async t=>{
 const {PGlite}=require('../cloudfunctions/node_modules/@electric-sql/pglite')
 const db=new PGlite();t.after(()=>db.close())
 await db.exec(`CREATE SCHEMA fitness;
 CREATE TABLE fitness.schema_migrations(version text PRIMARY KEY);
 CREATE TABLE fitness.students(id uuid PRIMARY KEY,college text,class_name text,student_no text);
 CREATE TABLE fitness.result_batches(id uuid PRIMARY KEY,test_date date,published boolean);
 CREATE TABLE fitness.fitness_reports(id uuid PRIMARY KEY,batch_id uuid,student_id uuid,sex_snapshot text,college_year_snapshot int,total_score numeric,grade text,source text);
 CREATE TABLE fitness.report_items(report_id uuid,item_code text,score numeric,status text);`)
 await db.exec(fs.readFileSync(path.resolve(__dirname,'../database/migrations/0013_class_comparison.sql'),'utf8'))
 const batch=randomUUID(),student=randomUUID(),report=randomUUID()
 await db.query('INSERT INTO fitness.result_batches VALUES($1,$2,true)',[batch,'2026-11-30'])
 async function add(id,rid,{college='甲学院',cls='一班',sex='male',year=1,source='import',score=80,sprint=80,status='measured'}={}){
  await db.query('INSERT INTO fitness.students VALUES($1,$2,$3,$4)',[id,college,cls,id])
  await db.query('INSERT INTO fitness.fitness_reports VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[rid,batch,id,sex,year,score,score>=90?'优秀':score>=80?'良好':score>=60?'及格':'不及格',source])
  await db.query("INSERT INTO fitness.report_items VALUES($1,'sprint',$2,$3),($1,'reach',NULL,'missing')",[rid,sprint,status])
 }
 await add(student,report,{score:75,sprint:0})
 await db.query("INSERT INTO fitness.report_items VALUES($1,'situp',90,'measured')",[report])
 const peers=[]
 for(let i=0;i<5;i++){const id=randomUUID();peers.push(id);await add(id,randomUUID(),{score:80,sprint:i===0?0:100})}
 await add(randomUUID(),randomUUID(),{cls:'二班',score:100})
 await add(randomUUID(),randomUUID(),{college:'乙学院',score:90})
 await add(randomUUID(),randomUUID(),{sex:'female',score:20})
 await add(randomUUID(),randomUUID(),{year:2,score:30})
 await add(randomUUID(),randomUUID(),{source:'exempt',score:60})
 const pool={connect:async()=>({query:(s,p)=>db.query(s,p),release(){}})}
 const cls=await getPeerComparison(pool,student,report,'class')
 assert.equal(cls.sampleSize,5);assert.equal(cls.average,80)
 assert(!cls.items.some(i=>i.code==='situp'),'exclude female-only project for male report')
 assert.equal(cls.items.find(i=>i.code==='sprint').mine,0)
 assert.equal(cls.items.find(i=>i.code==='sprint').average,80)
 assert.equal(cls.items.find(i=>i.code==='reach').mine,null)
 assert.equal(cls.items.find(i=>i.code==='reach').average,null)
 assert.equal(cls.grades.reduce((n,g)=>n+g.count,0),5)
 const grade=await getPeerComparison(pool,student,report,'grade')
 assert.equal(grade.sampleSize,7);assert.equal(grade.average,84.3)
 assert(!JSON.stringify(grade).includes(peers[0]),'no peer identities')
 await db.query("UPDATE fitness.report_items SET status='missing' WHERE report_id IN (SELECT id FROM fitness.fitness_reports WHERE student_id=$1)",[peers[0]])
 assert.equal((await getPeerComparison(pool,student,report,'class')).items.find(i=>i.code==='sprint').average,null,'per-item threshold')
 await db.query("UPDATE fitness.students SET class_name='小班' WHERE id=$1",[student])
 const small=await getPeerComparison(pool,student,report,'class')
 assert.equal(small.average,null);assert.deepEqual(small.grades,[])
 await assert.rejects(getPeerComparison(pool,peers[0],report,'class'),e=>e.code==='NOT_FOUND')
 await assert.rejects(getPeerComparison(pool,student,report,'school'),e=>e.code==='INVALID_ARGUMENT')
 await assert.rejects(getPeerComparison(pool,student,report,'grade',0),e=>e.code==='INVALID_ARGUMENT')
 for(let i=0;i<24;i++){
  const bid=randomUUID(),rid=randomUUID()
  await db.query('INSERT INTO fitness.result_batches VALUES($1,$2,true)',[bid,'2025-'+String(Math.floor(i/28)+1).padStart(2,'0')+'-'+String(i%28+1).padStart(2,'0')])
  await db.query("INSERT INTO fitness.fitness_reports VALUES($1,$2,$3,'male',1,70,'及格','import')",[rid,bid,student])
  await db.query("INSERT INTO fitness.report_items VALUES($1,'sprint',NULL,'missing')",[rid])
 }
 const first=await getPeerComparison(pool,student,report,'grade')
 const second=await getPeerComparison(pool,student,report,'grade',2)
 assert.equal(first.historyTotal,25);assert.equal(first.history.length,20);assert.equal(second.history.length,5)
 assert(first.history[0].date>second.history[4].date)
 assert.equal(first.itemTrends.find(i=>i.name==='50米跑').points.at(-1).score,0)
 assert.equal(first.itemTrends.find(i=>i.name==='50米跑').points[0].score,null)
 await db.query('UPDATE fitness.result_batches SET published=false WHERE id=$1',[batch])
 await assert.rejects(getPeerComparison(pool,student,report,'class'),e=>e.code==='NOT_FOUND')
})

test('ECharts options distinguish bars, pie and radar without converting null to zero',()=>{
 const value={label:'本班',items:[{code:'sprint',name:'50米跑',mine:0,average:null},{code:'vital',name:'肺活量',mine:80,average:70}],grades:[{name:'优秀',count:3}]}
 const bars=comparisonOptions(value)
 assert.equal(bars.series[0].type,'bar');assert.equal(bars.yAxis.type,'category')
 assert.deepEqual(bars.series[0].data,[0,80]);assert.deepEqual(bars.series[1].data,[null,70])
 assert.equal(distributionOptions(value).series[0].type,'pie')
 assert.equal(comparisonDimensions(value).find(d=>d.name==='速度').mine,0)
 // Test the option adapter only; Canvas runtime belongs to WeChat.
 const echartsPath=require.resolve('../miniprogram/analysis/components/ec-canvas/echarts.js')
 require.cache[echartsPath]={id:echartsPath,filename:echartsPath,loaded:true,exports:{}}
 let definition;global.Component=d=>definition=d
 require('../miniprogram/analysis/components/score-trend/score-trend.ts')
 const points=[{date:'2026-01-01',score:0},{date:'2026-02-01',score:null},{date:'2026-03-01',score:100}]
 const bar=definition.methods.option.call({properties:{variant:'bar',maximum:120}},points)
 assert.equal(bar.series[0].type,'bar');assert.equal(bar.yAxis.min,0);assert.equal(bar.yAxis.max,120)
 const line=definition.methods.option.call({properties:{variant:'line',maximum:100}},points)
 assert.equal(line.series[0].connectNulls,false);assert.equal(line.yAxis.max,100)
 require('../miniprogram/analysis/components/dimension-radar/dimension-radar.ts')
 const radar=definition.methods.option.call({properties:{peerLabel:'本班均分'}},[{name:'速度',mine:0,peer:null}])
 assert.equal(radar.series[0].data.length,1,'no fake peer zero radar')
})

test('analysis page uses live comparison, resets history on scope change, and handles errors',async()=>{
 let definition;global.Component=d=>definition=d
 require('../miniprogram/analysis/pages/analysis/analysis.ts')
 const {analysisService}=require('../miniprogram/services/analysis.service.ts')
 const p={data:structuredClone(definition.data),setData(v){Object.assign(this.data,v)},...definition.methods}
 const calls=[]
 analysisService.getMyComparison=async(id,scope,page)=>{calls.push([id,scope,page]);return {date:'2026-11-30',grade:'及格',mine:0,average:null,items:[],grades:[],history:[],historyTotal:25,historyPage:page,itemTrends:[],scope,label:'本班',sampleSize:0,note:'不足',minimumSample:5}}
 await p.refresh();assert.equal(p.data.view.totalScoreText,'0')
 p.nextHistory();await new Promise(r=>setImmediate(r));assert.equal(p.data.historyPage,2)
 p.switchScope({detail:{value:'class'}});await new Promise(r=>setImmediate(r))
 assert.deepEqual(calls.at(-1),['','class',1]);assert.equal(p.data.view.hasDistribution,false)
 analysisService.getMyComparison=async()=>{throw new Error('网络错误')}
 await p.refresh();assert(p.data.error)
})
