const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
function component(file){let d;global.Component=v=>d=v;delete require.cache[require.resolve(file)];require(file);delete global.Component;const p={data:structuredClone(d.data),setData(v){Object.assign(this.data,v)}};for(const[k,v]of Object.entries(d.methods))p[k]=v.bind(p);return p}
exports.run=async()=>{
 const api=require('../miniprogram/services/cloud-client.ts'),keys=['getOwnerControlSession','getOwnerSession','getAccessToken','getImpersonation','clearImpersonation','callCloud'],before=Object.fromEntries(keys.map(k=>[k,api[k]])),wxBefore=global.wx,navigation=[];let roles=[],ended=0,cleared=0
 global.wx={reLaunch:v=>navigation.push(v.url),showToast(){}}
 api.getOwnerControlSession=()=>api.getOwnerSession();api.getOwnerSession=async()=>({roles});api.getAccessToken=()=> 'test-owner-session';api.getImpersonation=()=>({id:'test-view'});api.clearImpersonation=()=>cleared++;api.callCloud=async(_g,a)=>{if(a==='endImpersonation')ended++;else throw new Error('must not call')}
 try{
  const button=component('../miniprogram/components/impersonation-banner/impersonation-banner.ts');await button.checkOwner();assert.equal(button.data.visible,false);await button.exit();assert.equal(navigation.length,0);assert.equal(ended,0)
  const selector=component('../miniprogram/admin/pages/accounts/accounts.ts');await selector.onShow();assert.equal(selector.data.authorized,false);assert.equal(navigation.pop(),'/pages/login/login');await selector.teacher();assert.equal(navigation.length,0);await selector.student();assert.equal(navigation.length,0)
  roles=['administrator','super_administrator'];await selector.onShow();assert.equal(selector.data.authorized,true);await button.checkOwner();assert.equal(button.data.visible,true);await button.exit();assert.equal(ended,1);assert.equal(cleared,1);assert.equal(navigation.pop(),'/admin/pages/accounts/accounts')
  const old=api.getOwnerSession;let finish;api.getOwnerSession=()=>new Promise(r=>finish=r);const pending=button.checkOwner();api.getOwnerSession=async()=>({roles:[]});await button.checkOwner();finish({roles:['super_administrator']});await pending;assert.equal(button.data.visible,false);api.getOwnerSession=old
  assert.equal(JSON.parse(fs.readFileSync(path.join(__dirname,'../miniprogram/pages/account-login/account-login.json'),'utf8')).navigationBarTitleText,'账号登录')
  const template=fs.readFileSync(path.join(__dirname,'../miniprogram/components/impersonation-banner/impersonation-banner.wxml'),'utf8');assert(template.includes('返回视图选择'));assert(!template.includes('测试账号'));assert(!template.includes('学生视图'))
  console.log('PASS 两端超管返回、普通身份与直达选择页拒绝、陈旧权限结果隔离和中文标题')
 }finally{Object.assign(api,before);global.wx=wxBefore}
}
