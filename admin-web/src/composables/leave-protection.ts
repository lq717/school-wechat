import { inject, onUnmounted, provide, reactive, watchEffect } from 'vue'
import type { InjectionKey } from 'vue'

interface LeaveState {
  dirty: boolean
  busy: boolean
}
const leaveKey: InjectionKey<Map<string, LeaveState>> =
  Symbol('leave-protection')

// 由应用外壳提供，页面只报告未提交状态，不依赖导航实现或弹窗组件。
export function provideLeaveProtection() {
  const state = reactive(new Map<string, LeaveState>())
  provide(leaveKey, state)
  return state
}

export function useLeaveProtection(
  id: string,
  dirty: () => boolean,
  busy: () => boolean,
) {
  const registry = inject(leaveKey)
  if (!registry) throw new Error('页面需要挂载在管理后台外壳内')
  const state = reactive<LeaveState>({ dirty: false, busy: false })
  registry.set(id, state)
  watchEffect(() => {
    state.dirty = dirty()
    state.busy = busy()
  })
  onUnmounted(() => {
    if (registry.get(id) === state) registry.delete(id)
  })
}
