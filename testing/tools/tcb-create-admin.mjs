// 在 CloudBase 上建一个能登录的管理员账号
//
// 做三件事：
//   ① CloudBase Auth 建用户（用户名 + 密码）
//   ② fitness.accounts 插一行，cloudbase_uid 对上
//   ③ fitness.admin_roles 给 administrator
//
// 用法：
//   node tools/tcb-create-admin.mjs <账号名> <密码> [角色]
//   例如：node tools/tcb-create-admin.mjs lsnu_verify01 'Abc123456!' administrator
//
// 回滚：
//   在云开发控制台删掉该用户，或跑
//   delete from fitness.admin_roles where account_id in (select id from fitness.accounts where subject='<账号名>');
//   delete from fitness.accounts where subject='<账号名>';

import fs from 'node:fs'
import { createRequire } from 'node:module'

const requireFromCf = createRequire('E:/C++/school-wechat/cloudfunctions/package.json')
const tencentcloud = requireFromCf('tencentcloud-sdk-nodejs-tcb')

const ENV_ID = process.env.TCB_ENV_ID || 'sports-project-dev-d0c0vbf2ec085'
const REGION = process.env.TCB_REGION || 'ap-shanghai'
const SCOPE = process.env.SCHOOL_SCOPE || 'LSNU'
const KEY_FILE = 'E:\\C++\\.tmp\\tc-key.json'

const username = process.argv[2]
const password = process.argv[3]
const role = process.argv[4] || 'administrator'

if (!username || !password) {
  console.log('')
  console.log('用法: node tools/tcb-create-admin.mjs <账号名> <密码> [角色]')
  console.log('  角色: administrator（默认） / checkin_staff / 两个都要用逗号 administrator,checkin_staff')
  process.exitCode = 2
  process.exit()
}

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
  profile: { httpProfile: { endpoint: 'tcb.tencentcloudapi.com', reqTimeout: 30 } },
})

async function call(label, fn) {
  try {
    return await fn()
  } catch (e) {
    const msg = ((e.code || '') + ' ' + (e.message || '')).slice(0, 300)
    console.log('  × ' + label + ': ' + msg)
    return null
  }
}

async function sql(s) {
  const r = await call('SQL', () => tcb.ExecutePGSql({ EnvId: ENV_ID, Sql: s }))
  if (!r) return null
  const cols = r.Columns || []
  let rows = r.Rows || []
  const table = []
  if (rows.length && typeof rows[0] === 'string') {
    let ok = 0
    for (const x of rows) {
      try { const v = JSON.parse(x); if (Array.isArray(v)) { table.push(v); ok++; continue } } catch { }
      break
    }
    if (!ok) for (let i = 0; i < rows.length; i += cols.length) table.push(rows.slice(i, i + cols.length))
  } else {
    for (const row of rows) table.push(Array.isArray(row) ? row : [row])
  }
  return { cols, table, affected: r.AffectedRows }
}

function esc(v) {
  return String(v).replace(/'/g, "''")
}

async function main() {
  console.log('')
  console.log('════ 建云上管理员账号 ════')
  console.log('  环境: ' + ENV_ID)
  console.log('  账号: ' + username)
  console.log('  角色: ' + role)
  console.log('  学校作用域: ' + SCOPE)
  console.log('')

  // ① 看账号是否已存在
  console.log('  ▍① 检查是否已存在')
  const exists = await sql(
    `select id, cloudbase_uid, disabled from fitness.accounts where provider='cloudbase' and provider_scope='${esc(SCOPE)}' and subject='${esc(username)}'`)
  if (!exists) return
  if (exists.table.length) {
    const [id, uid, disabled] = exists.table[0]
    console.log('  账号已存在: id=' + id + ' uid=' + (uid || '(空)') + ' disabled=' + disabled)
    console.log('  → 只补角色，不重复建用户')
    await addRole(id)
    return
  }
  console.log('  账号不存在，开始创建')

  // ② CloudBase Auth 建用户
  console.log('')
  console.log('  ▍② CloudBase Auth 建用户')
  const created = await call('CreateUser', () => tcb.CreateUser({
    EnvId: ENV_ID,
    Name: username,
    NickName: username,
    Password: password,
    Type: 'externalUser',
    UserStatus: 'ACTIVE',
  }))
  if (!created) return
  const uid = (created.Data && (created.Data.Uid || created.Data.uid)) || created.Uid
  console.log('  √ 用户已创建，UID: ' + uid)

  // ③ 插 accounts
  console.log('')
  console.log('  ▍③ 写入 fitness.accounts')
  const ins = await sql(
    `insert into fitness.accounts (id, provider, provider_scope, subject, cloudbase_uid, disabled) ` +
    `values (gen_random_uuid(), 'cloudbase', '${esc(SCOPE)}', '${esc(username)}', '${esc(uid)}', false) ` +
    `returning id`)
  if (!ins) {
    console.log('  ⚠ 插 accounts 失败，用户已建但没关联，需要手工补')
    return
  }
  const accountId = ins.table.length ? ins.table[0][0] : null
  console.log('  √ accounts 已插入，id=' + accountId)

  await addRole(accountId)

  // ④ 验证
  console.log('')
  console.log('  ▍④ 验证')
  const check = await sql(
    `select a.subject, a.cloudbase_uid, a.disabled, r.role from fitness.accounts a ` +
    `join fitness.admin_roles r on r.account_id=a.id ` +
    `where a.subject='${esc(username)}'`)
  if (check) {
    for (const row of check.table) {
      console.log('  √ ' + row.join('  |  '))
    }
  }

  console.log('')
  console.log('═'.repeat(56))
  console.log('  账号: ' + username)
  console.log('  密码: ' + password)
  console.log('  角色: ' + role)
  console.log('═'.repeat(56))
  console.log('')
  console.log('  现在可以用这个账号登录云上了。')
  console.log('')
}

async function addRole(accountId) {
  console.log('')
  console.log('  ▍④ 授予角色')
  for (const r of String(role).split(',').map(x => x.trim()).filter(Boolean)) {
    const r2 = await sql(
      `insert into fitness.admin_roles (account_id, role) values ('${esc(accountId)}', '${esc(r)}') on conflict do nothing`)
    if (r2) console.log('  √ 角色 ' + r + ' 已授（影响 ' + (r2.affected ?? 0) + ' 行）')
  }
}

main().catch(e => { console.error('  致命错误:', e.message); process.exitCode = 2 })