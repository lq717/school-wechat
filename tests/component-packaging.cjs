const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
exports.run=async()=>{
 const root=path.resolve(__dirname,'..'),needed=new Set(),queue=[]
 function scan(dir){for(const file of fs.readdirSync(dir,{withFileTypes:true})){if(file.name==='miniprogram_npm')continue;const name=path.join(dir,file.name);if(file.isDirectory())scan(name);else if(name.endsWith('.json')){const json=JSON.parse(fs.readFileSync(name,'utf8'));for(const value of Object.values(json.usingComponents||{}))if(value.startsWith('tdesign-miniprogram/'))queue.push(value.split('/')[1])}}}
 scan(path.join(root,'miniprogram'))
 while(queue.length){const name=queue.pop();if(needed.has(name))continue;needed.add(name);const file=path.join(root,'node_modules/tdesign-miniprogram/miniprogram_dist',name,name+'.json');if(fs.existsSync(file))for(const value of Object.values(JSON.parse(fs.readFileSync(file,'utf8')).usingComponents||{}))if(value.startsWith('../'))queue.push(value.split('/')[1])}
 const ignored=JSON.parse(fs.readFileSync(path.join(root,'project.config.json'),'utf8')).packOptions.ignore
 for(const component of needed)assert(!ignored.some(r=>r.value==='miniprogram_npm/tdesign-miniprogram/'+component),'已引用组件被打包排除：'+component)
 console.log('PASS 已使用的TDesign组件及依赖均未被打包忽略')
}
