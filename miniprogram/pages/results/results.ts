import {studentQueryService} from '../../services/student-query.service'
import { loadResource, invalidateResource } from '../../utils/resource'
import type { FitnessReport } from '../../models/fitness'
import { resultService } from '../../services/result.service'
import { syncTabBar, routes } from '../../utils/navigation'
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

