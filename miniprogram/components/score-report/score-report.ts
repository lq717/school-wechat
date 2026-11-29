import type { FitnessReport } from '../../models/fitness'
import { evaluateReport } from '../../domain/scoring'
import type { ScoreRow } from '../../domain/scoring'
Component({
  options: { multipleSlots: true },
  properties: { report: Object },
  data: { assessment: null as ReturnType<typeof evaluateReport> | null, selected: null as ScoreRow | null, selectedNote:'',popup: false, showCalculation: false },
  observers: {
    report(report: FitnessReport | null) {
      this.setData({ assessment: report && Array.isArray(report.items) ? evaluateReport(report) : null, popup: false, selected: null })
    },
  },
  methods: {
    showStandard(event: WechatMiniprogram.TouchEvent) {
      const selected = this.data.assessment?.rows.find(row => row.id === event.currentTarget.dataset.id)
      if (selected) this.setData({ selected,selectedNote:/^表\s*\d/.test(selected.reason)?'':selected.reason||'此项暂无可用评分', popup: true })
    },
    toggleCalculation() { this.setData({ showCalculation: !this.data.showCalculation }) },
    close() { this.setData({ popup: false }) },
  },
})
