const assert = require('node:assert/strict')
exports.run = async () => {
  let definition, choose, upload, mediaCalls=0, pdfCalls=0
  const oldWx=global.wx
  global.Component=value=>{definition=value}
  const file='../miniprogram/pages/exempt-application/exempt-application.ts'
  delete require.cache[require.resolve(file)];require(file);delete global.Component
  const page={data:JSON.parse(JSON.stringify(definition.data)),setData(value){Object.assign(this.data,value)}}
  for(const [key,method] of Object.entries(definition.methods))page[key]=method.bind(page)
  global.wx={getStorageSync:()=>null,getSystemInfoSync:()=>({platform:'ios'}),showToast(){},
    chooseMedia:options=>{mediaCalls++;choose=options},
    chooseMessageFile:options=>{pdfCalls++;choose=options},
    getImageInfo:options=>options.success({type:options.src.endsWith('.png')?'png':options.src.endsWith('.gif')?'gif':'jpeg'}),
    cloud:{uploadFile:options=>{upload=options}},
  }
  page.setData({student:{id:'student'}})
  try {
    const image=page.pickImage()
    assert.equal(page.data.uploadKind,'image');assert.equal(page.data.uploading,true)
    await page.pickPdf();assert.equal(pdfCalls,0,'上传中不能发起另一选择器')
    choose.success({tempFiles:[{tempFilePath:'/photo.jpg',size:100}]})
    await new Promise(resolve=>setImmediate(resolve));upload.success({fileID:'cloud://image'})
    await image
    assert.equal(page.data.uploadKind,'');assert.equal(page.data.uploading,false)
    assert.equal(page.data.uploadFiles.length,1);assert(page.data.uploadFiles[0].name.endsWith('.jpg'))
    assert.equal(page.data.uploadFiles[0].url,undefined,'不提供预览和缩略图地址')
    const png=page.pickImage();choose.success({tempFiles:[{tempFilePath:'/scan.png',size:120}]})
    await new Promise(resolve=>setImmediate(resolve));assert(upload.cloudPath.endsWith('.png'));upload.success({fileID:'cloud://png'});await png
    assert.equal(page.data.files[1].mime,'image/png');assert(page.data.files[1].fileName.endsWith('.png'))
    page.removeFile({detail:{index:1}})
    const previousUpload=upload,gif=page.pickImage();choose.success({tempFiles:[{tempFilePath:'/animated.gif',size:100}]});await gif
    assert.equal(upload,previousUpload,'不支持的图片不能伪装JPEG上传');assert.equal(page.data.files.length,1)
    const pdf=page.pickPdf();assert.equal(page.data.uploadKind,'pdf')
    choose.success({tempFiles:[{path:'/proof.pdf',name:'诊断证明.pdf',size:200}]})
    await new Promise(resolve=>setImmediate(resolve));upload.success({fileID:'cloud://pdf'});await pdf
    assert.equal(page.data.uploadFiles[1].name,'诊断证明.pdf')
    page.removeFile({detail:{index:0}});assert.equal(page.data.files.length,1);assert.equal(page.data.uploadFiles.length,1)
    const failing=page.pickPdf();choose.success({tempFiles:[{path:'/failed.pdf',name:'失败.pdf',size:200}]})
    await new Promise(resolve=>setImmediate(resolve));upload.fail(new Error('网络错误'));await failing
    assert.equal(page.data.uploading,false);assert.equal(page.data.uploadKind,'');assert.equal(page.data.files.length,1)
    const partial=page.pickPdf();choose.success({tempFiles:[{path:'/first.pdf',name:'第一份.pdf',size:200},{path:'/second.pdf',name:'第二份.pdf',size:200}]})
    await new Promise(resolve=>setImmediate(resolve));upload.success({fileID:'cloud://first'})
    await new Promise(resolve=>setImmediate(resolve));upload.fail(new Error('网络错误'));await partial
    assert.equal(page.data.files.length,2,'后续文件失败时保留已上传成功的文件，避免重复上传')
    assert.equal(page.data.files[1].fileName,'第一份.pdf')
    page.setData({files:Array(5).fill(page.data.files[0])});const before=mediaCalls;await page.pickImage();assert.equal(mediaCalls,before)
    page.setData({files:[]});const oversized=page.pickImage();choose.success({tempFiles:[{tempFilePath:'/large.jpg',size:11*1024*1024}]});await oversized;assert.equal(page.data.files.length,0)
    console.log('PASS 免测附件：独立上传状态、互斥、文件名列表、删除、失败恢复、数量和大小限制')
  } finally {global.wx=oldWx}
}
