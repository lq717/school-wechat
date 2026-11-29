<script setup lang="ts">
import { MoreIcon } from 'tdesign-icons-vue-next'
import type { PageId } from '../workspace/pages'
import { isPageId } from '../workspace/pages'
defineProps<{
  tabs: readonly { id: PageId; title: string }[]
  active: PageId
  dirtyIds: PageId[]
}>()
const emit = defineEmits<{
  select: [id: PageId]
  close: [ids: PageId[]]
  refresh: []
  closeOthers: []
  closeAll: []
}>()
function select(value: unknown) {
  if (isPageId(value)) emit('select', value)
}
function remove(value: { value: unknown }) {
  if (isPageId(value.value)) emit('close', [value.value])
}
function action(option: { value?: string | number | object }) {
  if (option.value === 'refresh') emit('refresh')
  if (option.value === 'others') emit('closeOthers')
  if (option.value === 'all') emit('closeAll')
}
</script>
<template>
  <div class="workspace-tabs" aria-label="已打开页面">
    <t-tabs :value="active" theme="card" @change="select" @remove="remove"
      ><t-tab-panel
        v-for="tab in tabs"
        :key="tab.id"
        :value="tab.id"
        :label="tab.title + (dirtyIds.includes(tab.id) ? ' · 未提交' : '')"
        :removable="tab.id !== 'overview'"
    /></t-tabs>
    <t-dropdown
      :options="[
        { content: '刷新当前页', value: 'refresh' },
        { content: '关闭其他页', value: 'others' },
        { content: '关闭全部页', value: 'all' },
      ]"
      @click="action"
      ><t-button
        variant="text"
        theme="default"
        shape="square"
        aria-label="页签操作"
        title="页签操作"
        ><MoreIcon size="20" /></t-button
    ></t-dropdown>
  </div>
</template>
