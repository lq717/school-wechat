// 下载云上已部署的云函数代码，确认版本差异（只读）
//
// 用法：node tools/tcb-download-fn.mjs [functionName...]
// 默认下载 fitness 和 auth

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'
const OUT_DIR = 'E:\\C++\\.tmp\\cloud-fn'

function loadCred() {
  if (process.env.TENCENTCLOUD_SECRETID && process.env.TENCENTCLOUD_SECRETKEY) {
    return { secretId: process.env.TENCENTCLOUD_SECRETID, secretKey: process.env.TENCENTCLOUD_SECRETKEY }
  }
  const j = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'))
  return { secretId: j.secretId || j.SecretId, secretKey: j.secretKey || j.SecretKey }
}

const tcb = new tencentcloud.tcb.v20180608.Client({
  credential: loadCred(),
  region: REGION,
  profile: { httpProfile: { endpoint: 'tcb.tencentcloudapi.com', reqTimeout: 60 } },
})

async function main() {
  const names = process.argv.slice(2)
  const targets = names.length ? names : ['fitness', 'auth']
  fs.mkdirSync(OUT_DIR, { recursive: true })

  console.log('')
  console.log('════ 下载云上已部署代码（只读）════')
  console.log('  环境: ' + ENV_ID)
  console.log('')

  for (const name of targets) {
    process.stdout.write('  ' + name + ' ... ')
    let r
    try {
      r = await tcb.DownloadFunction({ EnvId: ENV_ID, FunctionName: name, Qualifier: '$LATEST' })
    } catch (e) {
      console.log('× ' + ((e.code || '') + ' ' + (e.message || '')).slice(0, 150))
      continue
    }
    if (!r.Url) {
      console.log('× 没返回下载地址' + (r.SCFErrorMsg ? '（' + r.SCFErrorMsg + '）' : ''))
      continue
    }
    try {
      const res = await fetch(r.Url, { signal: AbortSignal.timeout(60000) })
      const buf = Buffer.from(await res.arrayBuffer())
      const file = path.join(OUT_DIR, name + '.zip')
      fs.writeFileSync(file, buf)
      console.log('√ ' + (buf.length / 1024).toFixed(0) + ' KB  → ' + file)
      if (r.CodeSha256) console.log('    sha256: ' + r.CodeSha256)
    } catch (e) {
      console.log('× 下载失败: ' + e.message)
    }
  }
  console.log('')
  console.log('  下一步：解压看有没有分析相关代码')
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })