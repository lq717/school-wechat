<script setup lang="ts">
defineProps<{ error: string }>()
defineEmits<{ retry: [] }>()
</script>
<template>
  <t-alert v-if="error" class="error-box" theme="error" :message="error"
    ><template #operation
      ><t-button theme="primary" variant="text" @click="$emit('retry')"
        >重新加载</t-button
      ></template
    ></t-alert
  >
</template>
