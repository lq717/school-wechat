import {archivesService} from '../../services/archives.service'
import {loadResource,invalidateResource} from '../../utils/resource'
import {navigate,routes} from '../../utils/navigation'
import {archiveItemLabels,archiveUnitLabels,archiveStatusLabels,type ArchiveRow} from '../../../shared/archives'
const display=(row:ArchiveRow)=>({...row,yearLabel:row.academic_year_start+'—'+(Number(row.academic_year_start)+1),dateLabel:String(row.test_date).slice(0,10),scoreLabel:row.total_score===null?'待核分':String(row.total_score)})
Component({
 data:{loading:true,error:'',id:'',year:'',page:1,total:0,pageSize:20,items:[] as ReturnType<typeof display>[],detail:null as ReturnType<typeof display>|null,metrics:[] as {id:string;name:string;value:string;score:string;status:string}[],showVersions:false,versionPage:1,versionTotal:0,versions:[] as ReturnType<typeof display>[]},
 methods:{
  onLoad(query:Record<string,string>){this.setData({id:query.id||''})},
  onShow(){void this.refresh()},onHide(){invalidateResource(this)},onUnload(){invalidateResource(this)},
  async refresh(){
   if(this.data.id)await loadResource(this,()=>archivesService.detail(this.data.id),v=>this.setData(v),row=>({detail:display(row),metrics:(row.payload?.items||[]).map(item=>({id:item.item_code,name:archiveItemLabels[item.item_code]||item.item_code,value:item.measured_value===null?'—':String(item.measured_value)+' '+(archiveUnitLabels[item.unit]||item.unit),score:item.score===null?'—':String(item.score),status:archiveStatusLabels[item.status]||item.status}))}))
   else await loadResource(this,()=>archivesService.page({page:this.data.page,pageSize:20,year:this.data.year}),v=>this.setData(v),value=>({items:value.items.map(display),total:value.total}))
  },
  inputYear(event:WechatMiniprogram.CustomEvent<{value:string}>){this.setData({year:event.detail.value})},
  query(){this.setData({page:1});void this.refresh()},
  open(event:WechatMiniprogram.TouchEvent){const id=event.currentTarget.dataset.id;if(typeof id==='string')navigate(routes.archives+'?id='+encodeURIComponent(id))},
  prev(){if(this.data.page>1&&!this.data.loading){this.setData({page:this.data.page-1});void this.refresh()}},
  next(){if(this.data.page*20<this.data.total&&!this.data.loading){this.setData({page:this.data.page+1});void this.refresh()}},
  versions(){this.setData({showVersions:!this.data.showVersions});if(this.data.showVersions)void this.loadVersions()},
  async loadVersions(){const row=this.data.detail;if(row)await loadResource(this,()=>archivesService.versions(row.report_id,this.data.versionPage),v=>this.setData(v),value=>({versions:value.items.map(display),versionTotal:value.total}))},
  versionPrev(){if(this.data.versionPage>1&&!this.data.loading){this.setData({versionPage:this.data.versionPage-1});void this.loadVersions()}},
  versionNext(){if(this.data.versionPage*20<this.data.versionTotal&&!this.data.loading){this.setData({versionPage:this.data.versionPage+1});void this.loadVersions()}},
 },
})
