// 小程序端需要的接口补丁：appointment / exempt / auth 扩展
// 作为 mock server 的 handlers 追加进去，保持单一数据源。

import http from 'node:http'

// 说明：本文件不是独立服务，只导出函数，由 server.mjs 在构建 handlers 时合并。
export function mountExtra(handlers, ctx) {
  const { db, uid, iso, ymd, clone, bad, accountFrom, requireAccount, requireRole,
          isAdmin, isSuper, studentView, bookingView, pageOf, mkExempt, DAY, HOUR } = ctx

  // 场次 → 小程序 TestSlot
  const slotView = s => {
    const booked = db.bookings.filter(b => b.sessionId === s.id && b.status !== 'cancelled').length
    const remaining = Math.max(0, s.capacity - booked)
    const state = s.state === 'paused' ? 'paused' : s.state === 'closed' ? 'closed' : remaining <= 0 ? 'full' : 'open'
    return {
      id: s.id,
      startAt: `${s.date}T${s.startTime}:00+08:00`,
      endAt: `${s.date}T${s.endTime}:00+08:00`,
      cancelUntil: `${s.cancelUntil || s.date}T23:59:00+08:00`,
      roundId: s.roundId || db.rounds[0]?.id,
      date: s.date,
      time: `${s.startTime}-${s.endTime}`,
      location: s.location,
      remaining,
      capacity: s.capacity,
      status: state,
      statusText: { open: '可预约', full: '已满', closed: '已结束', paused: '已暂停' }[state],
      bookingDeadline: `${s.bookingDeadline || s.date}T23:59:00+08:00`,
      checkInDeadline: `${s.checkInDeadline || s.date}T23:59:00+08:00`,
    }
  }

  // 预约记录 → 小程序 Booking
  const studentBookingView = b => {
    const s = db.sessions.find(x => x.id === b.sessionId)
    const st = db.students.find(x => x.id === b.studentId)
    const active = ['reserved', 'checked_in'].includes(b.status)
    return {
      id: b.id,
      slotId: b.sessionId,
      roundName: db.rounds.find(r => r.id === s?.roundId)?.name || '本学年体测',
      date: s?.date || '',
      time: s ? `${s.startTime}-${s.endTime}` : '',
      location: s?.location || '',
      status: b.status,
      statusText: {
        reserved: '已预约', checked_in: '已签到', entered: '已入场',
        completed: '已完成', cancelled: '已取消', absent: '缺考', withdrawn: '已退约',
      }[b.status] || b.status,
      credential: st?.studentNo || '',
      notice: b.status === 'reserved' ? '请按场次时间到现场签到' : '',
      actions: {
        cancel: b.status === 'reserved',
        reschedule: b.status === 'reserved',
        abandon: b.status === 'reserved',
      },
    }
  }

  const needStudent = token => {
    const acc = requireAccount(token)
    if (!acc.studentId) bad('FORBIDDEN', '该账号未绑定学生')
    return acc
  }

  Object.assign(handlers, {
    // ══════════ 预约（学生端）══════════
    'appointment/getSlots': (args, token) => {
      requireAccount(token)
      return db.sessions
        .filter(s => s.state !== 'closed' || true)
        .sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime))
        .map(slotView)
    },

    'appointment/getSlot': ([id], token) => {
      requireAccount(token)
      const s = db.sessions.find(x => x.id === id)
      if (!s) bad('NOT_FOUND', '场次不存在')
      return slotView(s)
    },

    'appointment/getBookings': ([query], token) => {
      const acc = needStudent(token)
      let list = db.bookings.filter(b => b.studentId === acc.studentId)
      if (query?.status === 'active') list = list.filter(b => ['reserved', 'checked_in'].includes(b.status))
      if (query?.slotId) list = list.filter(b => b.sessionId === query.slotId)
      return list.map(studentBookingView)
    },

    'appointment/getBooking': ([id], token) => {
      const acc = needStudent(token)
      const b = db.bookings.find(x => x.id === id && x.studentId === acc.studentId)
      if (!b) bad('NOT_FOUND', '预约不存在')
      return studentBookingView(b)
    },

    'appointment/createBooking': ([input], token) => {
      const acc = needStudent(token)
      const s = db.sessions.find(x => x.id === input?.slotId)
      if (!s) bad('NOT_FOUND', '场次不存在')
      if (s.state !== 'open') bad('CONFLICT', '该场次当前不可预约')
      const booked = db.bookings.filter(b => b.sessionId === s.id && b.status !== 'cancelled').length
      if (booked >= s.capacity) bad('CONFLICT', '该场次已约满')
      const existing = db.bookings.find(
        b => b.studentId === acc.studentId && b.sessionId === s.id && b.status === 'reserved')
      if (existing) bad('CONFLICT', '你已经预约过这个场次')
      const b = {
        id: uid(), sessionId: s.id, studentId: acc.studentId,
        status: 'reserved', version: 1,
      }
      db.bookings.push(b)
      s.booked++
      return studentBookingView(b)
    },

    'appointment/cancelBooking': ([id], token) => {
      const acc = needStudent(token)
      const b = db.bookings.find(x => x.id === id && x.studentId === acc.studentId)
      if (!b) bad('NOT_FOUND', '预约不存在')
      if (b.status !== 'reserved') bad('CONFLICT', '当前状态不能取消')
      b.status = 'cancelled'
      b.version++
      return studentBookingView(b)
    },

    'appointment/rescheduleBooking': ([input], token) => {
      const acc = needStudent(token)
      const b = db.bookings.find(x => x.id === input?.bookingId && x.studentId === acc.studentId)
      if (!b) bad('NOT_FOUND', '预约不存在')
      const s = db.sessions.find(x => x.id === input?.slotId)
      if (!s) bad('NOT_FOUND', '目标场次不存在')
      if (s.state !== 'open') bad('CONFLICT', '目标场次当前不可预约')
      b.sessionId = s.id
      b.version++
      return studentBookingView(b)
    },

    'appointment/abandonBooking': ([id], token) => {
      const acc = needStudent(token)
      const b = db.bookings.find(x => x.id === id && x.studentId === acc.studentId)
      if (!b) bad('NOT_FOUND', '预约不存在')
      b.status = 'withdrawn'
      b.version++
      return studentBookingView(b)
    },

    // ══════════ 免测（学生端）══════════
    'appointment/getExemptRounds': (args, token) => {
      const acc = needStudent(token)
      return db.rounds.map(r => {
        const hasReport = db.batches.some(b =>
          b.published && b.records.some(x => x.studentId === acc.studentId))
        const mine = db.exemptions.find(e => e.studentId === acc.studentId && e.roundId === r.id)
        return {
          roundId: r.id,
          roundName: r.name,
          academicYear: r.academicYear,
          sequence: r.sequence,
          grade: db.students.find(s => s.id === acc.studentId)?.collegeYear || 1,
          hasReport,
          existingStatus: mine ? mine.status : null,
        }
      })
    },

    'appointment/getMyExemptions': (args, token) => {
      const acc = needStudent(token)
      return db.exemptions
        .filter(e => e.studentId === acc.studentId)
        .map(e => clone(e))
    },

    'appointment/submitExemption': ([input], token) => {
      const acc = needStudent(token)
      const st = db.students.find(s => s.id === acc.studentId)
      const round = db.rounds.find(r => r.id === input?.roundId)
      if (!round) bad('NOT_FOUND', '轮次不存在')
      if (!input?.reasonText || !String(input.reasonText).trim()) bad('INVALID_ARGUMENT', '请填写申请说明')
      if (!input?.attachments?.length) bad('INVALID_ARGUMENT', '请上传证明材料')
      if (db.exemptions.some(e => e.studentId === st.id && e.roundId === round.id
        && ['pending', 'approved'].includes(e.status))) {
        bad('CONFLICT', '该轮次已有申请')
      }
      const app = {
        id: uid(),
        studentId: st.id, studentNo: st.studentNo, studentName: st.name,
        college: st.college, className: st.className,
        roundId: round.id, roundName: round.name, academicYear: round.academicYear,
        reasonCode: input.reasonCode || 'other',
        reasonText: String(input.reasonText),
        status: 'pending', statusText: '待审核',
        reviewReason: '', reviewerName: '', reviewedAt: null,
        submittedAt: iso(new Date()), version: 1,
        attachments: (input.attachments || []).map(a => ({
          id: uid(),
          fileName: a.fileName || '材料.pdf',
          mime: a.mime || 'application/pdf',
          sizeBytes: a.sizeBytes || 100000,
          kind: String(a.mime || '').startsWith('image') ? 'image' : 'pdf',
        })),
      }
      db.exemptions.unshift(app)
      return clone(app)
    },

    'appointment/withdrawExemption': ([input], token) => {
      const acc = needStudent(token)
      const e = db.exemptions.find(x => x.id === input?.id && x.studentId === acc.studentId)
      if (!e) bad('NOT_FOUND', '申请不存在')
      if (e.status !== 'pending') bad('CONFLICT', '只能撤回待审核的申请')
      if (Number(e.version) !== Number(input.version)) bad('CONFLICT', '申请已被处理，请刷新')
      e.status = 'withdrawn'
      e.statusText = '已撤回'
      e.version++
      return clone(e)
    },


    // ══════════ 签到员也能调的查询（真实代码 checkin 组复用 admin.dispatch）══════════
    'checkin/getSessions': (args, token) => {
      requireRole(token, ['checkin_staff', 'administrator', 'super_administrator'])
      return db.sessions.map(clone)
    },

    'checkin/getBookingPage': ([query], token) => {
      requireRole(token, ['checkin_staff', 'administrator', 'super_administrator'])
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
      return page
    },


    // ══════════ 之前漏掉的几个 ══════════
    'admin/getSessionOptionPage': ([query], token) => {
      requireRole(token, ['checkin_staff', 'administrator', 'super_administrator'])
      return pageOf(db.sessions.map(s => ({
        id: s.id, title: s.title, date: s.date,
        time: `${s.startTime}-${s.endTime}`, location: s.location,
        state: s.state,
      })), query)
    },

    'admin/getWorkbenchPage': ([query], token) => {
      requireRole(token, ['checkin_staff', 'administrator', 'super_administrator'])
      let list = db.bookings.filter(b => ['reserved', 'checked_in'].includes(b.status))
      if (query?.sessionId) list = list.filter(b => b.sessionId === query.sessionId)
      if (query?.search) {
        const q = String(query.search).trim()
        list = list.filter(b => {
          const st = db.students.find(s => s.id === b.studentId)
          return st.name.includes(q) || st.studentNo.includes(q)
        })
      }
      return pageOf(list.map(bookingView), query)
    },

    'admin/cleanupExpired': ([input], token) => {
      isAdmin(token)
      const limit = Number(input?.limit) || 100
      return { importJobs: 0, importRows: 0, idempotencyRequests: Math.min(limit, 3) }
    },

    'admin/setAdminContact': ([input], token) => {
      isAdmin(token)
      if (!input || typeof input !== 'object') bad('INVALID_ARGUMENT', '参数格式不对')
      db.adminContact = { ...(db.adminContact || {}), ...input }
      return db.adminContact
    },

    'appointment/getBookingPage': ([query], token) => {
      const acc = requireAccount(token)
      if (!acc.studentId) bad('FORBIDDEN', '该账号未绑定学生')
      const list = db.bookings.filter(b => b.studentId === acc.studentId)
      return pageOf(list.map(studentBookingView), query)
    },

    // 学生端选场次：除了分页数据，还要 calendar / months / date / booking
    // （真实后端 browseSlots 返回这些，页面靠它们渲染日历和月份切换）
    'appointment/getSlotBrowser': ([query], token) => {
      const acc = requireAccount(token)
      const all = db.sessions.map(slotView)
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
      const dates = [...new Set(all.map(s => s.date))].sort()
      const calendar = all.map(s => ({ date: s.date, status: s.status, remaining: s.remaining }))
      const months = dates.length
        ? { first: dates[0].slice(0, 7), last: dates[dates.length - 1].slice(0, 7) }
        : {}
      let list = all
      if (query?.month) list = list.filter(s => s.date.startsWith(query.month))
      if (query?.date) list = list.filter(s => s.date === query.date)
      const page = pageOf(list, query)
      page.calendar = calendar
      page.months = months
      page.date = page.items[0]?.date || dates[0] || ''
      const active = acc.studentId
        ? db.bookings.find(b => b.studentId === acc.studentId
            && ['reserved', 'checked_in'].includes(b.status))
        : null
      page.booking = active ? studentBookingView(active) : null
      page.bookingId = active ? active.id : ''
      return page
    },

    // ══════════ 身份 ══════════
    'auth/bindStudent': ([input], token) => {
      const acc = requireAccount(token)
      if (acc.studentId) bad('CONFLICT', '该账号已绑定学生')
      const st = db.students.find(s =>
        s.studentNo === String(input?.studentNo || '').trim() && s.name === String(input?.name || '').trim())
      if (!st) bad('NOT_FOUND', '学号与姓名不匹配')
      acc.studentId = st.id
      acc.version++
      return studentView(st)
    },

    'auth/getAdminContact': (args, token) => {
      // 真实后端在 dispatch 里对非 public 的 action 先 resolve 令牌，
      // 所以这个接口必须登录才能取。这里补上，避免 mock 放行造成假阴性。
      requireAccount(token)
      return {
        name: '体测中心 · 王老师',
        phone: '0833-2270000',
        wechat: 'lsnutice',
        email: 'tice@example.edu.cn',
        office: '体育学院办公楼 203',
        hours: '工作日 8:30-11:30 / 14:30-17:00',
      }
    },

    'auth/startImpersonation': ([accountId], token) => {
      const owner = isSuper(token)
      const target = db.accounts.find(a => a.id === accountId)
      if (!target) bad('NOT_FOUND', '账号不存在')
      db.impersonations = db.impersonations || new Map()
      // 顺手清掉过期的
      for (const [k, v] of db.impersonations) {
        if (v.expiresAt <= Date.now()) db.impersonations.delete(k)
      }
      const rec = {
        id: uid(),
        ownerId: owner.id,
        targetId: target.id,
        expiresAt: Date.now() + HOUR(),
      }
      db.impersonations.set(rec.id, rec)
      return {
        id: rec.id,
        username: target.username,
        roles: target.roles,
        student: !!target.studentId,
        expiresAt: rec.expiresAt,
      }
    },

    'auth/endImpersonation': ([id], token) => {
      requireAccount(token)
      if (db.impersonations) db.impersonations.delete(String(id || ''))
      return null
    },
  })

  // 学生端成绩：保证 seed 里第一个学生（student 账号绑定的那个）有已发布成绩
  const ensureStudentReport = () => {
    const acc = db.accounts.find(a => a.username === 'student')
    if (!acc?.studentId) return
    const has = db.batches.some(b => b.published && b.records.some(r => r.studentId === acc.studentId))
    if (has) return
    const st = db.students.find(s => s.id === acc.studentId)
    // 复用 server.mjs 的 makeReport 不方便，这里直接造一份最小报告
    const items = [
      ['height', '身高', 'cm', 163, null, 'measured', '已测量'],
      ['weight', '体重', 'kg', 43.8, null, 'measured', '已测量'],
      ['vital', '肺活量', 'mL', 3168, 85, 'measured', '已测量'],
      ['sprint', '50米跑', '秒', 8.89, 74, 'measured', '已测量'],
      ['situp', '仰卧起坐', '次', 41, 74, 'measured', '已测量'],
      ['jump', '立定跳远', 'cm', 184, 80, 'measured', '已测量'],
      ['reach', '坐位体前屈', 'cm', 21.3, 85, 'measured', '已测量'],
      ['run800', '800米跑', '秒', 320, 62, 'measured', '已测量'],
    ].map(([id, name, unit, value, score, status, statusText]) =>
      ({ id, name, unit, value, score, status, statusText }))
    const scored = items.filter(i => i.score !== null)
    const total = Math.round(scored.reduce((a, c) => a + c.score, 0) / scored.length * 10) / 10
    db.batches[0].records.push({
      studentId: st.id,
      report: {
        id: uid(), source: 'import', scoringVersion: '2014-standard',
        sex: st.sex, collegeYear: st.collegeYear,
        academicYear: db.batches[0].academicYear,
        batch: db.batches[0].name, date: db.batches[0].date,
        totalScore: total,
        grade: total >= 90 ? '优秀' : total >= 80 ? '良好' : total >= 60 ? '及格' : '不及格',
        updatedAt: iso(new Date()), items,
      },
    })
  }
  ensureStudentReport()
}