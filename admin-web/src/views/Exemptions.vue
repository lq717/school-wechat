<script setup lang="ts">
import RefreshButton from '../components/RefreshButton.vue'
defineOptions({ name: 'ExemptionsPage' })
import { computed, onActivated, ref } from 'vue'
import { exemptService } from '../services/exempt'
import type { ExemptApplication, ExemptPage, ExemptStatus } from '../../../shared/exemption'

const status = ref<ExemptStatus | 'all'>('pending')
const search = ref('')
const current = ref(1)
const pageSize = 20
const loading = ref(false)
const error = ref('')
const data = ref<ExemptPage>({ items: [], total: 0, page: 1, pageSize, pendingTotal: 0 })

const detail = ref<ExemptApplication | null>(null)
const detailVisible = ref(false)
const detailLoading = ref(false)
const reviewVisible = ref(false)
const reviewApprove = ref(true)
const reviewReason = ref('')
const busy = ref(false)

const statusOptions: { value: ExemptStatus | 'all'; label: string }[] = [
  { value: 'pending', label: '待审核' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已驳回' },
  { value: 'all', label: '全部' },
]

const statusTheme: Record<string, string> = {
  pending: 'warning', approved: 'success', rejected: 'danger', withdrawn: 'default',
}

const columns = [
  { colKey: 'student', title: '学生', width: 190 },
  { colKey: 'org', title: '学院 / 班级', width: 220 },
  { colKey: 'round', title: '体测轮次', width: 220 },
  { colKey: 'reason', title: '申请原因', width: 220 },
  { colKey: 'status', title: '状态', width: 100 },
  { colKey: 'action', title: '操作', width: 120 },
]

const pagination = computed(() => ({
  current: current.value, pageSize, total: data.value.total, showPageSize: false,
}))

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    data.value = await exemptService.page({
      page: current.value, pageSize, status: status.value, search: search.value.trim(),
    })
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '加载失败，请稍后重试'
  } finally {
    loading.value = false
  }
}

function filterChanged() {
  current.value = 1
  void refresh()
}

function changePage(value: { current: number }) {
  current.value = value.current
  void refresh()
}

async function openDetail(row: ExemptApplication) {
  detailLoading.value = true
  detailVisible.value = true
  try {
    detail.value = await exemptService.detail(row.id)
  } catch (cause) {
    detailVisible.value = false
    error.value = cause instanceof Error ? cause.message : '详情加载失败'
  } finally {
    detailLoading.value = false
  }
}

function openReview(approve: boolean) {
  reviewApprove.value = approve
  reviewReason.value = ''
  reviewVisible.value = true
}

async function submitReview() {
  const application = detail.value
  if (!application || busy.value) return
  const reason = reviewReason.value.trim()
  if (reason.length < 2) {
    error.value = '请填写审核结论说明'
    return
  }
  busy.value = true
  error.value = ''
  try {
    detail.value = await exemptService.review({
      id: application.id, approve: reviewApprove.value, reason, version: application.version,
    })
    reviewVisible.value = false
    await refresh()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '审核失败，请稍后重试'
  } finally {
    busy.value = false
  }
}

function formatSize(bytes: number) {
  return bytes >= 1024 * 1024
    ? (bytes / 1024 / 1024).toFixed(1) + ' MB'
    : Math.max(1, Math.round(bytes / 1024)) + ' KB'
}

let firstActivation = true
onActivated(() => {
  // keep-alive 首次挂载也会触发 activated，避免与下面的首次加载重复请求。
  if (firstActivation) { firstActivation = false; return }
  void refresh()
})
void refresh()
</script>

<template>
  <div class="page exempt-page">
    <div class="page-head">
      <div>
        <h2>免测审核</h2>
        <p class="hint">整次体测免测申请；通过后该轮成绩按 60 分认定，等级为及格。</p>
      </div>
      <div class="head-actions">
        <t-tag v-if="data.pendingTotal" theme="warning" variant="light">待审核 {{ data.pendingTotal }} 条</t-tag>
        <RefreshButton :loading="loading" @click="refresh" />
      </div>
    </div>

    <div class="toolbar">
      <t-radio-group v-model="status" variant="default-filled" @change="filterChanged">
        <t-radio-button v-for="option in statusOptions" :key="option.value" :value="option.value">
          {{ option.label }}
        </t-radio-button>
      </t-radio-group>
      <t-input v-model="search" placeholder="学号 / 姓名 / 学院" clearable style="width: 260px" @enter="filterChanged" @clear="filterChanged" />
      <t-button theme="primary" variant="outline" :loading="loading" @click="filterChanged">查询</t-button>
    </div>

    <t-alert v-if="error" theme="error" :message="error" />

    <t-loading :loading="loading">
      <t-table row-key="id" :data="data.items" :columns="columns" :hover="true" size="small">
        <template #student="{ row }">
          <div class="cell-main">{{ row.studentName }}</div>
          <div class="cell-sub">{{ row.studentNo }}</div>
        </template>
        <template #org="{ row }">
          <div class="cell-main">{{ row.college }}</div>
          <div class="cell-sub">{{ row.className }}</div>
        </template>
        <template #round="{ row }">
          <div class="cell-main">{{ row.roundName }}</div>
          <div class="cell-sub">{{ row.academicYear }}</div>
        </template>
        <template #reason="{ row }">
          <div class="cell-main">{{ row.reasonText }}</div>
          <div class="cell-sub">附件 {{ row.attachments.length }} 个</div>
        </template>
        <template #status="{ row }">
          <t-tag :theme="statusTheme[row.status]" variant="light">{{ row.statusText }}</t-tag>
        </template>
        <template #action="{ row }">
          <t-button size="small" variant="text" theme="primary" @click="openDetail(row)">查看材料</t-button>
        </template>
      </t-table>
      <t-empty v-if="!loading && !data.items.length" description="没有符合条件的申请" />
    </t-loading>

    <t-pagination v-if="data.total > pageSize" :current="pagination.current" :page-size="pagination.pageSize"
      :total="pagination.total" :show-page-size="false" @change="changePage" />

    <t-drawer v-model:visible="detailVisible" header="免测申请材料" size="520px" :footer="false">
      <t-loading :loading="detailLoading">
        <template v-if="detail">
          <div class="detail-row"><span class="detail-label">学生</span>{{ detail.studentName }} · {{ detail.studentNo }}</div>
          <div class="detail-row"><span class="detail-label">学院班级</span>{{ detail.college }} · {{ detail.className }}</div>
          <div class="detail-row"><span class="detail-label">体测轮次</span>{{ detail.roundName }} · {{ detail.academicYear }}</div>
          <div class="detail-row"><span class="detail-label">申请原因</span>{{ detail.reasonText }}</div>
          <div class="detail-row"><span class="detail-label">提交时间</span>{{ detail.submittedAt }}</div>
          <div class="detail-row" v-if="detail.reviewReason"><span class="detail-label">审核说明</span>{{ detail.reviewReason }}</div>

          <h4 class="detail-title">证明材料</h4>
          <div v-for="file in detail.attachments" :key="file.id" class="attachment">
            <div class="attachment-name">{{ file.fileName }}</div>
            <div class="attachment-meta">{{ formatSize(file.sizeBytes) }}</div>
            <a v-if="file.url" :href="file.url" target="_blank" rel="noreferrer">打开</a>
            <span v-else class="cell-sub">链接生成失败</span>
          </div>
          <t-empty v-if="!detail.attachments.length" description="无附件" />

          <div v-if="detail.status === 'pending'" class="detail-actions">
            <t-button theme="danger" variant="outline" @click="openReview(false)">驳回</t-button>
            <t-button theme="primary" @click="openReview(true)">通过</t-button>
          </div>
        </template>
      </t-loading>
    </t-drawer>

    <t-dialog v-model:visible="reviewVisible" :header="reviewApprove ? '通过免测申请' : '驳回免测申请'"
      :confirm-btn="{ content: reviewApprove ? '确认通过' : '确认驳回', loading: busy }"
      @confirm="submitReview">
      <p class="hint">{{ reviewApprove ? '通过后系统将为该轮体测生成 60 分免测成绩，请确认材料属实。' : '驳回后学生可修改材料重新提交。' }}</p>
      <t-textarea v-model="reviewReason" :maxlength="500" placeholder="请填写审核结论说明（必填）" :autosize="{ minRows: 3 }" />
    </t-dialog>
  </div>
</template>

<style scoped>
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.head-actions { display: flex; align-items: center; gap: 12px; }
.hint { color: var(--td-text-color-secondary); font-size: 12px; margin: 4px 0 0; }
.toolbar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 16px 0; }
.cell-main { font-size: 13px; color: var(--td-text-color-primary); }
.cell-sub { font-size: 12px; color: var(--td-text-color-placeholder); }
.detail-row { margin-bottom: 10px; font-size: 13px; line-height: 1.6; }
.detail-label { display: inline-block; width: 72px; color: var(--td-text-color-secondary); }
.detail-title { margin: 20px 0 8px; font-size: 14px; }
.attachment { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-bottom: 1px solid var(--td-component-stroke); }
.attachment-name { flex: 1; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attachment-meta { font-size: 12px; color: var(--td-text-color-placeholder); }
.detail-actions { display: flex; gap: 12px; margin-top: 24px; }
</style>
