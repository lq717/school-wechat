import * as echarts from '../ec-canvas/echarts'
import type { EChartsInstance } from '../ec-canvas/echarts'
const instances=new WeakMap<object,{ready:boolean;initializing:boolean;chart?:EChartsInstance}>()
// 仅适配微信 Canvas 生命周期，绘图与交互均由现有 ECharts 完成。
Component({
 properties:{option:Object,height:{type:Number,value:440}},
 data:{ec:{lazyLoad:true}},
 observers:{option(){this.renderChart()}},
 lifetimes:{
  ready(){instances.set(this,{ready:true,initializing:false});this.renderChart()},
  detached(){instances.get(this)?.chart?.dispose();instances.delete(this)},
 },
 methods:{
  renderChart(){
   const state=instances.get(this)
   if(!state?.ready||!this.properties.option)return
   if(state.chart){state.chart.setOption(this.properties.option,true);return}
   if(state.initializing)return
   state.initializing=true
   wx.nextTick(()=>{
    if(instances.get(this)!==state)return
    const canvas=this.selectComponent('#chart') as {init?:(cb:(canvas:unknown,width:number,height:number,dpr:number)=>EChartsInstance)=>void}|null
    if(!canvas?.init){state.initializing=false;return}
    canvas.init((canvas,width,height,dpr)=>{
     const chart=echarts.init(canvas,null,{width,height,devicePixelRatio:dpr})
     ;(canvas as {setChart?:(chart:EChartsInstance)=>void}).setChart?.(chart)
     if(instances.get(this)!==state){chart.dispose();return chart}
     state.chart=chart;state.initializing=false;chart.setOption(this.properties.option,true);return chart
    })
   })
  },
 },
})
