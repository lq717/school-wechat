// 回滚云函数到之前下载的备份
//
// 用法：node tools/tcb-rollback.mjs fitness
// 备份来源：E:\C++\.tmp\cloud-fn\<name>.zip（部署前用 tcb-download-fn.mjs 下的）

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'
const BACKUP_DIR = 'E:\\C++\\.tmp\\cloud-fn'

function loadCred() {
  const j = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'))
  return { secretId: j.secretId || j.SecretId, secretKey: j.secretKey || j.SecretKey }
}

const tcb = new tencentcloud.tcb.v20180608.Client({
  credential: loadCred(),
  region: REGION,
  profile: { httpProfile: { endpoint: 'tcb.tencentcloudapi.com', reqTimeout: 180 } },
})

async function main() {
  const name = process.argv[2]
  if (!name) {
    console.log('用法: node tools/tcb-rollback.mjs <functionName>')
    process.exitCode = 2
    return
  }
  const zip = path.join(BACKUP_DIR, name + '.zip')
  if (!fs.existsSync(zip)) {
    console.log('  × 找不到备份: ' + zip)
    process.exitCode = 2
    return
  }
  const size = fs.statSync(zip).size
  const b64 = fs.readFileSync(zip).toString('base64')

  console.log('')
  console.log('════ 回滚云函数 ════')
  console.log('  函数: ' + name)
  console.log('  备份: ' + (size / 1024 / 1024).toFixed(1) + ' MB')
  console.log('  base64: ' + (b64.length / 1024 / 1024).toFixed(1) + ' MB')
  console.log('')

  const t0 = Date.now()
  try {
    const r = await tcb.UpdateFunctionCode({
      EnvId: ENV_ID,
      FunctionName: name,
      Code: { ZipFile: b64 },
      InstallDependency: 'FALSE',   // 备份里已经带了 node_modules
      Publish: 'TRUE',
    })
    const ms = Date.now() - t0
    if (r.SCFErrorCode && r.SCFErrorCode !== '0') {
      console.log('  × SCF 报错: ' + r.SCFErrorCode + ' ' + (r.SCFErrorMsg || ''))
      process.exitCode = 1
      return
    }
    console.log('  √ 回滚提交成功（' + (ms / 1000).toFixed(1) + 's）')
  } catch (e) {
    console.log('  × 回滚失败: ' + ((e.code || '') + ' ' + (e.message || '')).slice(0, 300))
    process.exitCode = 1
  }
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })