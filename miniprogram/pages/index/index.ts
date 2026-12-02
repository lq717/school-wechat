import {navigate,routes,syncTabBar} from '../../utils/navigation'
import {notificationService} from '../../services/notification.service'
import {loadResource,invalidateResource} from '../../utils/resource'
import type {Notice} from '../../../shared/notifications'
Component({
 data:{loading:false,error:'',routes,messageLoading:false,messageError:'',messages:[] as Notice[],unread:0},
 methods:{
  onShow(){syncTabBar(this);void this.refresh()},
  onHide(){invalidateResource(this)},onUnload(){invalidateResource(this)},
  async refresh(){await loadResource(this,()=>notificationService.page(1,3),value=>{const {loading,error,...rest}=value;this.setData({...rest,...(loading!==undefined?{messageLoading:loading===true}:{}),...(error!==undefined?{messageError:typeof error==='string'?error:''}:{})})},result=>({messages:result.items,unread:result.unread||0}))},
  openMessage(event:WechatMiniprogram.TouchEvent){const id=event.currentTarget.dataset.id;if(typeof id==='string')navigate(routes.messages+'?id='+encodeURIComponent(id))},
  go(event:WechatMiniprogram.TouchEvent){const url=event.currentTarget.dataset.url;if(typeof url==='string')navigate(url)},
 },
})
