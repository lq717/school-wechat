const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const compiled = path.join(root, 'dist', '.build')
// 正式私网 TLS 部署可显式携带公开 CA；不读取 env 或复制私钥。
let ca
const caFlag = process.argv.indexOf('--ca-file')
if (caFlag >= 0) {
  if (!process.argv[caFlag + 1]) throw new Error('缺少 CA 文件路径')
  ca = fs.readFileSync(path.resolve(process.argv[caFlag + 1]), 'utf8')
  if (/-----BEGIN (?:.* )?PRIVATE KEY-----/.test(ca)) throw new Error('禁止将私钥打包')
  const blocks = ca.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) || []
  if (!blocks.length) throw new Error('CA 文件不含证书')
  for (const block of blocks) {
    const cert = new (require('node:crypto').X509Certificate)(block)
    if (!cert.ca || Date.now() < Date.parse(cert.validFrom) || Date.now() > Date.parse(cert.validTo)) throw new Error('CA 类型或有效期无效')
  }
}
for (const name of ['auth', 'appointment', 'checkin', 'fitness', 'admin']) {
  const target = path.join(root, 'dist', name)
  if (!fs.existsSync(path.join(compiled, 'cloudfunctions', name, 'index.js'))) {
    throw new Error('缺少编译入口：' + name + '，请先完成 TypeScript 编译')
  }
  const distRoot = path.resolve(root, 'dist')
  if (!path.resolve(target).startsWith(distRoot + path.sep)) throw new Error('拒绝清理产物目录外的路径')
  fs.rmSync(target, { recursive: true, force: true })
  fs.mkdirSync(target, { recursive: true })
  if (ca) {
    fs.mkdirSync(path.join(target, 'certs'), { recursive: true })
    fs.writeFileSync(path.join(target, 'certs', 'ca.pem'), ca)
  }
  const runtime = path.join(target, '_compiled')
  for (const relative of ['shared', 'miniprogram', path.join('cloudfunctions', 'core'), path.join('cloudfunctions', 'backend'), path.join('cloudfunctions', name)]) {
    fs.cpSync(path.join(compiled, relative), path.join(runtime, relative), { recursive: true })
  }
  fs.writeFileSync(path.join(target, 'index.js'),
    "module.exports = require('./_compiled/cloudfunctions/" + name + "/index.js')\n")
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const entry = JSON.parse(fs.readFileSync(path.join(root, name, 'package.json'), 'utf8'))
  entry.dependencies = manifest.dependencies
  entry.overrides = manifest.overrides
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify(entry, null, 2) + '\n')
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
  lock.name = entry.name
  lock.packages[''] = { name: entry.name, version: entry.version, dependencies: entry.dependencies }
  fs.writeFileSync(path.join(target, 'package-lock.json'), JSON.stringify(lock, null, 2) + '\n')
}
console.log('已生成 5 个独立云函数目录：cloudfunctions/dist/')
