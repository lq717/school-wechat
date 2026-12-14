<script setup lang="ts">
defineOptions({name:'SystemOverviewPage'})
defineEmits<{navigate:[value:string]}>()
</script>
<template><div class="page-heading"><div><h1>系统管理</h1><p class="subtitle">维护账号授权、模型配置、自动提醒与访问审计</p></div></div><section class="panel" style="padding:24px"><t-alert theme="info" message="学校账号负责全校业务，学院账号只访问本院授权数据，学生账号只访问本人信息。系统账号负责配置与授权。"/><t-space style="margin-top:24px"><t-button @click="$emit('navigate','accounts')">账号与权限</t-button><t-button variant="outline" @click="$emit('navigate','ai-settings')">模型配置</t-button><t-button variant="outline" @click="$emit('navigate','automation')">自动通知</t-button><t-button variant="outline" @click="$emit('navigate','access-logs')">访问日志</t-button></t-space></section></template>
