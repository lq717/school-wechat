import { qrRows } from '../../utils/qrcode'
Component({
  properties: { value: { type: String, value: '' }, size: { type: Number, value: 320 } },
  data: { rows: [] as boolean[][] },
  observers: {
    value(value: string) {
      this.setData({ rows: qrRows(value) })
    },
  },
})
