<script setup lang="ts">
import { computed } from 'vue'
import { ImageViewer as TImageViewer } from 'tdesign-vue-next'
import type { ExemptAttachment } from '../../../shared/exemption'
const props = defineProps<{ file: ExemptAttachment | null }>()
const emit = defineEmits<{ close: [] }>()
const images = computed(() => (props.file?.url ? [props.file.url] : []))
</script>
<template>
  <TImageViewer
    v-if="file?.kind === 'image' && file.url"
    :visible="true"
    :images="images"
    :title="file.fileName"
    :z-index="2600"
    @close="emit('close')"
  />
  <t-dialog
    v-else
    :visible="!!file"
    :header="file?.fileName || '材料预览'"
    width="min(1100px, 94vw)"
    top="4vh"
    :footer="false"
    :z-index="2600"
    @close="emit('close')"
  >
    <template v-if="file?.url">
      <p class="muted">
        如浏览器无法显示 PDF，可<a
          :href="file.url"
          target="_blank"
          rel="noopener noreferrer"
          >在新窗口打开原文件</a
        >。
      </p>
      <iframe
        class="attachment-pdf"
        :src="file.url"
        :title="file.fileName"
        referrerpolicy="no-referrer"
      />
    </template>
    <t-alert
      v-else
      theme="warning"
      message="材料链接暂不可用，请关闭预览后重新获取。"
    />
  </t-dialog>
</template>
<style scoped>
.attachment-pdf {
  display: block;
  width: 100%;
  height: 72vh;
  border: 1px solid var(--td-component-stroke);
  border-radius: 6px;
  background: var(--td-bg-color-page);
}
</style>
