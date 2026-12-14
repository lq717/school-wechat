// 只生成本地诊断包，不执行安装、网络请求或部署。不复制业务入口/环境文件。
const fs=require('node:fs'),path=require('node:path')
const root=path.resolve(__dirname,'..'),out=path.join(root,'dist','sports-private-net-probe')
function copy(source,dest){
  const target=path.join(out,dest);fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.copyFileSync(path.join(root,source),target)
}
copy('diagnostics/private-net-probe/index.cjs','index.js')
copy('scripts/verify-private-pg.cjs','scripts/verify-private-pg.cjs')
const caFlag=process.argv.indexOf('--ca-file')
if(caFlag>=0){
  const caPath=process.argv[caFlag+1]
  if(!caPath)throw new Error('缺少CA文件路径')
  const ca=fs.readFileSync(path.resolve(caPath),'utf8')
  if(/-----BEGIN (?:.* )?PRIVATE KEY-----/.test(ca))throw new Error('拒绝将私钥打包')
  const blocks=ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)||[]
  if(!blocks.length)throw new Error('CA文件不含证书')
  const {X509Certificate}=require('node:crypto')
  for(const block of blocks){
    const cert=new X509Certificate(block)
    if(!cert.ca||Date.now()<Date.parse(cert.validFrom)||Date.now()>Date.parse(cert.validTo))throw new Error('CA证书类型或有效期不符合要求')
  }
  fs.mkdirSync(path.join(out,'certs'),{recursive:true})
  fs.writeFileSync(path.join(out,'certs/ca.pem'),ca)
}
for(const file of ['backend/config.js','core/errors.js','core/diagnostics.js']){
  copy('dist/.build/cloudfunctions/'+file,'dist/.build/cloudfunctions/'+file)
}
const original=JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8'))
const pgVersion=original.packages['node_modules/pg'].version
const manifest={name:'sports-private-net-probe',version:'0.0.1',private:true,type:'commonjs',dependencies:{pg:pgVersion}}
// 沿锁文件依赖闭包保留pg及依赖，避免引入平台SDK或浮动版本。当前仓库这些依赖为扁平安装。
const packages={'':manifest},pending=['pg'],seen=new Set()
while(pending.length){
  const name=pending.pop();if(seen.has(name))continue;seen.add(name)
  const key='node_modules/'+name,entry=original.packages[key]
  if(!entry)throw new Error('诊断依赖锁缺项：'+name)
  packages[key]=entry
  pending.push(...Object.keys(entry.dependencies||{}),...Object.keys(entry.optionalDependencies||{}))
}
fs.writeFileSync(path.join(out,'package.json'),JSON.stringify(manifest,null,2)+'\n')
fs.writeFileSync(path.join(out,'package-lock.json'),JSON.stringify({name:manifest.name,version:manifest.version,
 lockfileVersion:3,requires:true,packages},null,2)+'\n')
console.log('已生成本地诊断包；未安装依赖、未连接或部署：'+out)
