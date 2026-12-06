// 把 analysis 引擎的真实产出接进 mock 后端
//
// 数据来源（我们自己的 Python 分析流水线，不是手写 mock）：
//   E:\C++\fitness\data\export\personal.json   3753 条：每人的「分析」+「建议」
//   E:\C++\fitness\data\analysis\analysis.json 3753 条：每人的「明细」（原始值 + 单项得分）
//
// 接法：
//   ① 每个 mock 学生固定分配一条真实记录（按学号哈希，保证刷新后不变）
//   ② 成绩页（getReports/getReport）用真实总分/等级/单项值
//   ③ 数据分析（getMyAnalysis）直接返回引擎的「分析」
//   ④ 运动建议（getMyAdvice）直接返回引擎的「建议」（含四周计划、动作、要点）
//
// 这样三个页面看的是同一个学生的同一份数据，不会互相矛盾。

import fs from 'node:fs'
import path from 'node:path'

const PERSONAL = process.env.ANALYSIS_PERSONAL
  || 'E:\\C++\\fitness\\data\\export\\personal.json'
const ANALYSIS = process.env.ANALYSIS_JSON
  || 'E:\\C++\\fitness\\data\\analysis\\analysis.json'
// 清洗后的宽表：分析阶段把身高体重折成了 BMI，这里补回来让成绩页完整
const CLEAN_WIDE = process.env.CLEAN_WIDE_JSON
  || 'E:\\C++\\fitness\\data\\clean\\clean_wide.json'

/** "学号|测试日期" -> { 身高, 体重 } */
const bodyMetrics = new Map()

/** 真实记录池 */
export const pool = []
/** reportId -> 真实记录 */
export const byReportId = new Map()

let loaded = false

/** 项目名 → 库里用的 id / 单位（跟 report_items.item_code 对齐） */
const ITEM_META = {
  '身高': { id: 'height', unit: 'cm' },
  '体重': { id: 'weight', unit: 'kg' },
  'BMI': { id: 'bmi', unit: '' },
  '肺活量': { id: 'vital', unit: 'mL' },
  '50米跑': { id: 'sprint', unit: '秒' },
  '立定跳远': { id: 'jump', unit: 'cm' },
  '坐位体前屈': { id: 'reach', unit: 'cm' },
  '一分钟仰卧起坐': { id: 'situp', unit: '次' },
  '仰卧起坐': { id: 'situp', unit: '次' },
  '引体向上': { id: 'pullup', unit: '次' },
  '800米跑': { id: 'run800', unit: '秒' },
  '1000米跑': { id: 'run1000', unit: '秒' },
}

export function load() {
  if (loaded) return { count: pool.length }

  if (!fs.existsSync(PERSONAL)) {
    console.warn(`  [!] 找不到真实分析数据: ${PERSONAL}`)
    console.warn('      小程序的数据分析/运动建议会退回内置 mock')
    loaded = true
    return { count: 0 }
  }

  const personal = JSON.parse(fs.readFileSync(PERSONAL, 'utf8'))
  const records = personal.records || {}

  // 明细（可选）
  let details = {}
  if (fs.existsSync(ANALYSIS)) {
    const analysis = JSON.parse(fs.readFileSync(ANALYSIS, 'utf8'))
    for (const s of analysis.students || []) {
      const key = `${s['学号']}|${s['测试日期']}`
      details[key] = s['明细'] || {}
    }
  }

  // 身高体重（成绩页要展示，分析阶段没有保留）
  if (fs.existsSync(CLEAN_WIDE)) {
    const wide = JSON.parse(fs.readFileSync(CLEAN_WIDE, 'utf8'))
    for (const st of wide.students || []) {
      bodyMetrics.set(`${st['学号']}|${st['测试日期']}`, {
        身高: st['身高'], 体重: st['体重'],
      })
    }
  }

  for (const [key, rec] of Object.entries(records)) {
    const a = rec['分析']
    const adv = rec['建议'] || {}
    if (!a) continue
    pool.push({
      key,
      date: a.date,
      batch: a.batch,
      analysis: a,
      advice: {
        // 引擎产出里没有 status，按「有没有训练方案」补上
        status: (adv.weeks && adv.weeks.length) ? 'ready' : 'incomplete',
        focus: adv.focus || [],
        shorts: adv.shorts || [],
        weaks: adv.weaks || [],
        weeks: adv.weeks || [],
        note: adv.note || '',
        disclaimer: adv.disclaimer || '',
      },
      detail: details[key] || {},
    })
  }

  // 排序保证分配稳定
  pool.sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))

  loaded = true
  console.log(`  真实分析数据已加载: ${pool.length} 条`)
  console.log(`    有训练方案 ${pool.filter(p => p.advice.weeks.length).length} 条`)
  console.log(`    无法评定   ${pool.filter(p => p.advice.status === 'incomplete').length} 条`)
  return { count: pool.length }
}

/** 按字符串稳定哈希取一条真实记录 */
export function pickFor(seed) {
  if (!pool.length) return null
  let h = 0
  const s = String(seed)
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0
  }
  return pool[h % pool.length]
}

/** 根据真实记录生成小程序/管理端用的 FitnessReport */
export function reportFor(student, entry, reportId, extra = {}) {
  const a = entry.analysis
  const body = bodyMetrics.get(entry.key) || {}
  const bodyItems = []
  if (body.身高 != null) {
    bodyItems.push({ id: 'height', name: '身高', unit: 'cm', value: body.身高, score: null, status: 'measured', statusText: '已测量' })
  }
  if (body.体重 != null) {
    bodyItems.push({ id: 'weight', name: '体重', unit: 'kg', value: body.体重, score: null, status: 'measured', statusText: '已测量' })
  }

  const items = bodyItems.concat((a.items || []).map(it => {
    const meta = ITEM_META[it.name] || { id: it.name, unit: '' }
    // 从明细里拿原始值；没有就退回 valueText 里的数字
    const raw = entry.detail?.[it.name]
    let value = raw?.value
    if (value === undefined || value === null) {
      const m = String(it.valueText || '').match(/-?\d+(\.\d+)?/)
      value = m ? Number(m[0]) : null
    }
    return {
      id: meta.id,
      name: it.name,
      unit: meta.unit,
      value,
      score: it.score,
      status: it.status,
      statusText: it.statusText,
    }
  }))

  return {
    id: reportId,
    source: 'import',
    scoringVersion: '2014-standard',
    sex: student.sex === 'female' ? 'female' : a.sex === '女' ? 'female' : 'male',
    collegeYear: student.collegeYear || a.collegeYear || null,
    academicYear: extra.academicYear || '2026—2027',
    batch: extra.batch || a.batch || '体测批次',
    date: extra.date || a.date,
    totalScore: a.totalScore,
    grade: a.grade,
    updatedAt: new Date().toISOString(),
    items,
  }
}