<script setup lang="ts">
import {ref} from 'vue'
import Statistics from './Statistics.vue'
import StudentScores from './StudentScores.vue'
defineOptions({name:'StatisticsPage'})
defineEmits<{navigate:[value:string]}>()
const tab=ref('summary')
</script>
<template><t-tabs v-model="tab" style="margin-bottom:24px"><t-tab-panel value="summary" label="总体报表"/><t-tab-panel value="single" label="单项分析"/><t-tab-panel value="history" label="历年对比"/><t-tab-panel value="details" label="学生明细"/></t-tabs><KeepAlive><StudentScores v-if="tab==='details'"/><Statistics v-else :key="tab" :mode="tab"/></KeepAlive></template>
