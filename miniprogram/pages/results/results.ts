import {studentQueryService} from '../../services/student-query.service'
import { loadResource, invalidateResource } from '../../utils/resource'
import type { FitnessReport } from '../../models/fitness'
import { resultService } from '../../services/result.service'
import { syncTabBar, routes } from '../../utils/navigation'
/* ===== 预览开关：true = 绕过登录用 Mock；看完改成 false ===== */
const PREVIEW = true
// 'pass' / 'fail' / 'excellent'（数据来自引擎真实产出）
const PREVIEW_SAMPLE = 'pass'

const PREVIEW_MOCK: FitnessReport = {
  id: 'preview-' + PREVIEW_SAMPLE, academicYear: '2025—2026', batch: '第二学期',
  date: '2026-05-30', totalScore: 65.4, grade: '及格',
  updatedAt: '2026-12-01 19:10', sex: 'female', collegeYear: 2,
  baseline: {
    medians: { height: 162, weight: 47, bmi: 17.9, vital: 4151.5, sprint: 8.9, reach: 18, jump: 175, situp: 38, run800: 265 },
    ranks: { class: 38, grade: 45, school: 52 },
    delta: -1.8,
  },
  items: [
    { id: 'height', name: '身高', value: 163, unit: 'cm', score: null, status: 'measured', statusText: '已测量' },
    { id: 'weight', name: '体重', value: 43.8, unit: 'kg', score: null, status: 'measured', statusText: '已测量' },
    { id: 'bmi', name: '体重指数 BMI', value: 16.5, unit: 'kg/m²', score: 80, status: 'measured', statusText: '已测量' },
    { id: 'vital', name: '肺活量', value: 3168, unit: 'mL', score: 85, status: 'measured', statusText: '已测量' },
    { id: 'sprint', name: '50 米跑', value: 8.89, unit: '秒', score: 74, status: 'measured', statusText: '已测量' },
    { id: 'reach', name: '坐位体前屈', value: 21.3, unit: 'cm', score: 85, status: 'measured', statusText: '已测量' },
    { id: 'jump', name: '立定跳远', value: 184, unit: 'cm', score: 80, status: 'measured', statusText: '已测量' },
    { id: 'situp', name: '一分钟仰卧起坐', value: 41, unit: '次', score: 74, status: 'measured', statusText: '已测量' },
    { id: 'run800', name: '800 米跑', value: 320, unit: '分秒', score: 10, status: 'measured', statusText: '已测量' },
  ],
}

Component({
  data: { desiredReportId:'',pageVisible:true,page:1,total:0,pageSize:20,loading: true, error: '', recordPickerVisible: false, recordOptions: [] as {label:string;value:string}[], reports: [] as FitnessReport[], choices: [] as string[], selectedIndex: 0, selected: null as FitnessReport | null },
  methods: {
    onShow() { this.setData({pageVisible:true});syncTabBar(this); void this.refresh() },
    onHide() { this.setData({pageVisible:false});invalidateResource(this);this.closeRecordPicker() },
    onUnload() { this.setData({pageVisible:false});invalidateResource(this) },
    goAnalysis() {
      const id = this.data.selected ? this.data.selected.id : ''
      if (!id) return
      wx.navigateTo({ url: routes.analysis + '?reportId=' + encodeURIComponent(id) })
    },
    goAdvice() {
      const id = this.data.selected ? this.data.selected.id : ''
      if (!id) return
      wx.navigateTo({ url: routes.advice + '?reportId=' + encodeURIComponent(id) })
    },
    openRecordPicker() { this.setData({recordPickerVisible:true}) },
    closeRecordPicker() { this.setData({recordPickerVisible:false}) },
    confirmRecord(event:WechatMiniprogram.CustomEvent<{value:string[]}>) {
      const index=this.data.reports.findIndex(report=>report.id===event.detail.value[0])
      if(index>=0) this.selectReport({detail:{value:String(index)}} as WechatMiniprogram.CustomEvent<{value:string}>)
      this.closeRecordPicker()
    },
    async refresh() {
      if (PREVIEW) {
        this.setData({
          loading: false, error: '',
          reports: [PREVIEW_MOCK], total: 1, selectedIndex: 0,
          selected: PREVIEW_MOCK, desiredReportId: PREVIEW_MOCK.id,
          recordOptions: [{ label: '2025—2026 · 第二学期', value: PREVIEW_MOCK.id }],
          choices: ['2025—2026 · 第二学期'],
        })
        return
      }
      await loadResource(this,async()=>{
        const result=await studentQueryService.reports(this.data.page)
        const index=Math.max(0,result.items.findIndex(r=>r.id===(this.data.desiredReportId||this.data.selected?.id)))
        const selected=this.data.pageVisible&&result.items[index]?await resultService.getReport(result.items[index].id):null
        return {result,index,selected}
      },value=>this.setData(value),({result,index,selected})=>({reports:result.items,total:result.total,selectedIndex:index,selected,desiredReportId:selected?.id||'',recordOptions:result.items.map(r=>({label:r.academicYear+' · '+r.batch,value:r.id})),choices:result.items.map(r=>r.academicYear+' · '+r.batch)}))
    },
    previous(){if(!this.data.loading&&this.data.page>1){this.setData({page:this.data.page-1,selected:null,desiredReportId:''});void this.refresh()}},
    next(){if(!this.data.loading&&this.data.page*20<this.data.total){this.setData({page:this.data.page+1,selected:null,desiredReportId:''});void this.refresh()}},
    async selectReport(event: WechatMiniprogram.CustomEvent<{value:string}>) {
      const selectedIndex = Number(event.detail.value)
      if (Number.isInteger(selectedIndex) && this.data.reports[selectedIndex]) {
        const id=this.data.reports[selectedIndex].id
        this.setData({desiredReportId:id})
        await loadResource(this,()=>resultService.getReport(id),value=>this.setData(value),selected=>({selectedIndex,selected,desiredReportId:id}))
      }
    },
  },
})

