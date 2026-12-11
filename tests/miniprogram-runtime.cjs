const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm')
const ts=require('../cloudfunctions/node_modules/typescript')
const root=path.resolve(__dirname,'../miniprogram')
function loadPage(entry){
 const cache=new Map();let registered=false
 function load(file){
  if(!file.startsWith(root+path.sep))throw Error('Runtime module outside miniprogramRoot: '+path.relative(root,file))
  if(cache.has(file))return cache.get(file).exports
  const module={exports:{}};cache.set(file,module)
  const source=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
  const localRequire=name=>{if(!name.startsWith('.'))return require(name);const dest=path.resolve(path.dirname(file),name);return load(fs.existsSync(dest+'.ts')?dest+'.ts':dest+'.js')}
  vm.runInNewContext('(function(require,module,exports){'+source+'\n})',{Component(){registered=true},wx:{getStorageSync(){return ''}},console,setTimeout,clearTimeout,setInterval,clearInterval,WeakMap,WeakSet,Map,Set})(localRequire,module,module.exports)
  return module.exports
 }
 load(path.join(root,entry+'.ts'));assert(registered,'page must register after module evaluation')
}
const pages=['pages/index/index','pages/messages/messages','pages/archives/archives']
function boundaries(){
 function walk(directory){
  for(const item of fs.readdirSync(directory,{withFileTypes:true})){
   if(item.name==='miniprogram_npm')continue
   const file=path.join(directory,item.name)
   if(item.isDirectory()){walk(file);continue}
   if(!file.endsWith('.ts')||file.endsWith('.d.ts'))continue
   const js=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
   for(const match of js.matchAll(/require\(["']([^"']+)["']\)/g)){
    if(!match[1].startsWith('.'))continue
    const destination=path.resolve(path.dirname(file),match[1])
    assert(destination.startsWith(root+path.sep),path.relative(root,file)+' runtime dependency leaves packaged root: '+match[1])
   }
  }
 }
 walk(root)
}
exports.run=()=>{for(const page of pages)loadPage(page);boundaries();console.log('PASS 小程序运行时模块边界：首页、消息与成绩档案注册及源码引用不越过打包根目录')}
if(require.main===module){
 for(const page of pages)test(page+' loads all runtime dependencies within the packaged root',()=>loadPage(page))
 test('all emitted relative runtime imports stay within miniprogramRoot',boundaries)
}
