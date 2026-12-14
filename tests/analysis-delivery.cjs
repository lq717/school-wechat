const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const ts = require(process.env.TYPESCRIPT_PATH || 'typescript')
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020}, fileName: file,
}).outputText, file)
const { getPersonalAnalysis } = require('../cloudfunctions/backend/analysis.ts')
function pool(row) {
  let count = 0
  return { connect: async () => ({release() {}, async query(sql, args) {
    if (!count++) {
      assert.match(sql, /f.student_id=\$2 AND b.published/)
      assert.deepEqual(args, ['report1', 'student1'])
      return {rows: row ? [row] : []}
    }
    assert.deepEqual(args, ['student1'])
    assert.match(sql, /b.published/)
    return {rows: [{id: 'report1', date:'2026-05-30', total_score:'85', grade:'良好'}]}
  }}) }
}
const payload = {sourceVersion:2, 分析:{totalScore:50, grade:'不及格', itemTrends:[{name:'50米跑',points:[{reportId:'report1',date:'2026-05-30',score:80},{reportId:'unpublished',date:'2026-05-31',score:90}]}]}, 建议:{status:'ready',shorts:[],weaks:[]}}
test('unowned/unpublished report is rejected', async () => {
  await assert.rejects(getPersonalAnalysis(pool(null),'student1','report1','getMyAnalysis'), e=>e.code==='NOT_FOUND')
})
test('missing and obsolete exports return no data', async () => {
  assert.equal(await getPersonalAnalysis(pool({version:2,payload:null}),'student1','report1','getMyAnalysis'),null)
  assert.equal(await getPersonalAnalysis(pool({version:3,payload}),'student1','report1','getMyAdvice'),null)
})
test('current grade overrides offline grade and unpublished history is removed', async () => {
  const r=await getPersonalAnalysis(pool({version:2,total_score:'85',grade:'良好',payload}),'student1','report1','getMyAnalysis')
  assert.equal(r.totalScore,85)
  assert.equal(r.grade,'良好')
  assert.equal(r.history.length,1)
  assert.equal(r.itemTrends[0].points.length,1)
})
function page(name) {
  let definition
  global.Component = d => {definition=d}
  require('../miniprogram/analysis/pages/'+name+'/'+name+'.ts')
  const self={data:JSON.parse(JSON.stringify(definition.data)),setData(v){Object.assign(this.data,v)}}
  Object.assign(self,definition.methods)
  return self
}
const { analysisService }=require('../miniprogram/services/analysis.service.ts')
test('waiting, incomplete, ready, retry and TDesign tab events',async()=>{
 const p=page('advice')
 const envelope=(status,advice=null)=>({status,advice,reportDate:'2026-11-30',academicYear:'2026—2027',expectedAt:'2026-12-02T00:00:00Z',generatedAt:null})
 analysisService.getAdviceStatus=async()=>envelope('waiting')
 await p.refresh()
 assert.equal(p.data.noData,false);assert.equal(p.data.view,null);assert.equal(p.data.statusTitle,'建议待生成')
 analysisService.getAdviceStatus=async()=>envelope('incomplete')
 await p.refresh()
 assert.equal(p.data.view,null);assert.equal(p.data.statusTitle,'请先补齐成绩')
 assert.equal(p.data.empty,false)
 analysisService.getAdviceStatus=async()=>{throw new Error('网络异常')}
 await p.refresh();assert.ok(p.data.error)
 analysisService.getAdviceStatus=async()=>envelope('ready',{status:'ready',shorts:[],weaks:[],weeks:[{week:1,days:[]},{week:2,days:[]}]})
 await p.refresh()
 assert.equal(p.data.error,'');assert.equal(p.data.view.allGood,true)
 p.switchWeek({detail:{value:1}})
 assert.equal(p.data.view.activeWeek,1);assert.deepEqual(p.data.expanded,[0])
 p.changeExpanded({detail:{value:[]}});assert.deepEqual(p.data.expanded,[])
 analysisService.getAdviceStatus=async()=>envelope('stale')
 await p.refresh();assert.equal(p.data.view,null);assert.equal(p.data.statusTitle,'建议待更新')
})
test('TDesign registrations and pack exclusions preserve required components',()=>{
  const root=path.resolve(__dirname,'..')
  const config=JSON.parse(fs.readFileSync(path.join(root,'project.config.json')))
  const excluded=config.packOptions.ignore.map(x=>x.value)
  const checked=new Set()
  function check(p){
    if(checked.has(p))return
    checked.add(p)
    const relative=p.includes('miniprogram_dist') ? 'miniprogram_npm/tdesign-miniprogram/'+path.relative(path.join(root,'node_modules/tdesign-miniprogram/miniprogram_dist'),p).replaceAll('\\','/') : path.relative(path.join(root,'miniprogram'),p).replaceAll('\\','/')
    assert.ok(!excluded.some(v=>relative===v||relative.startsWith(v+'/')),relative+' is excluded')
    const j=JSON.parse(fs.readFileSync(p+'.json'))
    for(const child of Object.values(j.usingComponents||{})){
      const dest=child.startsWith('/')?path.join(root,'miniprogram',child):child.startsWith('tdesign-miniprogram/')?path.join(root,'node_modules/tdesign-miniprogram/miniprogram_dist',child.slice(20)):path.resolve(path.dirname(p),child)
      if(!child.startsWith('tdesign-miniprogram/') && !child.startsWith('.') && !child.startsWith('/'))continue
      check(dest)
    }
  }
  for(const n of ['analysis','advice'])check(path.join(root,'miniprogram/analysis/pages',n,n))
})

test('SQL migration and real query run against PostgreSQL engine',async()=>{
  const {PGlite}=require('../cloudfunctions/node_modules/@electric-sql/pglite')
  const db=new PGlite()
  try {
    await db.exec(`CREATE SCHEMA fitness;
      CREATE TABLE fitness.schema_migrations(version text PRIMARY KEY);
      CREATE TABLE fitness.result_batches(id uuid PRIMARY KEY,test_date date,published boolean);
      CREATE TABLE fitness.fitness_reports(id uuid PRIMARY KEY,student_id uuid,batch_id uuid,version integer,total_score numeric,grade text);`)
    await db.exec(fs.readFileSync(path.join(__dirname,'../database/migrations/0009_analysis_personal.sql'),'utf8'))
    const rid='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',bid='33333333-3333-4333-8333-333333333333'
    await db.query('INSERT INTO fitness.result_batches VALUES($1,$2,true)',[bid,'2026-05-30'])
    await db.query('INSERT INTO fitness.fitness_reports VALUES($1,$2,$3,2,85,$4)',[rid,sid,bid,'良好'])
    await db.query('INSERT INTO fitness.analysis_personal VALUES($1,$2,now())',[rid,JSON.stringify(payload)])
    const realPool={connect:async()=>({query:(sql,args)=>db.query(sql,args),release(){}})}
    const result=await getPersonalAnalysis(realPool,sid,rid,'getMyAnalysis')
    assert.equal(result.totalScore,85)
    assert.equal(result.history[0].date,'2026-05-30')
    await assert.rejects(getPersonalAnalysis(realPool,bid,rid,'getMyAnalysis'),e=>e.code==='NOT_FOUND')
    await db.query('UPDATE fitness.result_batches SET published=false')
    await assert.rejects(getPersonalAnalysis(realPool,sid,rid,'getMyAnalysis'),e=>e.code==='NOT_FOUND')
  } finally {await db.close()}
})

test('mini program TypeScript check',()=>{
  const root=path.resolve(__dirname,'..')
  const config=ts.readConfigFile(path.join(root,'tsconfig.json'),ts.sys.readFile)
  const parsed=ts.parseJsonConfigFileContent(config.config,ts.sys,root,{noEmit:true})
  const program=ts.createProgram(parsed.fileNames,parsed.options)
  const diagnostics=[...parsed.errors,...ts.getPreEmitDiagnostics(program)]
  assert.equal(diagnostics.length,0,ts.formatDiagnosticsWithColorAndContext(diagnostics,{getCurrentDirectory:()=>root,getNewLine:()=> '\n',getCanonicalFileName:f=>f}))
})

test('all migrations and importer queries match the actual schema',async()=>{
  const {PGlite}=require('../cloudfunctions/node_modules/@electric-sql/pglite')
  const db=new PGlite()
  try {
    const dir=path.join(__dirname,'../database/migrations')
    for(const file of fs.readdirSync(dir).filter(f=>/^\d+_.+\.sql$/.test(f)).sort())await db.exec(fs.readFileSync(path.join(dir,file),'utf8'))
    const importer=fs.readFileSync(path.join(__dirname,'../analysis/tools/import_school.py'),'utf8')
    const sql=importer.match(/SQL = """([\s\S]*?)"""/)[1].replaceAll('%(batch)s','$1')
    const items=importer.match(/SQL_ITEMS = """([\s\S]*?)"""/)[1].replaceAll('%(ids)s','$1')
    assert.equal((await db.query(sql,[null])).rows.length,0)
    assert.equal((await db.query(items,[[]])).rows.length,0)
  } finally {await db.close()}
})
