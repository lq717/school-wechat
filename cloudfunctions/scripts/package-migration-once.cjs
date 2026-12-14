// 本地构建固定迁移包，不执行网络请求；不包含凭据或业务函数。
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const root=path.resolve(__dirname,'..'),repo=path.resolve(root,'..'),out=path.join(root,'dist/sports-db-migrate-once')
function copy(source,dest){fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(source,dest)}
const manifest=JSON.parse(fs.readFileSync(path.join(repo,'database/operations/plan-b-migration-manifest.json'),'utf8'))
if(manifest.files.length!==5)throw new Error('Expected five reviewed migrations')
for(const file of manifest.files){
 if(!/^000[1-5]_[a-z_]+\.sql$/.test(file.name))throw new Error('Unexpected migration')
 const source=path.join(repo,'database/migrations',file.name),sql=fs.readFileSync(source,'utf8')
 if(crypto.createHash('sha256').update(sql.replace(/\r\n/g,'\n')).digest('hex')!==file.sha256)throw new Error('Reviewed migration checksum changed')
 copy(source,path.join(out,'migrations',file.name))
}
copy(path.join(repo,'database/operations/plan-b-migration-manifest.json'),path.join(out,'manifest.json'))
copy(path.join(root,'diagnostics/db-migrate-once/index.cjs'),path.join(out,'index.js'))
copy(path.join(root,'scripts/migration-runner.cjs'),path.join(out,'scripts/migration-runner.cjs'))
for(const file of ['backend/config.js','core/errors.js','core/diagnostics.js'])copy(path.join(root,'dist/.build/cloudfunctions',file),path.join(out,'dist/.build/cloudfunctions',file))
const ca=fs.readFileSync(path.join(repo,'Tencent-SSL/TencentDB-PG-SSL-CA/ca.pem'),'utf8')
if(/-----BEGIN (?:.* )?PRIVATE KEY-----/.test(ca))throw new Error('Private keys forbidden')
const blocks=ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)||[]
if(!blocks.length)throw new Error('CA missing')
for(const block of blocks){const cert=new crypto.X509Certificate(block);if(!cert.ca||Date.now()<Date.parse(cert.validFrom)||Date.now()>Date.parse(cert.validTo))throw new Error('CA invalid')}
fs.mkdirSync(path.join(out,'certs'),{recursive:true});fs.writeFileSync(path.join(out,'certs/ca.pem'),ca)
const lock=JSON.parse(fs.readFileSync(path.join(root,'package-lock.json'),'utf8')),pending=['pg'],seen=new Set()
const pkg={name:'sports-db-migrate-once',version:'0.0.1',private:true,type:'commonjs',dependencies:{pg:lock.packages['node_modules/pg'].version}},packages={'':pkg}
while(pending.length){
 const name=pending.pop();if(seen.has(name))continue;seen.add(name)
 const key='node_modules/'+name,entry=lock.packages[key];if(!entry)throw new Error('Dependency lock missing')
 packages[key]=entry;pending.push(...Object.keys(entry.dependencies||{}),...Object.keys(entry.optionalDependencies||{}))
 const installed=path.join(root,key)
 if(JSON.parse(fs.readFileSync(path.join(installed,'package.json'),'utf8')).version!==entry.version)throw new Error('Installed dependency differs from lock')
 fs.cpSync(installed,path.join(out,key),{recursive:true})
}
fs.writeFileSync(path.join(out,'package.json'),JSON.stringify(pkg,null,2)+'\n')
fs.writeFileSync(path.join(out,'package-lock.json'),JSON.stringify({name:pkg.name,version:pkg.version,lockfileVersion:3,requires:true,packages},null,2)+'\n')
console.log(JSON.stringify({packaged:true,migrations:5,dependencies:seen.size,secretsIncluded:false}))
