// 仅更新本次交付的14个非超管测试用户；不放宽正式业务口令校验。
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {protect,managementClient,call}=require('./business-admin.cjs')
const dir=path.resolve(__dirname,'../../.local-tools/account-reset-20261207'),file=path.join(dir,'state.protected.json'),mdFile=path.join(dir,'体育项目测试账号.md')
let phase='load'
async function main(){
 const state=JSON.parse(protect(JSON.parse(fs.readFileSync(file,'utf8')).protectedState,true));assert.equal(state.envId,'sports-project-dev-d0c0vbf2ec085')
 const users=state.accounts.filter(a=>a.role!=='super_administrator'),superUser=state.accounts.find(a=>a.role==='super_administrator');assert.equal(users.length,14);assert.equal(superUser.username,'lsnu_admin')
 const save=()=>{fs.writeFileSync(file,JSON.stringify({protectedState:protect(JSON.stringify(state))})+'\n');let md=fs.readFileSync(mdFile,'utf8');md=md.split('\n').map(line=>{if(!line.startsWith('|'))return line;const cells=line.split('|'),i=cells.findIndex(c=>users.some(a=>a.username===c.trim()));if(i>=0){const a=users.find(a=>a.username===cells[i].trim());cells[i+1]=' '+a.password+' ';return cells.join('|')}return line}).join('\n');if(!md.includes('小程序超管 / 开发者入口'))md+='\n## 小程序超管 / 开发者入口\n\n在身份选择页的“校园体测”标题上，1.5秒内连续点击三次，进入超管入口。使用Web表中的lsnu_admin和原密码；没有独立的developer角色。该账号原密码和旧微信关联均保留。\n';if(!md.includes('验收统一口令'))md+='\n## 验收统一口令\n\n本清单14个非超管测试账号密码统一为123456；账号名保留顺序编号。此设置仅针对本次测试用户，不改变正式业务预录/重置密码的复杂度校验。\n';fs.writeFileSync(mdFile,md,'utf8')}
 if(!process.argv.includes('--apply')){console.log(JSON.stringify({executed:false,testUsers:users.length,superUnchanged:true}));return}
 const client=managementClient()
 for(const a of users){phase=a.username;if(a.password!=='123456'){const r=await client.ModifyUser({EnvId:state.envId,Uid:a.uid,Password:'123456'});assert.equal(r.Data?.Success,true);a.password='123456';a.acceptancePasswordChanged=true;save()}
  const session=await call('auth','login',[a.username,a.password]);assert.equal(session.uid,a.uid);assert.deepEqual(session.roles,a.role==='student'?[]:[a.role]);a.session=session;a.acceptancePasswordVerified=true;save();console.log(JSON.stringify({passwordUpdated:true,loginVerified:true,username:a.username}))
 }
 state.passwordSimplification={completed:true,userCount:14,superUnchanged:true};save();console.log(JSON.stringify({completed:true,verifiedUsers:14,superUnchanged:true,documentUpdated:true}))
}
main().catch(e=>{console.error(JSON.stringify({success:false,phase,code:/^[A-Za-z0-9_.-]{1,100}$/.test(String(e.code||''))?e.code:'TEST_PASSWORD_UPDATE_FAILED'}));process.exitCode=1})
