import { ref, onUnmounted } from 'vue'
// 顶部刷新图标跟随实际数据请求，避免页面重挂载后过早停止。
export const pendingResourceRequests=ref(0)
export function useResource<T>(request: () => Promise<T>, initial: T) {
  const data = ref<T>(initial),
    loading = ref(false),
    error = ref('')
  let version = 0,
    active = true
  onUnmounted(() => {
    active = false
    version++
  })
  async function refresh() {
    const ticket = ++version
    loading.value = true
    error.value = ''
    pendingResourceRequests.value++
    try {
      const result = await request()
      if (active && ticket === version) data.value = result
    } catch (reason) {
      if (active && ticket === version)
        error.value =
          reason instanceof Error ? reason.message : '加载失败，请重试'
    } finally {
      pendingResourceRequests.value--
      if (active && ticket === version) loading.value = false
    }
  }
  return { data, loading, error, refresh }
}
export function useMutation() {
  const busy = ref(false),
    actionError = ref('')
  let active = true
  onUnmounted(() => {
    active = false
  })
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (busy.value || !active) return false
    busy.value = true
    actionError.value = ''
    try {
      await action()
      return active
    } catch (reason) {
      if (active)
        actionError.value =
          reason instanceof Error ? reason.message : '操作失败，请稍后重试'
      return false
    } finally {
      if (active) busy.value = false
    }
  }
  return { busy, actionError, run }
}
