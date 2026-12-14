import * as echarts from '../ec-canvas/echarts'
import type { EChartsInstance } from '../ec-canvas/echarts'
import type { HistoryPoint } from '../../../models/analysis'

/**
 * 历年总分折线图（ECharts + ec-canvas）。
 *
 * 带 60 分虚线（及格线）。总分口径 0-120（含加分），
 * 纵轴按数据自适应 —— 分数集中在 58~65 时如果从 0 画，
 * 折线会被压成水平线，看不出起伏。
 *
 * chart 实例挂在实例的 _chart 上，不放进 data。
 */
Component({
  properties: {
    history: { type: Array, value: [] as HistoryPoint[] },
    variant: {type:String,value:'line'},
    maximum: {type:Number,value:120},
  },
  data: {
    ec: { lazyLoad: true },
    tooFew: true,
  },
  observers: {
    'history,variant'(list: HistoryPoint[]) {
      const few = !list || list.length < (this.properties.variant==='bar'?1:2)
      if (this.data.tooFew !== few) this.setData({ tooFew: few })
      this.render()
    },
  },
  lifetimes: {
    ready() {
      const list = (this.data.history || []) as HistoryPoint[]
      this.setData({ tooFew: list.length < (this.properties.variant==='bar'?1:2) })
      this.render()
    },
    detached() {
      this.disposeChart()
    },
  },
  methods: {
    chartHandle() {
      return this as unknown as { _chart?: EChartsInstance | null }
    },

    disposeChart() {
      const inst = this.chartHandle()
      if (inst._chart && inst._chart.dispose) inst._chart.dispose()
      inst._chart = null
    },

    render() {
      const list = (this.data.history || []) as HistoryPoint[]
      if (list.length < (this.properties.variant==='bar'?1:2)) { this.disposeChart(); return }
      wx.nextTick(() => {
        const inst = this.chartHandle()
        if (inst._chart) {
          inst._chart.setOption(this.option(list), true)
          return
        }
        const comp = this.selectComponent('#trend') as {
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

    option(list: HistoryPoint[]) {
      const dates = list.map((p) => p.date)
      const scores = list.map((p) => (p.score === null ? null : p.score))

      // 纵轴自适应：上下各留 30% 余量，最少 5 分
      const valid = scores.filter((v): v is number => v !== null)
      let yMin = 0
      let yMax = 100
      if (valid.length) {
        const lo = Math.min(...valid)
        const hi = Math.max(...valid)
        const pad = Math.max(5, (hi - lo) * 0.3)
        yMin = Math.max(0, Math.floor((lo - pad) / 5) * 5)
        yMax = Math.min(120, Math.ceil((hi + pad) / 5) * 5)
        if (yMax - yMin < 20) yMax = yMin + 20
      }

      if(this.properties.variant==='bar'){yMin=0;yMax=this.properties.maximum}
      yMax=Math.min(this.properties.maximum,yMax)
      yMin=Math.max(0,Math.min(yMin,yMax-20))
      return {
        tooltip:{renderMode:'richText',trigger:'axis'},
        animationDuration: 400,
        grid: { left: 34, right: 18, top: 26, bottom: 26 },
        xAxis: {
          type: 'category',
          data: dates,
          boundaryGap: this.properties.variant==='bar',
          axisLine: { lineStyle: { color: '#e6eaee' } },
          axisTick: { show: false },
          axisLabel: { color: '#9aa7ab', fontSize: 10, margin: 8 },
        },
        yAxis: {
          type: 'value',
          min: yMin,
          max: yMax,
          splitNumber: 3,
          splitLine: { lineStyle: { color: '#f2f5f6' } },
          axisLabel: { color: '#9aa7ab', fontSize: 10 },
        },
        series: [
          {
            type: this.properties.variant==='bar'?'bar':'line',
            barMaxWidth:28,
            data: scores,
            smooth: 0.35,
            connectNulls: false,
            symbol: 'circle',
            symbolSize: 7,
            lineStyle: { color: '#168676', width: 2.5 },
            itemStyle: { color: '#168676', borderColor: '#fff', borderWidth: 2 },
            label: {
              show: true,
              position: 'top',
              color: '#172b4d',
              fontSize: 10,
              fontWeight: 'bold',
              distance: 6,
            },
            markLine: {
              silent: true,
              symbol: 'none',
              data: [{ yAxis: 60 }],
              lineStyle: { color: 'rgba(220,38,38,0.45)', type: 'dashed', width: 1 },
              label: { show: false },
            },
          },
        ],
      }
    },
  },
})
