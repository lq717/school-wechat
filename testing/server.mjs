// 本地 mock 云函数 —— 只用于本地联调，不部署、不进仓库。
// 启动：node server.mjs   （默认 127.0.0.1:8787）
// web 端在 admin-web/.env.local 里配 VITE_CLOUD_FUNCTION_BASE_URL=http://127.0.0.1:8787
//
// 实现的是 cloudfunctions 的 HTTP 协议：
//   POST /{name}   body: {action, args}   header: authorization: Bearer <token>
//   返回 {success:true, data} 或 {success:false, error:{code,message}}

import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { mountExtra } from './extra-handlers.mjs'
import { load as loadReal, pickFor, reportFor, byReportId, pool } from './real-data.mjs'

const PORT = Number(process.env.MOCK_PORT || 8787)
const DAY = 86400000

// ───────────────────────────── 工具 ─────────────────────────────
const uid = () => randomUUID()
const pad = n => String(n).padStart(2, '0')
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const today = () => ymd(new Date())
const iso = d => d.toISOString()
const pick = a => a[Math.floor(Math.random() * a.length)]
const clone = v => JSON.parse(JSON.stringify(v))
const HOUR = () => 3600000

class Fail extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}
const bad = (code, msg) => { throw new Fail(code, msg) }

// ───────────────────────────── 静态数据 ─────────────────────────────
const COLLEGES = ['体育学院', '信息学院', '机械学院', '外国语学院']
const CLASSES = {
  体育学院: ['体教2401', '体教2402', '体教2301'],
  信息学院: ['计科2401', '计科2302', '软工2401'],
  机械学院: ['机械2401', '机械2301'],
  外国语学院: ['英语2401', '英语2302'],
}
const NAMES = [
  '王佳欣', '张伟', '李娜', '赵六', '周涛', '苏茜', '陈晨', '刘洋', '杨帆', '黄磊',
  '吴静', '徐磊', '孙悦', '马超', '朱琳', '胡杰', '郭敏', '林峰', '何雨', '高翔',
  '罗鹏', '郑爽', '梁晨', '谢婷', '宋涛', '唐一', '许诺', '邓超', '冯雪', '曾强',
  '彭飞', '蒋丽', '于洋', '韩雪', '董强', '袁华', '曹阳', '闫明', '程琳', '潘伟',
]

const ITEM_DEFS = [
  { id: 'height', name: '身高', unit: 'cm', kind: 'body' },
  { id: 'weight', name: '体重', unit: 'kg', kind: 'body' },
  { id: 'vital', name: '肺活量', unit: 'mL', kind: 'score' },
  { id: 'sprint', name: '50米跑', unit: '秒', kind: 'score' },
  { id: 'situp', name: '仰卧起坐', unit: '次', kind: 'score', sex: 'female' },
  { id: 'pullup', name: '引体向上', unit: '次', kind: 'score', sex: 'male' },
  { id: 'jump', name: '立定跳远', unit: 'cm', kind: 'score' },
  { id: 'reach', name: '坐位体前屈', unit: 'cm', kind: 'score' },
  { id: 'run800', name: '800米跑', unit: '秒', kind: 'score', sex: 'female' },
  { id: 'run1000', name: '1000米跑', unit: '秒', kind: 'score', sex: 'male' },
]

const tierOf = s => (s === null || s === undefined ? '待评定' : s >= 90 ? '优秀' : s >= 80 ? '良好' : s >= 60 ? '及格' : '不及格')

// ───────────────────────────── 内存数据 ─────────────────────────────
const db = {
  accounts: [],   // {id,username,password,roles,disabled,version,uid,studentId}
  students: [],   // {id,studentNo,name,college,className,sex,collegeYear}
  sessions: [],   // {id,...SessionInput,version,booked,checkedIn,entered,completed}
  bookings: [],   // {id,sessionId,studentId,status,version,checkedInAt}
  batches: [],    // {id,name,academicYear,date,published,version,records:[]}
  rounds: [],     // {id,name,academicYear,sequence}
  exemptions: [], // 免测申请
  revisions: {},  // reportId -> [ReportRevision]
  importTokens: new Map(),
  tokens: new Map(), // token -> {accountId, exp}
  collegeAccess: new Map(), // accountId -> {college, permissions}（学院管理员的数据范围）
}

function seed() {
  // ---- 账号 ----
  db.accounts = [
    { id: uid(), username: 'admin', password: 'admin123', roles: ['administrator'], disabled: false, version: 1, uid: 'uid-admin', studentId: null },
    { id: uid(), username: 'super', password: 'super123', roles: ['super_administrator', 'administrator'], disabled: false, version: 1, uid: 'uid-super', studentId: null },
    { id: uid(), username: 'staff', password: 'staff123', roles: ['checkin_staff'], disabled: false, version: 1, uid: 'uid-staff', studentId: null },
    { id: uid(), username: 'disabled', password: 'disabled123', roles: ['administrator'], disabled: true, version: 1, uid: 'uid-off', studentId: null },
  ]
  // 学院管理员：免测审核等「本院数据」功能只对它开放（学校管理员看不到）
  const collegeAdmin = {
    id: uid(), username: 'college', password: 'college123',
    roles: ['college_administrator'], disabled: false, version: 1, uid: 'uid-college', studentId: null,
  }
  db.accounts.push(collegeAdmin)
  db.collegeAccess.set(collegeAdmin.id, {
    college: '体育学院',
    permissions: ['students.view', 'reports.view', 'reports.export'],
  })

  // ---- 学生 40 人 ----
  db.students = NAMES.map((name, i) => {
    const college = COLLEGES[i % COLLEGES.length]
    const cls = CLASSES[college][i % CLASSES[college].length]
    const sex = i % 2 === 0 ? 'female' : 'male'
    return {
      id: uid(),
      studentNo: `2026${pad(i + 1)}${pad((i * 7) % 60)}`,
      name,
      college,
      className: cls,
      sex,
      collegeYear: (i % 4) + 1,
    }
  })

  // 学生账号（学生端登录用）
  db.accounts.push({
    id: uid(), username: 'student', password: 'student123', roles: [],
    disabled: false, version: 1, uid: 'uid-student', studentId: db.students[0].id,
  })

  // 演示账号：管理端「切换视图」页会按这个名字找学生账号
  // （admin/pages/accounts 里硬编码 search:'lsnu_demo01'）
  db.accounts.push({
    id: uid(), username: 'lsnu_demo01', password: 'demo1234', roles: [],
    disabled: false, version: 1, uid: 'uid-demo01', studentId: db.students[1].id,
  })

  // ---- 轮次 ----
  const year = new Date().getFullYear()
  db.rounds = [
    { id: uid(), name: `${year}—${year + 1} 学年第一次体测`, academicYear: `${year}—${year + 1}`, sequence: 1 },
    { id: uid(), name: `${year}—${year + 1} 学年第二次体测`, academicYear: `${year}—${year + 1}`, sequence: 2 },
  ]

  // ---- 场次 6 个 ----
  const base = new Date()
  db.sessions = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(base.getTime() + (i - 1) * DAY)
    return {
      id: uid(),
      roundId: db.rounds[0].id,
      title: `第 ${i + 1} 场体测`,
      date: ymd(d),
      startTime: ['08:00', '10:00', '14:00'][i % 3],
      endTime: ['11:30', '13:30', '17:30'][i % 3],
      location: pick(['东区田径场', '体育馆一楼', '西区操场']),
      capacity: 40 + i * 10,
      state: i === 0 ? 'closed' : i === 5 ? 'paused' : 'open',
      cancelUntil: ymd(new Date(d.getTime() - DAY)),
      bookingDeadline: ymd(new Date(d.getTime() - DAY)),
      checkInDeadline: ymd(new Date(d.getTime() + HOUR())),
      version: 1,
      booked: 0, checkedIn: 0, entered: 0, completed: 0,
    }
  })

  // ---- 预约 60 条 ----
  const statuses = ['reserved', 'checked_in', 'entered', 'completed', 'cancelled', 'absent']
  let bi = 0
  for (const s of db.sessions) {
    for (const st of db.students) {
      if (bi % 2 !== 0) { bi++; continue }
      const status = statuses[(bi + Number(s.capacity)) % statuses.length]
      const b = {
        id: uid(), sessionId: s.id, studentId: st.id, status, version: 1,
        checkedInAt: ['checked_in', 'entered', 'completed'].includes(status) ? iso(new Date()) : undefined,
      }
      db.bookings.push(b)
      if (status !== 'cancelled') s.booked++
      if (['checked_in', 'entered', 'completed'].includes(status)) s.checkedIn++
      if (['entered', 'completed'].includes(status)) s.entered++
      if (status === 'completed') s.completed++
      bi++
    }
  }

  // ---- 成绩批次 2 个（1 个已发布、1 个待发布）----
  // 每条成绩都挂一份 analysis 引擎的真实产出（有真实数据时）
  function realReport(st, seed, meta) {
    const entry = pickFor(st.studentNo + '|' + meta.name)
    const rid = uid()
    if (entry) {
      byReportId.set(rid, entry)
      return reportFor(st, entry, rid, meta)
    }
    return makeReport(st, seed)   // 没真实数据时退回合成
  }
  function buildBatch(name, dateStr, published, version, students, offset) {
    // 批次日期取该批第一条真实记录的测试日期，保证「批次日期 = 成绩日期」
    const first = students[0] && pickFor(students[0].studentNo + '|' + name)
    const realDate = first ? first.date : dateStr
    const meta = { batch: name, academicYear: `${year}—${year + 1}`, date: realDate }
    return {
      id: uid(), name, academicYear: meta.academicYear, date: meta.date,
      published, version,
      records: students.map((st, i) => ({ studentId: st.id, report: realReport(st, i + offset, meta) })),
    }
  }
  db.batches = [
    buildBatch(`${year} 年 5 月体测（第一次）`, ymd(new Date(base.getTime() - 20 * DAY)), true, 2, db.students.slice(0, 30), 0),
    buildBatch(`${year} 年 5 月补测批次`, ymd(new Date(base.getTime() - 10 * DAY)), false, 1, db.students.slice(30, 40), 30),
  ]

  // ---- 免测申请 5 条 ----
  db.exemptions = [
    mkExempt(0, 'pending', 'injury', '运动损伤', '膝关节半月板损伤，医生建议休养 3 个月'),
    mkExempt(1, 'pending', 'physiological', '生理原因', '近期身体不适，无法参加剧烈运动'),
    mkExempt(2, 'approved', 'disability', '残疾', '持残疾证，符合免测条件'),
    mkExempt(3, 'rejected', 'other', '其他身体原因', '材料不全', '所提供的诊断证明已过期'),
    mkExempt(4, 'withdrawn', 'injury', '运动损伤', '已康复，主动撤回'),
  ]
}

function makeReport(st, seed) {
  const items = ITEM_DEFS
    .filter(it => !it.sex || it.sex === st.sex)
    .map((it, i) => {
      if (it.kind === 'body') {
        return {
          id: it.id, name: it.name, unit: it.unit,
          value: it.id === 'height' ? 158 + ((seed * 7) % 22) : 45 + ((seed * 5) % 30),
          score: null, status: 'measured', statusText: '已测量',
        }
      }
      // 每 11 条造一个缺测，每 13 条造一个免测
      if ((seed + i) % 11 === 0) {
        return { id: it.id, name: it.name, unit: it.unit, value: null, score: null, status: 'missing', statusText: '缺测' }
      }
      if ((seed + i) % 13 === 0) {
        return { id: it.id, name: it.name, unit: it.unit, value: null, score: null, status: 'exempt', statusText: '免测' }
      }
      const score = 45 + ((seed * 13 + i * 17) % 56)
      const value = it.id === 'vital' ? 2200 + ((seed * 37 + i * 11) % 2500)
        : it.id === 'sprint' ? Number((7 + ((seed * 3 + i) % 30) / 10).toFixed(1))
          : it.id === 'jump' ? 160 + ((seed * 11 + i * 7) % 90)
            : it.id === 'reach' ? Number((5 + ((seed * 5 + i * 3) % 220) / 10).toFixed(1))
              : it.id === 'situp' ? 25 + ((seed + i * 3) % 30)
                : it.id === 'pullup' ? 4 + ((seed + i) % 14)
                  : it.id === 'run800' ? 260 + ((seed * 7 + i * 13) % 90)
                    : 210 + ((seed * 9 + i * 11) % 80)
      return { id: it.id, name: it.name, unit: it.unit, value, score, status: 'measured', statusText: '已测量' }
    })

  const scored = items.filter(i => i.score !== null)
  const total = scored.length ? Math.round(scored.reduce((a, b) => a + b.score, 0) / scored.length * 10) / 10 : null
  const hasMissing = items.some(i => i.status === 'missing')

  return {
    id: uid(),
    source: 'import',
    scoringVersion: '2014-standard',
    sex: st.sex,
    collegeYear: st.collegeYear,
    academicYear: `${new Date().getFullYear()}—${new Date().getFullYear() + 1}`,
    batch: db.batches?.[0]?.name || '体测批次',
    date: ymd(new Date(Date.now() - 20 * DAY)),
    totalScore: hasMissing && total !== null && total < 60 ? null : total,
    grade: hasMissing && (total === null || total < 60) ? '无法评定' : tierOf(total),
    updatedAt: iso(new Date()),
    items,
  }
}

function mkExempt(idx, status, reasonCode, reasonLabel, text, reviewReason = '') {
  const st = db.students[idx]
  const round = db.rounds[idx % db.rounds.length]
  return {
    id: uid(),
    studentId: st.id,
    studentNo: st.studentNo,
    studentName: st.name,
    college: st.college,
    className: st.className,
    roundId: round.id,
    roundName: round.name,
    academicYear: round.academicYear,
    reasonCode,
    reasonText: text,
    status,
    statusText: { pending: '待审核', approved: '已通过', rejected: '已驳回', withdrawn: '已撤回' }[status],
    reviewReason,
    reviewerName: status === 'approved' || status === 'rejected' ? 'admin' : '',
    reviewedAt: status === 'approved' || status === 'rejected' ? iso(new Date(Date.now() - 3 * DAY)) : null,
    submittedAt: iso(new Date(Date.now() - (5 + idx) * DAY)),
    version: 1,
    attachments: [
      {
        id: uid(), fileName: `诊断证明${idx + 1}.pdf`, mime: 'application/pdf',
        sizeBytes: 240000 + idx * 1000, kind: 'pdf',
      },
      {
        id: uid(), fileName: `病历${idx + 1}.jpg`, mime: 'image/jpeg',
        sizeBytes: 880000 + idx * 5000, kind: 'image',
      },
    ],
  }
}

// ───────────────────────────── 认证 ─────────────────────────────
// 权限上下文：与 cloudfunctions/backend/access.ts 的 loadAccess 保持一致。
// 新前端（admin-web）要求 login / getSession 返回 access 字段，
// 否则侧栏会按「无权限」处理，只剩工作概览。
const COLLEGE_PERMISSIONS = ['students.view', 'reports.view', 'reports.export']
function accessOf(account) {
  const roles = account.roles || []
  if (roles.includes('super_administrator')) return { level: 'system', college: null, permissions: [] }
  if (roles.includes('administrator')) return { level: 'school', college: null, permissions: [...COLLEGE_PERMISSIONS] }
  if (roles.includes('college_administrator')) {
    const row = db.collegeAccess.get(account.id)
    return { level: 'college', college: row ? row.college : null, permissions: row ? [...row.permissions] : [] }
  }
  return { level: roles.includes('checkin_staff') ? 'staff' : 'student', college: null, permissions: [] }
}

function issueTokens(account) {
  const accessToken = 'at_' + Buffer.from(JSON.stringify({ a: account.id, exp: Date.now() + HOUR() })).toString('base64url')
  const refreshToken = 'rt_' + Buffer.from(JSON.stringify({ a: account.id, exp: Date.now() + 7 * DAY })).toString('base64url')
  db.tokens.set(accessToken, { accountId: account.id, exp: Date.now() + HOUR() })
  return {
    accessToken, refreshToken,
    expiresAt: Date.now() + HOUR(),
    roles: account.roles,
    student: !!account.studentId,
    access: accessOf(account),
  }
}

function accountFrom(token) {
  if (!token) return null
  const rec = db.tokens.get(token)
  if (rec && rec.exp > Date.now()) return db.accounts.find(a => a.id === rec.accountId) || null
  // 兼容刷新后旧 token 仍能解析
  try {
    const payload = JSON.parse(Buffer.from(String(token).replace(/^at_/, ''), 'base64url').toString())
    if (payload.exp > Date.now()) return db.accounts.find(a => a.id === payload.a) || null
  } catch { /* ignore */ }
  return null
}

function requireAccount(token) {
  const acc = accountFrom(token)
  if (!acc) bad('UNAUTHENTICATED', '登录已失效，请重新登录')
  if (acc.disabled) bad('UNAUTHENTICATED', '账号已停用')
  return acc
}

function requireRole(token, roles) {
  const acc = requireAccount(token)
  const ok = acc.roles.some(r => roles.includes(r))
  if (!ok) bad('FORBIDDEN', '没有操作权限')
  return acc
}

const isAdmin = token => requireRole(token, ['administrator', 'super_administrator'])
const isSuper = token => requireRole(token, ['super_administrator'])

// ───────────────────────────── 视图组装 ─────────────────────────────
const studentView = s => ({
  id: s.id, name: s.name, studentNo: s.studentNo,
  college: s.college, className: s.className,
  sex: s.sex, collegeYear: s.collegeYear,
})

const accountView = a => {
  const st = a.studentId ? db.students.find(s => s.id === a.studentId) : null
  return {
    id: a.id, username: a.username, uid: a.uid,
    disabled: a.disabled, version: a.version,
    studentId: a.studentId, studentNo: st?.studentNo || null, studentName: st?.name || null,
    roles: a.roles,
  }
}

const bookingView = b => {
  const st = db.students.find(s => s.id === b.studentId)
  return {
    id: b.id, sessionId: b.sessionId,
    student: studentView(st),
    credential: st.studentNo,
    status: b.status, version: b.version,
    checkedInAt: b.checkedInAt,
  }
}

const batchView = b => ({
  id: b.id, name: b.name, academicYear: b.academicYear, date: b.date,
  published: b.published, version: b.version,
  records: b.records.map(r => ({
    student: studentView(db.students.find(s => s.id === r.studentId)),
    report: r.report,
  })),
})

const pageOf = (items, query) => {
  const page = Math.max(1, Number(query?.page) || 1)
  const pageSize = Math.max(1, Number(query?.pageSize) || 20)
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize }
}

// ───────────────────────────── 业务 action ─────────────────────────────
const handlers = {
  // ══════════ auth ══════════
  'auth/login': ([account, password]) => {
    const acc = db.accounts.find(a => a.username === String(account || '').trim())
    if (!acc || acc.password !== password) bad('UNAUTHENTICATED', '账号或密码不正确')
    if (acc.disabled) bad('UNAUTHENTICATED', '账号已停用，请联系管理员')
    return issueTokens(acc)
  },

  'auth/refresh': ([refreshToken]) => {
    let payload
    try {
      payload = JSON.parse(Buffer.from(String(refreshToken).replace(/^rt_/, ''), 'base64url').toString())
    } catch { bad('UNAUTHENTICATED', '登录已失效，请重新登录') }
    if (!payload || payload.exp < Date.now()) bad('UNAUTHENTICATED', '登录已失效，请重新登录')
    const acc = db.accounts.find(a => a.id === payload.a)
    if (!acc || acc.disabled) bad('UNAUTHENTICATED', '账号不可用')
    return issueTokens(acc)
  },

  'auth/logout': (args, token) => {
    if (token) db.tokens.delete(token)
    return null
  },

  'auth/getSession': (args, token) => {
    const acc = requireAccount(token)
    const st = acc.studentId ? db.students.find(s => s.id === acc.studentId) : null
    return {
      roles: acc.roles,
      student: st ? studentView(st) : null,
      username: acc.username,
      access: accessOf(acc),
    }
  },

  'auth/getStudent': (args, token) => {
    const acc = requireAccount(token)
    const st = acc.studentId ? db.students.find(s => s.id === acc.studentId) : null
    if (!st) bad('NOT_FOUND', '未绑定学生')
    return studentView(st)
  },

  'auth/getAccounts': ([query], token) => {
    isAdmin(token)
    const q = String(query?.search || '').trim()
    let list = db.accounts
    if (q) list = list.filter(a => a.username.includes(q))
    return pageOf(list.map(accountView), query)
  },

  'auth/provisionAccount': ([input], token) => {
    isSuper(token)
    if (!input?.username || !input?.password) bad('INVALID_ARGUMENT', '用户名和密码必填')
    if (db.accounts.some(a => a.username === input.username)) bad('CONFLICT', '用户名已存在')
    const acc = {
      id: uid(), username: input.username, password: input.password,
      roles: input.role ? [input.role] : [], disabled: false, version: 1,
      uid: null, studentId: input.studentId || null,
    }
    db.accounts.push(acc)
    return accountView(acc)
  },

  'auth/linkAccount': ([input], token) => {
    isSuper(token)
    const acc = db.accounts.find(a => a.id === input.accountId)
    if (!acc) bad('NOT_FOUND', '账号不存在')
    if (Number(acc.version) !== Number(input.version)) bad('CONFLICT', '账号已被修改，请刷新后重试')
    acc.uid = input.uid
    acc.version++
    return accountView(acc)
  },

  'auth/resetPassword': ([id, password], token) => {
    isSuper(token)
    const acc = db.accounts.find(a => a.id === id)
    if (!acc) bad('NOT_FOUND', '账号不存在')
    if (!password || password.length < 6) bad('INVALID_ARGUMENT', '密码至少 6 位')
    acc.password = password
    acc.version++
    return accountView(acc)
  },

  'auth/setAccountDisabled': ([id, disabled, version], token) => {
    isSuper(token)
    const acc = db.accounts.find(a => a.id === id)
    if (!acc) bad('NOT_FOUND', '账号不存在')
    if (Number(acc.version) !== Number(version)) bad('CONFLICT', '账号已被修改，请刷新后重试')
    acc.disabled = !!disabled
    acc.version++
    return accountView(acc)
  },

  // ══════════ admin: 场次 ══════════
  'admin/getSessions': (args, token) => {
    isAdmin(token)
    return db.sessions.map(clone)
  },

  'admin/getSession': ([id], token) => {
    isAdmin(token)
    const s = db.sessions.find(x => x.id === id)
    if (!s) bad('NOT_FOUND', '场次不存在')
    return clone(s)
  },

  'admin/saveSession': ([input, id, version], token) => {
    isAdmin(token)
    // 真实后端（admin.ts 的 saveSession）会校验这些字段；mock 之前不校验，
    // 导致「空表单也能提交成功」的假阴性，这里补齐。
    const title = String(input?.title ?? '').trim()
    const location = String(input?.location ?? '').trim()
    if (!title || title.length > 50 || !location || location.length > 80)
      bad('INVALID_ARGUMENT', '请填写场次名称和测试地点，名称限50字、地点限80字')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input?.date ?? '')))
      bad('INVALID_ARGUMENT', '测试日期无效')
    const from = String(input?.startTime ?? ''), to = String(input?.endTime ?? '')
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(from) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(to) || from >= to)
      bad('INVALID_ARGUMENT', '场次时间无效')
    if (id) {
      const s = db.sessions.find(x => x.id === id)
      if (!s) bad('NOT_FOUND', '场次不存在')
      if (Number(s.version) !== Number(version)) bad('CONFLICT', '场次已被他人修改，请刷新后重试')
      Object.assign(s, input)
      s.version++
      return clone(s)
    }
    const s = {
      id: uid(), ...input, version: 1,
      booked: 0, checkedIn: 0, entered: 0, completed: 0,
    }
    db.sessions.push(s)
    return clone(s)
  },

  'admin/setSessionState': ([id, state, version], token) => {
    isAdmin(token)
    const s = db.sessions.find(x => x.id === id)
    if (!s) bad('NOT_FOUND', '场次不存在')
    if (Number(s.version) !== Number(version)) bad('CONFLICT', '场次已被他人修改，请刷新后重试')
    s.state = state
    s.version++
    return clone(s)
  },

  // ══════════ admin: 预约 ══════════
  'admin/getBookings': ([sessionId], token) => {
    isAdmin(token)
    let list = db.bookings
    if (sessionId) list = list.filter(b => b.sessionId === sessionId)
    return list.map(bookingView)
  },

  'admin/getBookingPage': ([query], token) => {
    isAdmin(token)
    let list = db.bookings.filter(b => b.status !== 'cancelled')
    if (query?.sessionId) list = list.filter(b => b.sessionId === query.sessionId)
    if (query?.search) {
      const q = String(query.search).trim()
      list = list.filter(b => {
        const st = db.students.find(s => s.id === b.studentId)
        return st.name.includes(q) || st.studentNo.includes(q)
      })
    }
    if (query?.attendance === 'signed') {
      list = list.filter(b => ['checked_in', 'entered', 'completed'].includes(b.status))
    } else if (query?.attendance === 'pending') {
      list = list.filter(b => b.status === 'reserved')
    }
    const page = pageOf(list.map(bookingView), query)
    page.sessions = db.sessions.map(clone)
    return page
  },

  'checkin/findCredential': ([credential], token) => {
    requireRole(token, ['checkin_staff', 'administrator', 'super_administrator'])
    const st = db.students.find(s => s.studentNo === String(credential || '').trim())
    if (!st) bad('NOT_FOUND', '查无此考生')
    const b = db.bookings.find(x => x.studentId === st.id && x.status === 'reserved')
      || db.bookings.find(x => x.studentId === st.id)
    if (!b) bad('NOT_FOUND', '该学生没有预约记录')
    return bookingView(b)
  },

  'checkin/changeBooking': ([id, action, version], token) => {
    requireRole(token, ['checkin_staff', 'administrator', 'super_administrator'])
    const b = db.bookings.find(x => x.id === id)
    if (!b) bad('NOT_FOUND', '预约不存在')
    if (Number(b.version) !== Number(version)) bad('CONFLICT', '预约已被他人修改，请刷新后重试')
    if (action === 'checkin') {
      if (b.status !== 'reserved') bad('CONFLICT', '当前状态不能签到')
      b.status = 'checked_in'
      b.checkedInAt = iso(new Date())
    } else if (action === 'cancel') {
      if (b.status !== 'reserved') bad('CONFLICT', '当前状态不能取消')
      b.status = 'cancelled'
    } else {
      bad('INVALID_ARGUMENT', '未知操作')
    }
    b.version++
    return bookingView(b)
  },

  // ══════════ admin: 学生 ══════════
  'admin/getStudents': (args, token) => {
    isAdmin(token)
    return db.students.map(studentView)
  },

  'admin/getStudentPage': ([query], token) => {
    isAdmin(token)
    let list = db.students
    if (query?.college) list = list.filter(s => s.college === query.college)
    if (query?.search) {
      const q = String(query.search).trim()
      list = list.filter(s => s.name.includes(q) || s.studentNo.includes(q))
    }
    const page = pageOf(list.map(studentView), query)
    page.colleges = [...new Set(db.students.map(s => s.college))]
    return page
  },

  'admin/updateStudents': ([ids, patch], token) => {
    isAdmin(token)
    const out = []
    for (const id of ids || []) {
      const st = db.students.find(s => s.id === id)
      if (!st) continue
      if (patch?.college) st.college = patch.college
      if (patch?.className) st.className = patch.className
      out.push(studentView(st))
    }
    return out
  },

  'admin/importStudents': ([csv], token) => {
    isAdmin(token)
    const rows = String(csv || '').split(/\r?\n/).filter(Boolean)
    let n = 0
    for (const row of rows.slice(1)) {
      const [studentNo, name, , , , , college, className] = row.split(',')
      if (!studentNo || !name) continue
      if (db.students.some(s => s.studentNo === studentNo)) continue
      db.students.push({
        id: uid(), studentNo, name, sex: 'female',
        college: college || '信息学院', className: className || '未知班级', collegeYear: 1,
      })
      n++
    }
    return n
  },

  // ══════════ admin: 成绩批次 ══════════
  'admin/getResultBatches': (args, token) => {
    isAdmin(token)
    return db.batches.map(batchView)
  },

  'admin/getResultBatchPage': ([query], token) => {
    isAdmin(token)
    let list = db.batches
    if (query?.published !== undefined && query.published !== null) {
      list = list.filter(b => b.published === !!query.published)
    }
    const page = pageOf(list.map(b => ({ ...batchView(b), recordCount: b.records.length })), query)
    return page
  },

  'admin/getResultBatch': ([id], token) => {
    isAdmin(token)
    const b = db.batches.find(x => x.id === id)
    if (!b) bad('NOT_FOUND', '成绩批次不存在')
    return batchView(b)
  },

  'admin/setPublished': ([id, published, version], token) => {
    isAdmin(token)
    const b = db.batches.find(x => x.id === id)
    if (!b) bad('NOT_FOUND', '成绩批次不存在')
    if (Number(b.version) !== Number(version)) bad('CONFLICT', '批次已被他人修改，请刷新后重试')
    b.published = !!published
    b.version++
    return batchView(b)
  },

  'admin/previewImport': ([csv, meta], token) => {
    isAdmin(token)
    const lines = String(csv || '').split(/\r?\n/).filter(Boolean)
    const rows = []
    let valid = 0, invalid = 0
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(',')
      const studentNo = (cols[0] || '').trim()
      const name = (cols[1] || '').trim()
      const errors = []
      const st = db.students.find(s => s.studentNo === studentNo)
      if (!studentNo) errors.push('学号为空')
      else if (!st) errors.push('学生不存在')
      if (!name) errors.push('姓名为空')
      if (errors.length) invalid++
      else valid++
      rows.push({
        line: i + 1, studentNo, name, errors,
        record: errors.length ? null : { student: studentView(st), report: makeReport(st, i) },
      })
    }
    const tokenId = uid()
    db.importTokens.set(tokenId, { rows, meta, createdAt: Date.now() })
    return { token: tokenId, rows, valid, invalid }
  },

  'admin/confirmImport': ([tokenId], token) => {
    isAdmin(token)
    const pending = db.importTokens.get(tokenId)
    if (!pending) bad('NOT_FOUND', '导入会话已过期，请重新预览')
    const recs = pending.rows.filter(r => r.record).map(r => ({
      studentId: r.record.student.id, report: r.record.report,
    }))
    const b = {
      id: uid(),
      name: pending.meta?.name || '新导入批次',
      academicYear: pending.meta?.academicYear || `${new Date().getFullYear()}—${new Date().getFullYear() + 1}`,
      date: pending.meta?.date || today(),
      published: false, version: 1, records: recs,
    }
    db.batches.push(b)
    db.importTokens.delete(tokenId)
    return batchView(b)
  },

  'admin/reviseReport': ([input], token) => {
    isAdmin(token)
    const b = db.batches.find(x => x.records.some(r => r.report.id === input.reportId))
    if (!b) bad('NOT_FOUND', '成绩不存在')
    if (Number(b.version) !== Number(input.batchVersion)) bad('CONFLICT', '批次已被他人修改，请刷新后重试')
    const rec = b.records.find(r => r.report.id === input.reportId)
    const before = clone(rec.report)
    for (const item of input.items || []) {
      const it = rec.report.items.find(x => x.id === item.id)
      if (!it) continue
      it.status = item.status
      it.value = item.value
      if (item.review) {
        it.score = item.review.score
        it.reviewBonus = item.review.bonus
        it.scoreSource = 'school_review'
        it.reviewReason = input.reason
      }
    }
    const scored = rec.report.items.filter(i => i.score !== null && i.score !== undefined)
    rec.report.totalScore = scored.length
      ? Math.round(scored.reduce((a, c) => a + c.score, 0) / scored.length * 10) / 10
      : null
    rec.report.grade = tierOf(rec.report.totalScore)
    rec.report.updatedAt = iso(new Date())
    b.version++
    const rev = {
      id: uid(), reportId: input.reportId,
      actorId: 'mock-admin', reason: input.reason,
      occurredAt: iso(new Date()), before, after: clone(rec.report),
    }
    ;(db.revisions[input.reportId] ||= []).push(rev)
    return batchView(b)
  },

  'admin/getReportRevisions': ([reportId], token) => {
    isAdmin(token)
    return db.revisions[reportId] || []
  },

  // ══════════ admin: 总览 / 轮次 ══════════
  // ── 新前端（2026-12-07 之后）新增的接口 ──
  // 老 mock 没实现这些，页面会显示「mock 还没实现 xxx」，界面测试无从下手。
  'admin/getColleges': (args, token) => {
    isAdmin(token)
    const names = [...new Set(db.students.map(s => s.college))]
    const collegeAdmins = [...db.collegeAccess.values()]
    return names.map((name, i) => ({
      id: 'college-' + i, name, version: 1,
      studentCount: db.students.filter(s => s.college === name).length,
      administratorCount: collegeAdmins.filter(v => v.college === name).length,
    }))
  },
  'admin/getStudentScorePage': (args, token) => {
    isAdmin(token)
    // 前端类型是 CollegeReportRow = { student, report }（嵌套），
    // 不是扁平行。之前返回扁平结构导致 row.report.id 为 undefined，
    // 表格 render 函数抛错，把 Vue 的 DOM 搞坏，后续切页全部失效。
    const q = args[0] || {}
    const size = Number(q.pageSize) || 20, page = Number(q.page) || 1
    const rows = []
    for (const b of db.batches) {
      if (q.published === 'false' && b.published) continue
      if (q.published === 'true' && !b.published) continue
      for (const rec of b.records) {
        const st = db.students.find(s => s.id === (rec.studentId || rec.student?.id))
        if (!st) continue
        if (q.college && st.college !== q.college) continue
        if (q.className && st.className !== q.className) continue
        if (q.sex && st.sex !== q.sex) continue
        if (q.search && !(st.name.includes(q.search) || st.studentNo.includes(q.search))) continue
        rows.push({
          student: st,
          report: rec.report,
          batchId: b.id,
          published: !!b.published,
          spread: null,
          delta: null,
          previousScore: null,
        })
      }
    }
    return { items: rows.slice((page - 1) * size, page * size), total: rows.length }
  },

  'admin/getStatistics': (args, token) => {
    isAdmin(token)
    const empty = { name: '全部', count: 0, scored: 0, passed: 0, excellent: 0, passRate: null, excellentRate: null }
    const rows = []
    for (const st of db.students) {
      rows.push(st.college)
    }
    const groups = [...new Set(rows)].map(name => ({
      ...empty, name,
      count: db.students.filter(s => s.college === name).length,
    }))
    return {
      groupTotal: groups.length, years: [2026],
      summary: { ...empty, count: db.students.length },
      groups, trend: [], weak: [],
    }
  },
  'admin/getArchivePage': (args, token) => { isAdmin(token); return { items: [], total: 0 } },
  'admin/getHealthAlertPage': (args, token) => { isAdmin(token); return { items: [], total: 0 } },
  'auth/getMessagePage': (args, token) => { requireAccount(token); return { items: [], total: 0, unread: 0 } },
  'auth/getFeedbackPage': (args, token) => { requireAccount(token); return { items: [], total: 0, unread: 0 } },
  'admin/getAiSettings': (args, token) => { isAdmin(token); return { version: 1, provider: 'mock', model: 'mock', endpoint: '', hasKey: false } },
  'admin/getAutomationSettings': (args, token) => { isAdmin(token); return { version: 1, rules: {}, failedScore: 60, declineDelta: 10, exemptMin: 3, exemptPercent: 30, exemptDays: 7 } },

  'admin/getOverview': (args, token) => {
    isAdmin(token)
    const day = today()
    const dayBookings = db.bookings.filter(b => {
      const s = db.sessions.find(x => x.id === b.sessionId)
      return s?.date === day
    })
    return {
      day,
      booked: dayBookings.length,
      signed: dayBookings.filter(b => ['checked_in', 'entered', 'completed'].includes(b.status)).length,
      pending: dayBookings.filter(b => b.status === 'reserved').length,
      pendingBatches: db.batches.filter(b => !b.published).length,
      sessions: db.sessions.map(clone),
      colleges: COLLEGES.map(name => ({
        name, count: db.students.filter(s => s.college === name).length,
      })),
    }
  },

  'admin/getSessionPage': ([query], token) => {
    isAdmin(token)
    let list = db.sessions
    if (query?.state) list = list.filter(s => s.state === query.state)
    if (query?.date) list = list.filter(s => s.date === query.date)
    if (query?.search) {
      const q = String(query.search).trim()
      list = list.filter(s => s.title.includes(q) || s.location.includes(q))
    }
    return pageOf(list.map(clone), query)
  },

  'admin/getRounds': (args, token) => {
    isAdmin(token)
    return db.rounds.map(clone)
  },

  'admin/createRound': ([input], token) => {
    isAdmin(token)
    if (!input?.name) bad('INVALID_ARGUMENT', '轮次名称必填')
    if (![1, 2].includes(Number(input.sequence))) bad('INVALID_ARGUMENT', '序号只能是 1 或 2')
    const r = {
      id: uid(), name: input.name,
      academicYear: input.academicYear || `${new Date().getFullYear()}—${new Date().getFullYear() + 1}`,
      sequence: Number(input.sequence),
    }
    db.rounds.push(r)
    return clone(r)
  },

  // ══════════ admin: 免测 ══════════
  'admin/getExemptionPage': ([query], token) => {
    isAdmin(token)
    let list = db.exemptions
    if (query?.status && query.status !== 'all') list = list.filter(e => e.status === query.status)
    if (query?.search) {
      const q = String(query.search).trim()
      list = list.filter(e => e.studentName.includes(q) || e.studentNo.includes(q))
    }
    const page = pageOf(list.map(clone), query)
    page.pendingTotal = db.exemptions.filter(e => e.status === 'pending').length
    return page
  },

  'admin/getExemptionDetail': ([id], token) => {
    isAdmin(token)
    const e = db.exemptions.find(x => x.id === id)
    if (!e) bad('NOT_FOUND', '申请不存在')
    const out = clone(e)
    out.attachments = out.attachments.map(a => ({
      ...a,
      url: a.kind === 'image' ? PLACEHOLDER_IMG : 'about:blank',
    }))
    return out
  },

  'admin/reviewExemption': ([input], token) => {
    const acc = isAdmin(token)
    const e = db.exemptions.find(x => x.id === input.id)
    if (!e) bad('NOT_FOUND', '申请不存在')
    if (Number(e.version) !== Number(input.version)) bad('CONFLICT', '申请已被他人处理，请刷新后重试')
    if (!input.reason || !String(input.reason).trim()) bad('INVALID_ARGUMENT', '审核意见必填')
    e.status = input.approve ? 'approved' : 'rejected'
    e.statusText = input.approve ? '已通过' : '已驳回'
    e.reviewReason = input.reason
    e.reviewerName = acc.username
    e.reviewedAt = iso(new Date())
    e.version++
    return clone(e)
  },

  // ══════════ student: 学生端查询 ══════════
  'fitness/getReports': (args, token) => {
    const acc = requireAccount(token)
    if (!acc.studentId) bad('FORBIDDEN', '该账号未绑定学生')
    const out = []
    for (const b of db.batches.filter(x => x.published)) {
      const rec = b.records.find(r => r.studentId === acc.studentId)
      if (rec) out.push({ ...clone(rec.report), batch: b.name })
    }
    return out
  },

  'fitness/getReport': ([reportId], token) => {
    const acc = requireAccount(token)
    for (const b of db.batches.filter(x => x.published)) {
      const rec = b.records.find(r => r.report.id === reportId)
      if (rec && rec.studentId === acc.studentId) return { ...clone(rec.report), batch: b.name }
    }
    bad('NOT_FOUND', '成绩不存在或尚未发布')
  },

  // 学生查「自己的」成绩分页（真实后端 pages.reports(studentId, query)）
  'fitness/getReportPage': ([query], token) => {
    const acc = requireAccount(token)
    if (!acc.studentId) bad('FORBIDDEN', '该账号未绑定学生')
    const list = []
    for (const b of db.batches.filter(x => x.published)) {
      for (const r of b.records) {
        if (r.studentId !== acc.studentId) continue
        list.push({ ...r.report, batch: b.name })
      }
    }
    list.sort((a, c) => String(c.date).localeCompare(String(a.date)))
    return pageOf(list, query)
  },

  'fitness/getMyAnalysis': ([reportId], token) => {
    const acc = requireAccount(token)
    // 真实后端 uuid(args[0])，缺参数直接 INVALID_ARGUMENT
    if (!reportId || typeof reportId !== 'string') bad('INVALID_ARGUMENT', '缺少 reportId')
    return mockAnalysis(acc, reportId)
  },

  'fitness/getMyAdvice': ([reportId], token) => {
    const acc = requireAccount(token)
    if (!reportId || typeof reportId !== 'string') bad('INVALID_ARGUMENT', '缺少 reportId')
    return mockAdvice(acc, reportId)
  },
  // 建议状态：真后端返回 AdviceEnvelope（包一层 status/时间戳），页面靠它决定显示什么
  'fitness/getAdviceStatus': ([reportId], token) => {
    const acc = requireAccount(token)
    if (!reportId || typeof reportId !== 'string') bad('INVALID_ARGUMENT', '缺少 reportId')
    const found = entryOf(reportId, acc)
    if (!found) bad('NOT_FOUND', '成绩不存在或尚未发布')
    const advice = found.entry.advice || null
    return {
      status: (advice && advice.status) || 'ready',
      expectedAt: null,
      generatedAt: found.report.updatedAt || null,
      reportDate: found.report.date,
      academicYear: found.report.academicYear,
      advice,
    }
  },

  // 同伴对比：真后端按同年级/本班聚合，只给汇总值，不暴露同学身份。
  // mock 没有班级同学的成绩样本，用真实数据池里同名项目的均值当对照。
  'fitness/getMyComparison': ([reportId, scope = 'grade', historyPage = 1], token) => {
    const acc = requireAccount(token)
    if (!reportId || typeof reportId !== 'string') bad('INVALID_ARGUMENT', '缺少 reportId')
    if (scope !== 'grade' && scope !== 'class') bad('INVALID_ARGUMENT', '请选择同年级或本班对比')
    const found = entryOf(reportId, acc)
    if (!found) bad('NOT_FOUND', '成绩不存在或尚未发布')
    const { entry, report } = found
    const analysis = entry.analysis || {}
    const itemNameToCode = {
      肺活量: 'vital', '50米跑': 'sprint', 坐位体前屈: 'reach', 立定跳远: 'jump',
      引体向上: 'pullup', 仰卧起坐: 'situp', '800米跑': 'run800', '1000米跑': 'run1000',
    }
    // 真实数据池里每个项目的分数，用来算「同龄人平均」
    const poolByItem = new Map()
    for (const other of pool) {
      for (const it of (other.analysis?.items || [])) {
        if (it.score === null || it.score === undefined) continue
        if (!poolByItem.has(it.name)) poolByItem.set(it.name, [])
        poolByItem.get(it.name).push(Number(it.score))
      }
    }
    // 自己这一份：优先用报告里的单项，缺失再退回分析里的 items
    const mineItems = []
    for (const it of (report.items || [])) {
      if (it.score === null || it.score === undefined) continue
      mineItems.push({ name: it.name, score: Number(it.score) })
    }
    if (!mineItems.length) {
      for (const it of (analysis.items || [])) {
        if (it.score === null || it.score === undefined) continue
        mineItems.push({ name: it.name, score: Number(it.score) })
      }
    }
    const items = mineItems.map(it => {
      const sample = poolByItem.get(it.name) || []
      const average = sample.length
        ? Math.round(sample.reduce((a, b) => a + b, 0) / sample.length * 10) / 10
        : null
      return {
        code: itemNameToCode[it.name] || it.name,
        name: it.name,
        mine: it.score,
        average,
        sampleSize: sample.length,
      }
    })
    const scored = (analysis.items || []).filter(i => i.score !== null && i.score !== undefined)
    const overall = scored.length
      ? Math.round(scored.reduce((a, b) => a + Number(b.score), 0) / scored.length * 10) / 10
      : null
    const history = analysis.history || []
    return {
      date: report.date,
      grade: report.grade,
      history,
      historyPage: Number(historyPage) || 1,
      historyTotal: history.length,
      itemTrends: analysis.itemTrends || [],
      scope,
      label: scope === 'class' ? '本班' : '同年级',
      sampleSize: pool.length,
      minimumSample: 5,
      average: overall,
      mine: report.totalScore,
      note: '对照数据来自本地样例数据的总体均值，仅用于界面联调。',
      items,
      grades: [
        { name: '优秀', count: 0 },
        { name: '良好', count: 0 },
        { name: '及格', count: 0 },
        { name: '不及格', count: 0 },
      ],
    }
  },
}

// 占位图（1x1 透明 PNG），避免管理端图片预览报错
const PLACEHOLDER_IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

// ───────────────────────────── 分析与建议（简版） ─────────────────────────────
function currentReport(acc) {
  if (!acc.studentId) return null
  for (const b of db.batches.filter(x => x.published)) {
    const rec = b.records.find(r => r.studentId === acc.studentId)
    if (rec) return rec.report
  }
  return null
}

/** 找到某条报告对应的真实引擎记录 */
function entryOf(reportId, acc) {
  for (const b of db.batches) {
    const rec = b.records.find(r => r.report.id === reportId)
    if (rec) {
      const entry = byReportId.get(rec.report.id)
      if (entry) return { entry, report: rec.report, batch: b }
    }
  }
  // 没给 reportId：取该学生最新一条
  if (acc && acc.studentId) {
    const rep = currentReport(acc)
    if (rep) {
      const entry = byReportId.get(rep.id)
      if (entry) return { entry, report: rep, batch: null }
    }
  }
  return null
}

/** 数据分析：直接返回 analysis 引擎的产出 */
function mockAnalysis(acc, reportId) {
  const found = entryOf(reportId, acc)
  if (!found) return null
  const { entry, report, batch } = found
  const a = { ...entry.analysis }
  // 总分/等级/日期用成绩页的口径，保证两个页面看到的是同一份
  a.totalScore = report.totalScore
  a.grade = report.grade
  a.date = report.date
  if (batch) a.batch = batch.name
  return a
}

/** 运动建议：直接返回 analysis 引擎的四周计划 */
function mockAdvice(acc, reportId) {
  const found = entryOf(reportId, acc)
  if (!found) return null
  return found.entry.advice
}

function avg(items) {
  const v = items.filter(i => i.score !== null)
  return v.length ? Math.round(v.reduce((a, b) => a + b.score, 0) / v.length) : null
}

// ───────────────────────────── HTTP ─────────────────────────────
// 数据初始化：可以反复调用（测试套件之间互相污染时用来重置）
function bootstrapData() {
  db.accounts = []
  db.students = []
  db.sessions = []
  db.bookings = []
  db.batches = []
  db.rounds = []
  db.exemptions = []
  db.revisions = {}
  db.importTokens.clear()
  db.tokens.clear()
  delete db.adminContact
  db.impersonations = new Map()
  byReportId.clear()

  loadReal()          // 内部有 loaded 标记，只会真正读一次文件
  seed()

  // 小程序端需要的接口（预约/免测/身份绑定/代入）
  mountExtra(handlers, {
    db, uid, iso, ymd, clone, bad, accountFrom, requireAccount, requireRole,
    isAdmin, isSuper, studentView, bookingView, pageOf, mkExempt, DAY, HOUR,
  })
}

bootstrapData()

const server = http.createServer(async (req, res) => {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type,authorization',
    'access-control-allow-methods': 'POST,OPTIONS',
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors)
    return res.end()
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ success: false, error: { code: 'METHOD_NOT_ALLOWED', message: '只接受 POST' } }))
  }

  const name = (req.url || '/').replace(/^\//, '').split('?')[0]
  let body = ''
  for await (const chunk of req) body += chunk

  let payload
  try {
    payload = JSON.parse(body || '{}')
  } catch {
    res.writeHead(400, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ success: false, error: { code: 'INVALID_JSON', message: '请求体不是合法 JSON' } }))
  }

  const action = payload.action
  const args = Array.isArray(payload.args) ? payload.args : []
  // 新版权小程序客户端把令牌放在请求体 accessToken 里（云端函数就是这么收的），
  // Web 端仍用 Authorization 头。两种都要认，否则小程序请求全被判未登录。
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '') ||
    String(payload.accessToken || '')

  // 测试专用：重置内存数据（各测试套件开跑前调一次，避免互相污染）
  if (name === '_mock' && action === 'reset') {
    bootstrapData()
    console.log('  [reset] 数据已重置')
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ success: true, data: { reset: true } }))
  }

  const key = `${name}/${action}`

  // ── 身份代入 ──
  // 真实后端在 dispatch 里读 envelope 的 impersonationId：
  // 校验超管身份后，用被代入账号的身份执行后续 action。
  // mock 一开始只存了记录没生效，导致「超管切学生视图」测不出来。
  let effectiveToken = token
  if (payload.impersonationId) {
    const AUTH_OPS = ['auth/login', 'auth/refresh', 'auth/logout',
                      'auth/startImpersonation', 'auth/endImpersonation']
    const fail = (code, message) => {
      res.writeHead(200, { ...cors, 'content-type': 'application/json' })
      res.end(JSON.stringify({ success: false, error: { code, message } }))
    }
    if (AUTH_OPS.includes(key)) {
      return fail('INVALID_ARGUMENT', '身份操作不能携带代入上下文')
    }
    const imp = db.impersonations && db.impersonations.get(String(payload.impersonationId))
    if (!imp || imp.expiresAt <= Date.now()) {
      return fail('UNAUTHENTICATED', '代入上下文已失效')
    }
    const owner = accountFrom(token)
    if (!owner || owner.id !== imp.ownerId) {
      return fail('FORBIDDEN', '不能使用他人的代入上下文')
    }
    // 造一个临时令牌，让所有 handler 自然以被代入者身份执行
    const synthetic = 'imp:' + imp.id
    db.tokens.set(synthetic, { accountId: imp.targetId, exp: imp.expiresAt })
    effectiveToken = synthetic
  }

  const handler = handlers[key]

  console.log(`  ${key} ${JSON.stringify(args).slice(0, 120)}`)

  if (!handler) {
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({
      success: false,
      error: { code: 'NOT_IMPLEMENTED', message: `mock 还没实现 ${key}` },
    }))
  }

  try {
    const data = await handler(args, effectiveToken)
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    res.end(JSON.stringify({ success: true, data }))
  } catch (err) {
    if (!(err instanceof Fail)) console.error('  mock 内部错误', err)
    // 真实后端（cloudfunctions/backend/runtime.ts 的 http()）永远返回 200，
    // 错误码放在 body 的 error.code 里。mock 必须一致 —— 否则前端会走
    // cloud-client 的「response.status === 401 → 服务暂不可用」兜底分支，
    // 用户看不到真正的失败原因。
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    res.end(JSON.stringify({
      success: false,
      error: { code: err.code || 'INTERNAL_ERROR', message: err.message || 'mock 内部错误' },
    }))
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log('')
  console.log('  mock 云函数已启动')
  console.log(`  地址: http://127.0.0.1:${PORT}`)
  console.log('')
  console.log('  测试账号:')
  console.log('    admin    / admin123     管理员')
  console.log('    super    / super123     超级管理员')
  console.log('    staff    / staff123     现场签到员')
  console.log('    student  / student123   学生（小程序用）')
  console.log('    disabled / disabled123  已停用（用来测拒绝）')
  console.log('')
  console.log('  数据: 40 学生 / 4 学院 / 6 场次 / 60+ 预约 / 2 成绩批次 / 5 免测申请')
  console.log('')
})