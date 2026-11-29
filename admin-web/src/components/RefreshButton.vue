<script setup lang="ts">
import {RefreshIcon} from 'tdesign-icons-vue-next'
const props=withDefaults(defineProps<{loading?:boolean;iconOnly?:boolean;variant?:'outline'|'text'|'base'|'dashed';theme?:'primary'|'default';shape?:'rectangle'|'square'|'round'}>(),{loading:false,iconOnly:false,variant:'outline',theme:'primary',shape:'rectangle'})
const emit=defineEmits<{click:[event:MouseEvent]}>()
function click(event:MouseEvent){if(!props.loading)emit('click',event)}
</script>
<template>
 <t-button :variant="variant" :theme="theme" :shape="shape" :disabled="loading" :aria-busy="loading" @click="click"><span class="refresh-content"><RefreshIcon class="refresh-icon" :class="{'is-refreshing':loading}"/><span v-if="!iconOnly"><slot>刷新</slot></span></span></t-button>
</template>
<style scoped>
.refresh-content{display:inline-flex;align-items:center;justify-content:center;gap:6px}.refresh-icon{flex-shrink:0;font-size:16px}.is-refreshing{animation:refresh-rotate .8s linear infinite}@keyframes refresh-rotate{to{transform:rotate(360deg)}}
</style>
