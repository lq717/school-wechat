import * as echarts from '../ec-canvas/echarts'
import type { EChartsInstance } from '../ec-canvas/echarts'
import type { DimensionScore } from '../../../models/analysis'

/**
 * 五维雷达图（ECharts + ec-canvas）。
 *
 * 两条线：深绿实线 = 本人，灰色虚线 = 同性别平均。
 *
 * 注意两个坑：
 * ① ec-canvas 用 lazyLoad，必须等组件 ready 且数据到位后手动 init；
 * ② chart 实例不能放 data（不可 JSON 序列化，也会进 setData 传输），
 *    挂在组件实例的 _chart 字段上。
 */
Component({
  properties: {
    dimensions: { type: Array, value: [] as DimensionScore[] },
    peerLabel:{type:String,value:'同性别同批次平均'},
  },
  data: {
    ec: { lazyLoad: true },
  },
  observers: {
    dimensions() {
      this.render()
    },
  },
  lifetimes: {
    ready() {
      this.render()
    },
    detached() {
      this.disposeChart()
    },
  },
  methods: {
    /** 组件实例上的 chart 句柄（不是 data） */
    chartHandle() {
      return this as unknown as { _chart?: EChartsInstance | null; _inited?: boolean }
    },

    disposeChart() {
      const inst = this.chartHandle()
      if (inst._chart && inst._chart.dispose) inst._chart.dispose()
      inst._chart = null
      inst._inited = false
    },

    render() {
      const list = (this.data.dimensions || []) as DimensionScore[]
      if (!list.length) return
      wx.nextTick(() => {
        const inst = this.chartHandle()
        if (inst._chart) {
          inst._chart.setOption(this.option(list), true)
          return
        }
        const comp = this.selectComponent('#radar') as {
          init?: (cb: (canvas: unknown, w: number, h: number, dpr: number) => EChartsInstance) => void
        } | null
        if (!comp || !comp.init) return
        comp.init((canvas, width, height, dpr) => {
          const chart = echarts.init(canvas, null, {
            width,
            height,
            devicePixelRatio: dpr,
          })
          ;(canvas as { setChart?: (c: unknown) => void }).setChart?.(chart)
          chart.setOption(this.option(list))
          inst._chart = chart
          return chart
        })
      })
    },

    option(list: DimensionScore[]) {
      return {
        animationDuration: 400,
        radar: {
          center: ['50%', '52%'],
          radius: '62%',
          splitNumber: 4,
          indicator: list.map((d) => ({ name: d.name, max: 100 })),
          axisName: { color: '#576779', fontSize: 11 },
          splitLine: { lineStyle: { color: '#eef1f4' } },
          splitArea: { show: false },
          axisLine: { lineStyle: { color: '#eef1f4' } },
        },
        series: [
          {
            type: 'radar',
            symbolSize: 4,
            data: [
              ...(list.every(d => d.peer !== null) ? [{
                value: list.map((d) => d.peer),
                name: this.properties.peerLabel,
                lineStyle: { color: '#c9d4d2', width: 1.5, type: 'dashed' },
                itemStyle: { color: '#c9d4d2' },
                areaStyle: { color: 'rgba(120,134,138,0.07)' },
              }] : []),
              {
                value: list.map((d) => d.mine),
                name: '我的分数',
                lineStyle: { color: '#168676', width: 2 },
                itemStyle: { color: '#168676' },
                areaStyle: { color: 'rgba(22,134,118,0.16)' },
              },
            ],
          },
        ],
      }
    },
  },
})
