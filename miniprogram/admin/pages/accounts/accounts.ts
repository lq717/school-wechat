import {callCloud,saveImpersonation,clearImpersonation,getImpersonation,getOwnerSession,type ImpersonationView} from '../../../services/cloud-client'
import {getLocalBackendUrl} from '../../../config/backend'
Component({data:{busy:false,error:'',authorized:false},methods:{
 async authorize(){const session=await getOwnerSession();if(!session.roles.includes('super_administrator'))throw new Error('仅超级管理员可以选择视图')},
 async onShow(){this.setData({authorized:false});try{await this.authorize();this.setData({authorized:true})}catch{wx.reLaunch({url:'/pages/login/login'})}},
 async student(){if(this.data.busy)return;this.setData({busy:true,error:''});try{await this.authorize();
  const username=getLocalBackendUrl()?'student':'lsnu_demo01'
  const page=await callCloud<{items:{id:string;username:string;disabled:boolean}[]}>('auth','getAccounts',[{page:1,pageSize:20,search:username}])
  const target=page.items.find(row=>row.username===username&&!row.disabled)
  if(!target)throw new Error('测试学生未配置或已停用，请联系管理员')
  const view=await callCloud<ImpersonationView>('auth','startImpersonation',[target.id]);saveImpersonation(view);wx.reLaunch({url:'/pages/index/index'})
 }catch(e){this.setData({error:e instanceof Error?e.message:'无法切换视图'})}finally{this.setData({busy:false})}},
 async teacher(){if(this.data.busy)return;this.setData({busy:true,error:''});try{await this.authorize();const view=getImpersonation();if(view)await callCloud('auth','endImpersonation',[view.id]);clearImpersonation();wx.reLaunch({url:'/admin/pages/workbench/workbench'})}catch(e){this.setData({error:e instanceof Error?e.message:'无法切换视图'})}finally{this.setData({busy:false})}}
}})
