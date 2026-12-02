import { analysisService } from '../../../services/analysis.service'
import { loadResource, invalidateResource } from '../../../utils/resource'
import type { MyAdvice, PlanDay, PlanWeek, ShortItem } from '../../../models/analysis'

/** 严重程度 → 样式类 */
const SEV_CLASS: Record<string, string> = {
  重度: 'bad',
  中度: 'warn',
  轻度: 'muted',
}

/** 短板 / 待提升项 → 视图数据 */
function presentShort(list: ShortItem[]) {
  return list.map((s) => ({
    item: s.item,
    score: s.score,
    severity: s.severity,
    sevClass: SEV_CLASS[s.severity] || 'muted',
    // 群体平均分可能没有（样本不足），没有就不显示这一行
    peerText: s.peerAvg === null ? '' : String(s.peerAvg),
    gapText: s.peerAvg === null ? '' : (s.score >= s.peerAvg ? '高于群体平均' : '低于群体平均'),
  }))
}

/** 一天的训练 → 视图数据 */
function presentDay(day: PlanDay) {
  return {
    day: day.day,
    item: day.item,
    severity: day.severity,
    sevClass: SEV_CLASS[day.severity] || 'muted',
    minutes: day.minutes,
    actions: day.actions,
    tip: day.tip,
    note: day.note,
  }
}

/** 第 idx 周 → 视图数据 */
function pickWeek(weeks: PlanWeek[], idx: number) {
  const target = weeks[idx]
  if (!target) {
    return {
      activeWeek: 0,
      activeStage: '',
      activeNote: '',
      activeSetsAdd: 0,
      activeDays: [] as ReturnType<typeof presentDay>[],
    }
  }
  return {
    activeWeek: idx,
    activeStage: target.stage,
    activeNote: target.stageNote,
    activeSetsAdd: target.setsAdd,
    activeDays: target.days.map(presentDay),
  }
}

function presentAdvice(value: MyAdvice) {
  const weekData = value.weeks || []
  const weeks = weekData.map((w, i) => ({
    week: w.week,
    label: '第 ' + w.week + ' 周',
    // 缩成两个字塞进 tab
    short: i === 0 ? '适应' : i === 1 ? '加量' : i === 2 ? '强化' : '复测',
  }))
  const shorts = presentShort(value.shorts || [])
  const weaks = presentShort(value.weaks || [])

  return {
    focus: value.focus || [],
    hasFocus: (value.focus || []).length > 0,
    shorts,
    hasShorts: shorts.length > 0,
    weaks,
    hasWeaks: weaks.length > 0,
    weeks,
    hasPlan: weeks.length > 0,
    ...pickWeek(weekData, 0),
    note: value.note || '',
    disclaimer: value.disclaimer || '',
    // 没有短板也没有待提升项 = 各项都达标
    allGood: value.status === 'ready' && shorts.length === 0 && weaks.length === 0,
    incomplete: value.status === 'incomplete',
    exempt: value.status === 'exempt',
  }
}

Component({
  data: {
    loading: true,
    error: '',
    reportId: '',
    noData: false,
    empty: false,
    view: null as ReturnType<typeof presentAdvice> | null,
    /**
     * 原始周数据。
     * 切周时要用到 days，而 days 在 view 里被加工过，
     * 所以单独存一份原始结构（都是可 JSON 化的普通对象）。
     */
    weekData: [] as PlanWeek[],
  },
  methods: {
    onLoad(query: Record<string, string>) {
      this.setData({ reportId: query.reportId || '' })
      void this.refresh()
    },
    onUnload() {
      invalidateResource(this)
    },
    async refresh() {
      await loadResource(
        this,
        () => analysisService.getMyAdvice(this.data.reportId),
        (value) => this.setData(value),
        (value) => {
          if (!value) return { view: null, weekData: [], empty: false, noData: true }
          const presented = presentAdvice(value)
          return {
            view: presented,
            weekData: value.weeks || [],
            empty: false,
            noData: false,
          }
        },
      )
    },
    /** 切换第几周 */
    switchWeek(event: WechatMiniprogram.CustomEvent<{ value: number }>) {
      const idx = Number(event.detail.value)
      const view = this.data.view
      if (!view || !this.data.weekData[idx]) return
      this.setData({
        view: { ...view, ...pickWeek(this.data.weekData, idx) },
      })
    },
  },
})
