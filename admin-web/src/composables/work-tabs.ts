import { computed, nextTick, ref, watch } from 'vue'
import { pages, isPageId } from '../workspace/pages'
import type { PageId } from '../workspace/pages'
const key = 'fitness-admin-tabs-v1'
function restored(): PageId[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(key) || '[]')
    return [
      'overview',
      ...new Set(
        Array.isArray(value)
          ? value.filter(isPageId).filter((id) => id !== 'overview')
          : [],
      ),
    ]
  } catch {
    return ['overview']
  }
}
export function useWorkTabs() {
  const opened = ref<PageId[]>(restored()),
    refreshing = ref<PageId | null>(null)
  const tabs = computed(() =>
    opened.value.map((id) => pages.find((page) => page.id === id)!),
  )
  const cacheNames = computed(() =>
    tabs.value
      .filter((page) => page.id !== refreshing.value)
      .map((page) => page.cacheName),
  )
  watch(
    opened,
    (ids) => {
      try {
        sessionStorage.setItem(key, JSON.stringify(ids))
      } catch {
        /* 只缓存页面标识，存储失败不影响使用 */
      }
    },
    { deep: true, flush: 'sync' },
  )
  function open(id: PageId) {
    if (!opened.value.includes(id)) opened.value.push(id)
  }
  function close(ids: PageId[], active: PageId): PageId {
    const index = opened.value.indexOf(active)
    opened.value = opened.value.filter(
      (id) => id === 'overview' || !ids.includes(id),
    )
    return opened.value.includes(active)
      ? active
      : opened.value[Math.max(0, index - 1)] || 'overview'
  }
  async function refresh(id: PageId) {
    if (refreshing.value) return
    refreshing.value = id
    await nextTick()
    refreshing.value = null
    await nextTick()
  }
  function reset() {
    opened.value = ['overview']
    refreshing.value = null
  }
  return { opened, tabs, cacheNames, refreshing, open, close, refresh, reset }
}
