// Desktop development only. Does not load .env, CloudBase credentials or DATABASE_URL.
const fs=require('node:fs'),path=require('node:path'),{spawnSync,spawn}=require('node:child_process')
const root=path.resolve(__dirname,'..')
process.chdir(root)
async function main(){
  let analysisHealth
  try{analysisHealth=await(await fetch('http://127.0.0.1:5210/',{signal:AbortSignal.timeout(1000)})).json()}catch{}
  if(!analysisHealth){const preview=spawn(process.execPath,['tests/fixtures/analysis-preview-server.cjs'],{cwd:root,stdio:'ignore',windowsHide:true});preview.unref()}
  else if(!analysisHealth.analysisPreview)throw Object.assign(new Error(),{code:'PORT_IN_USE'})
  const privatePath=path.join(root,'project.private.config.json')
  const config=fs.existsSync(privatePath)?JSON.parse(fs.readFileSync(privatePath,'utf8')):{}
  config.setting={...config.setting,urlCheck:false}
  fs.writeFileSync(privatePath,JSON.stringify(config,null,2)+'\n')
  let existing
  try{existing=await fetch('http://127.0.0.1:5200/',{signal:AbortSignal.timeout(1500)})}catch{}
  if(existing){
    const health=await existing.json().catch(()=>({}))
    if(health.localDevelopment){console.log('本地服务已经运行：http://127.0.0.1:5200');return}
    throw Object.assign(new Error(),{code:'PORT_IN_USE'})
  }
  const compiled=spawnSync(process.execPath,['cloudfunctions/scripts/compile.cjs'],{cwd:root,stdio:'inherit',windowsHide:true})
  if(compiled.status!==0)throw Object.assign(new Error(),{code:'COMPILE_FAILED'})
  const child=spawn(process.execPath,['cloudfunctions/tests/support/web-server.cjs'],{
    cwd:root,env:{...process.env,SPORTS_LOCAL_DEV:'1',TEST_SQL_PORT:'5200'},stdio:'inherit',windowsHide:true,
  })
  child.on('exit',code=>{process.exitCode=code||0})
  child.on('error',()=>{console.error('本地服务启动失败');process.exitCode=1})
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill())
}
main().catch(error=>{console.error(error.code==='PORT_IN_USE'?'5200 端口已被其他服务占用，请先停止该服务。':'本地服务启动失败，请检查 cloudfunctions 依赖及编译输出。');process.exitCode=1})
