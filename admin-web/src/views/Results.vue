<script setup lang="ts">
import {ref} from 'vue'
import StudentScores from './StudentScores.vue'
import BatchManager from './BatchManager.vue'
defineOptions({name:'ResultsPage'})
defineEmits<{navigate:[value:string]}>()
const tab=ref('students'),batch=ref('')
function select(id:string){batch.value=id;tab.value='students'}
</script>
<template><t-tabs v-model="tab" style="margin-bottom:24px"><t-tab-panel value="students" label="学生成绩"/><t-tab-panel value="batches" label="批次管理"/></t-tabs><KeepAlive><StudentScores v-if="tab==='students'" :batch-id="batch"/><BatchManager v-else @select="select" @navigate="$emit('navigate',$event)"/></KeepAlive></template>
