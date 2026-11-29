import {navigate,routes,syncTabBar} from '../../utils/navigation'
Component({data:{loading:false,error:'',routes},methods:{onShow(){syncTabBar(this)},async refresh(){this.setData({loading:false,error:''})},go(event:WechatMiniprogram.TouchEvent){const url=event.currentTarget.dataset.url;if(typeof url==='string')navigate(url)}}})
