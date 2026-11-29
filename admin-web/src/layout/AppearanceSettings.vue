<script setup lang="ts">
import type { Accent, ThemeMode } from '../composables/appearance'
defineProps<{
  visible: boolean
  theme: ThemeMode
  accent: Accent
  showFooter: boolean
  wide: boolean
}>()
defineEmits<{
  'update:visible': [value: boolean]
  'update:theme': [value: ThemeMode]
  'update:accent': [value: Accent]
  'update:showFooter': [value: boolean]
  'update:wide': [value: boolean]
  reset: []
}>()
</script>
<template>
  <t-drawer
    :visible="visible"
    header="界面设置"
    :close-btn="true"
    size="360px"
    :footer="false"
    @close="$emit('update:visible', false)"
  >
    <div class="setting-group">
      <h2>主题模式</h2>
      <t-radio-group
        :value="theme"
        @change="(value: unknown) => $emit('update:theme', value as ThemeMode)"
        ><t-radio-button value="light">浅色</t-radio-button
        ><t-radio-button value="dark">深色</t-radio-button
        ><t-radio-button value="system">跟随系统</t-radio-button></t-radio-group
      >
    </div>
    <div class="setting-group">
      <h2>主题色</h2>
      <t-radio-group
        :value="accent"
        @change="(value: unknown) => $emit('update:accent', value as Accent)"
        ><t-radio-button value="blue">校园蓝</t-radio-button
        ><t-radio-button value="green">运动绿</t-radio-button
        ><t-radio-button value="purple">紫色</t-radio-button></t-radio-group
      >
    </div>
    <div class="setting-row">
      <span>内容铺满</span
      ><t-switch
        :value="wide"
        @change="(value: unknown) => $emit('update:wide', !!value)"
      />
    </div>
    <div class="setting-row">
      <span>显示页脚</span
      ><t-switch
        :value="showFooter"
        @change="(value: unknown) => $emit('update:showFooter', !!value)"
      />
    </div>
    <t-button variant="outline" block @click="$emit('reset')"
      >恢复默认外观</t-button
    >
  </t-drawer>
</template>
