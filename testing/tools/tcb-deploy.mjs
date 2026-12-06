// 部署云函数到 CloudBase（从本地 dist/<name> 打包上传）
//
// 用法：
//   node tools/tcb-deploy.mjs fitness         只部署一个（金丝雀）
//   node tools/tcb-deploy.mjs --all           部署全部 5 个
//
// 打包方式：把 dist/<name> 压成 zip（index.js 在根），base64 后走 UpdateFunctionCode，
//          InstallDependency=TRUE 让云端按 package.json 装依赖。
//
// 回滚：之前已用 tcb-download-fn.mjs 备份过云端现有代码（E:\C++\.tmp\cloud-fn\*.zip）

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'
const CF_ROOT = 'E:\\C++\\school-wechat\\cloudfunctions'
const TMP = 'E:\\C++\\.tmp\\deploy'

const ALL = ['auth', 'appointment', 'checkin', 'fitness', 'admin']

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
  profile: { httpProfile: { endpoint: 'tcb.tencentcloudapi.com', reqTimeout: 120 } },
})

function makeZip(name) {
  const src = path.join(CF_ROOT, 'dist', name)
  if (!fs.existsSync(path.join(src, 'index.js'))) {
    throw new Error('没有构建产物: ' + src + '（先跑 compile.cjs 和 package.cjs）')
  }
  fs.mkdirSync(TMP, { recursive: true })
  const zip = path.join(TMP, name + '.zip')
  if (fs.existsSync(zip)) fs.rmSync(zip, { force: true })
  // 必须用 Python 的 zipfile 打包。
  // PowerShell 的 Compress-Archive 在部分 Windows 版本会把路径写成反斜杠，
  // 云端 unzip 会报 "zip code format error"，函数直接 UpdateFailed。
  const py = process.env.PYTHON_PATH || 'D:\\PYTHON\\python.exe'
  const zipTool = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), 'make-fn-zip.py')
  execFileSync(py, [zipTool, src, zip], { stdio: 'pipe' })
  return zip
}

// zip 里应该没有 node_modules（云端按 package.json 装）
function inspectZip(zip) {
  const py = `import zipfile
z=zipfile.ZipFile(r'${zip}')
n=z.namelist()
bad=[x for x in n if chr(92) in x]
print(len(n))
print('True' if any(x.startswith('node_modules') for x in n) else 'False')
print('True' if 'index.js' in n else 'False')
print('True' if any(x.endswith('certs/ca.pem') for x in n) else 'False')
print(len(bad))`
  const out = execFileSync(process.env.PYTHON_PATH || 'D:\\PYTHON\\python.exe', ['-c', py], { encoding: 'utf8' })
  const lines = out.trim().split(/\r?\n/).map(x => x.trim())
  return {
    count: Number(lines[0]),
    hasNodeModules: lines[1] === 'True',
    hasIndex: lines[2] === 'True',
    hasCert: lines[3] === 'True',
    backslashPaths: Number(lines[4]),
  }
}

async function deploy(name) {
  console.log('')
  console.log('  ── ' + name + ' ──')
  const zip = makeZip(name)
  const size = fs.statSync(zip).size
  const info = inspectZip(zip)
  console.log('    打包: ' + (size / 1024).toFixed(0) + ' KB · ' + info.count + ' 个文件')
  if (info.hasNodeModules) { console.log('    × 包里不该有 node_modules'); return false }
  if (!info.hasIndex) { console.log('    × 根目录缺 index.js'); return false }
  if (!info.hasCert) { console.log('    × 缺 certs/ca.pem（PG verify-full 需要）'); return false }
  if (info.backslashPaths) { console.log('    × zip 里有 ' + info.backslashPaths + ' 个反斜杠路径'); return false }
  console.log('    √ 结构自检通过（index.js 在根 / 证书在 / 无反斜杠）')

  const b64 = fs.readFileSync(zip).toString('base64')
  console.log('    base64: ' + (b64.length / 1024).toFixed(0) + ' KB')

  const t0 = Date.now()
  let r
  try {
    r = await tcb.UpdateFunctionCode({
      EnvId: ENV_ID,
      FunctionName: name,
      Code: { ZipFile: b64 },
      InstallDependency: 'TRUE',
      Publish: 'TRUE',
    })
  } catch (e) {
    console.log('    × 部署失败: ' + ((e.code || '') + ' ' + (e.message || '')).slice(0, 300))
    return false
  }
  const ms = Date.now() - t0
  if (r.SCFErrorCode && r.SCFErrorCode !== '0') {
    console.log('    × SCF 报错: ' + r.SCFErrorCode + ' ' + (r.SCFErrorMsg || ''))
    return false
  }
  console.log('    √ 部署成功（' + (ms / 1000).toFixed(1) + 's）' + (r.RequestId ? '  req=' + r.RequestId.slice(0, 8) : ''))
  return true
}

async function main() {
  const arg = process.argv[2]
  let targets
  if (arg === '--all') targets = ALL
  else if (arg) targets = [arg]
  else {
    console.log('')
    console.log('用法：')
    console.log('  node tools/tcb-deploy.mjs fitness      部署单个（金丝雀）')
    console.log('  node tools/tcb-deploy.mjs --all        部署全部')
    process.exitCode = 2
    return
  }

  console.log('')
  console.log('════ 部署云函数 ════')
  console.log('  环境: ' + ENV_ID)
  console.log('  目标: ' + targets.join(', '))
  console.log('')
  console.log('  ⚠ 会覆盖云上现有代码。备份在 E:\\C++\\.tmp\\cloud-fn\\')

  let okCount = 0
  for (const name of targets) {
    if (await deploy(name)) okCount++
  }

  console.log('')
  console.log('═'.repeat(56))
  console.log('  成功 ' + okCount + ' / ' + targets.length)
  console.log('═'.repeat(56))
  process.exitCode = okCount === targets.length ? 0 : 1
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })