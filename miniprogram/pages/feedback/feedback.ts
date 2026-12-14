import {feedbackService as api} from '../../services/feedback.service'
import {identityService} from '../../services/identity.service'
import {loadResource,invalidateResource} from '../../utils/resource'
import {requestId} from '../../utils/booking-view'
import {feedbackCategories} from '../../models/feedback'
import type {Feedback} from '../../../shared/feedback'
import type {Student} from '../../models/fitness'
import {getErrorMessage} from '../../services/service-error'
const epochs=new WeakMap<object,number>()
const labels={pending:'待处理',processing:'处理中',resolved:'已办结'}
const present=(row:Feedback)=>({...row,preview:row.description.length>80?row.description.slice(0,80)+'…':row.description,statusText:labels[row.status],categoryText:feedbackCategories.find(c=>c.value===row.category)?.label||'',date:row.createdAt.slice(0,10)})
Component({
 data:{loading:true,error:'',actionError:'',tab:'new',category:'booking',description:'',context:'',busy:false,remaining:0,retryAfter:0,student:null as Student|null,items:[] as ReturnType<typeof present>[],detail:null as ReturnType<typeof present>|null,page:1,total:0,categories:feedbackCategories,requestKey:'',requestContent:''},
 methods:{
  onLoad(query:Record<string,string>){if(query.tab==='mine')this.setData({tab:'mine'})},
  onShow(){epochs.set(this,(epochs.get(this)||0)+1);this.setData({busy:false});void this.refresh()},onHide(){epochs.set(this,(epochs.get(this)||0)+1);invalidateResource(this)},onUnload(){epochs.set(this,(epochs.get(this)||0)+1);invalidateResource(this)},
  async refresh(){await loadResource(this,async()=>this.data.tab==='new'?{student:await identityService.getStudent(),...await api.quota()}:await api.page(this.data.page),v=>this.setData(v),r=>'items' in r?{items:r.items.map(present),total:r.total}:{student:r.student,remaining:r.remaining,retryAfter:r.retryAfter})},
  changeTab(e:WechatMiniprogram.CustomEvent<{value:string}>){if(this.data.busy)return;this.setData({tab:e.detail.value,detail:null,page:1,actionError:''});void this.refresh()},
  categoryChanged(e:WechatMiniprogram.CustomEvent<{value:string}>){this.setData({category:e.detail.value})},
  descriptionChanged(e:WechatMiniprogram.CustomEvent<{value:string}>){this.setData({description:e.detail.value})},
  contextChanged(e:WechatMiniprogram.CustomEvent<{value:string}>){this.setData({context:e.detail.value})},
  async submit(){
   if(this.data.busy)return
   const epoch=epochs.get(this)
   const {category,description,context}=this.data
   if(description.trim().length<10){this.setData({actionError:'请填写至少10个字的问题描述'});return}
   const content=JSON.stringify([category,description,context])
   if(content!==this.data.requestContent)this.setData({requestContent:content,requestKey:requestId()})
   this.setData({busy:true,actionError:''})
   try{await api.submit({requestId:this.data.requestKey,category,description,context});if(epochs.get(this)!==epoch)return;this.setData({tab:'mine',page:1,description:'',context:'',requestKey:'',requestContent:''});await this.refresh();wx.showToast({title:'提交成功',icon:'success'})}
   catch(error){if(epochs.get(this)===epoch){this.setData({actionError:getErrorMessage(error)});await this.refresh()}}
   finally{if(epochs.get(this)===epoch)this.setData({busy:false})}
  },
  async open(e:WechatMiniprogram.TouchEvent){if(this.data.busy)return;const epoch=epochs.get(this);this.setData({busy:true});try{const detail=await api.detail(String(e.currentTarget.dataset.id));if(epochs.get(this)===epoch)this.setData({detail:present(detail),actionError:''})}catch(error){if(epochs.get(this)===epoch)this.setData({actionError:getErrorMessage(error)})}finally{if(epochs.get(this)===epoch)this.setData({busy:false})}},
  closeDetail(){this.setData({detail:null})},
  prev(){if(!this.data.loading&&this.data.page>1){this.setData({page:this.data.page-1});void this.refresh()}},
  next(){if(!this.data.loading&&this.data.page*20<this.data.total){this.setData({page:this.data.page+1});void this.refresh()}},
 },
})
