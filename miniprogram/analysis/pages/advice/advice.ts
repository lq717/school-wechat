import {adviceLogService,type WeekLog} from '../../../services/advice-log.service'
import { analysisService } from '../../../services/analysis.service'
import { loadResource, invalidateResource } from '../../../utils/resource'
import type { MyAdvice, PlanDay, PlanWeek, ShortItem, AdviceEnvelope } from '../../../models/analysis'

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
    reason: s.reason || '',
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
    summary: value.summary || '',
    priorities: [...shorts, ...weaks].slice(0, 3),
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

function formatTime(value: string | null) {
  if (!value) return ''
  const date = new Date(value)
  const parts = [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')]
  return parts.join('-') + ' ' + String(date.getHours()).padStart(2,'0') + ':' + String(date.getMinutes()).padStart(2,'0')
}

Component({
  data: {
    logTicket:0,logActive:true,logBusy:false,logLoading:false,logError:'',log:{completed:false,note:'',version:0} as WeekLog,
    loading: true,
    envelope: null as AdviceEnvelope | null,
    statusTitle: '',
    statusNote: '',
    expectedText: '',
    generatedText: '',
    expanded: [0] as number[],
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
      this.setData({logActive:false,logTicket:this.data.logTicket+1})
      invalidateResource(this)
    },
    async refresh() {
      await loadResource(
        this,
        () => analysisService.getAdviceStatus(this.data.reportId),
        (value) => this.setData(value),
        (envelope) => {
          const labels: Record<AdviceEnvelope['status'], [string, string]> = {
            disabled: ['建议暂未开放', '学校开放后，可在这里查看个人提升建议。'],
            waiting: ['建议待生成', '将按学校安排生成个人建议，请留意预计生成时间。'],
            queued: ['建议正在准备', '系统将根据本次成绩生成建议，请稍后查看。'],
            generating: ['建议正在生成', '可以先离开页面，稍后回来查看。'],
            ready: ['个人提升建议', '根据本次体测成绩制定'],
            failed: ['建议暂未生成', '系统将按任务策略重试，请稍后查看。'],
            stale: ['建议待更新', '成绩或建议配置已更新，正在准备新版建议。'],
            incomplete: ['请先补齐成绩', '本次成绩尚不完整，暂不能制定完整训练计划。'],
            exempt: ['本次为免测认定', '本次不提供普通训练方案。'],
          }
          const value = envelope.status === 'ready' ? envelope.advice : null
          return {envelope, statusTitle: labels[envelope.status][0], statusNote: labels[envelope.status][1],
            expectedText: formatTime(envelope.expectedAt), generatedText: formatTime(envelope.generatedAt),
            view: value ? presentAdvice(value) : null, weekData: value?.weeks || [], expanded: [0],
            empty: false, noData: false}
        },
      )
      await this.loadWeekLog()
    },
    async loadWeekLog(){
      const reportId=this.data.reportId,week=(this.data.view?.activeWeek||0)+1,planId=this.data.envelope?.planId
      if(!planId)return
      const ticket=this.data.logTicket+1;this.setData({logTicket:ticket,logLoading:true,logError:''})
      try{const log=await adviceLogService.get(reportId,week);if(this.data.logActive&&this.data.logTicket===ticket&&this.data.reportId===reportId&&this.data.envelope?.planId===planId&&(this.data.view?.activeWeek||0)+1===week)this.setData({log,logLoading:false})}
      catch(e){if(this.data.logActive&&this.data.logTicket===ticket)this.setData({logLoading:false,logError:e instanceof Error?e.message:'执行记录读取失败'})}
    },
    changeCompleted(event:WechatMiniprogram.CustomEvent<{value:boolean}>){this.setData({'log.completed':event.detail.value})},
    changeLogNote(event:WechatMiniprogram.CustomEvent<{value:string}>){this.setData({'log.note':event.detail.value})},
    async saveWeekLog(){
      if(this.data.logBusy||this.data.logLoading||!this.data.envelope?.planId)return
      this.setData({logBusy:true,logError:''})
      try{await adviceLogService.save({...this.data.log,reportId:this.data.reportId,planId:this.data.envelope.planId,week:(this.data.view?.activeWeek||0)+1});await this.loadWeekLog();wx.showToast({title:'执行记录已保存',icon:'success'})}
      catch(e){this.setData({logError:e instanceof Error?e.message:'保存失败，请重试'})}
      finally{this.setData({logBusy:false})}
    },
    changeExpanded(event: WechatMiniprogram.CustomEvent<{value: number[]}>) {
      this.setData({expanded: event.detail.value})
    },
    /** 切换第几周 */
    switchWeek(event: WechatMiniprogram.CustomEvent<{ value: number }>) {
      const idx = Number(event.detail.value)
      const view = this.data.view
      if (!view || !this.data.weekData[idx]||this.data.logBusy) return
      this.setData({
        view: { ...view, ...pickWeek(this.data.weekData, idx) },
        expanded: [0],
      })
      void this.loadWeekLog()
    },
  },
})
