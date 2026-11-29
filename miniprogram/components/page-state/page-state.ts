Component({
  properties: {
    loading: { type: Boolean, value: false },
    error: { type: String, value: '' },
    empty: { type: Boolean, value: false },
    emptyText: { type: String, value: '暂无记录' },
  },
  methods: { retry() { this.triggerEvent('retry') } },
})

