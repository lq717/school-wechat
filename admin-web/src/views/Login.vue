<script setup lang="ts">
import { reactive, ref } from 'vue'
import { login } from '../services/auth'
import { ChartBarIcon, UserIcon, LockOnIcon } from 'tdesign-icons-vue-next'
const emit = defineEmits<{ enter: [] }>()
const form = reactive({ account: '', password: '' })
const busy = ref(false), error = ref('')
async function submit() {
  if (busy.value) return
  if (!form.account.trim() || !form.password) { error.value = '请输入账号和密码'; return }
  busy.value = true; error.value = ''
  try { await login(form.account.trim(), form.password); emit('enter') }
  catch (reason) { error.value = reason instanceof Error ? reason.message : '登录失败' }
  finally { form.password = ''; busy.value = false }
}
</script>

<template>
  <div class="login-page">
    <div class="login-brand">
      <span class="brand-symbol"><ChartBarIcon size="25" /></span
      ><span>校园体测</span>
    </div>
    <t-card class="login-card" :bordered="false">
      <h1>管理平台登录</h1>
      <p class="subtitle">学生体质健康测试管理平台</p>
      <t-alert v-if="error" theme="error" :message="error" />
      <t-form :data="form" label-align="top" @submit="submit">
        <t-form-item label="管理员账号" name="account">
          <t-input
            v-model="form.account"
            size="large"
            placeholder="请输入管理员账号"
            autocomplete="username"
            clearable
            :maxlength="60"
            ><template #prefix-icon><UserIcon /></template
          ></t-input>
        </t-form-item>
        <t-form-item label="密码" name="password">
          <t-input
            v-model="form.password"
            type="password"
            size="large"
            placeholder="请输入密码"
            autocomplete="current-password"
            :maxlength="128"
            ><template #prefix-icon><LockOnIcon /></template
          ></t-input>
        </t-form-item>
        <t-form-item
          ><t-button type="submit" theme="primary" size="large" block :loading="busy"
            >登录</t-button
          ></t-form-item
        >
      </t-form>
    </t-card>
    <div class="login-footer">校园体育 · 科学体测 · 健康校园</div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  background: var(--td-bg-color-page);
  padding: 40px 20px;
}
.login-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 24px;
  font-weight: 600;
  color: var(--td-text-color-secondary);
  margin-bottom: 30px;
}
.login-card {
  width: 100%;
  max-width: 440px;
  --td-comp-paddingTB-xxl: 32px;
  --td-comp-paddingLR-xxl: 32px;
}
.login-card h1 {
  font-size: 24px;
}
.login-card .subtitle {
  margin-bottom: 30px;
}
.login-footer {
  margin-top: 30px;
  color: var(--td-text-color-secondary);
  font-size: 12px;
}
</style>
