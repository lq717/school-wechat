import { ref, watch, computed } from 'vue'
import type { Ref } from 'vue'
export function usePagination(current: Ref<number>, total: () => number) {
  const pageSize = ref(10)
  watch(
    () => [total(), pageSize.value],
    () => {
      current.value = Math.max(
        1,
        Math.min(current.value, Math.ceil(total() / pageSize.value)),
      )
    },
  )
  const pagination = computed(() => ({
    current: current.value,
    pageSize: pageSize.value,
    total: total(),
    pageSizeOptions: [10, 20, 50],
  }))
  function changePage(value: { current: number; pageSize: number }) {
    current.value = value.current
    pageSize.value = value.pageSize
  }
  return { pagination, changePage }
}
