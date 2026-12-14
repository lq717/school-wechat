<script setup lang="ts">
import { FileIcon, SearchIcon } from 'tdesign-icons-vue-next'
import { List as TList, ListItem as TListItem } from 'tdesign-vue-next'
import AttachmentPreview from '../components/AttachmentPreview.vue'
import ResourceError from '../components/ResourceError.vue'
import {access} from '../services/auth'
import RefreshButton from '../components/RefreshButton.vue'
defineOptions({ name: 'ExemptionsPage' })
import { computed, onActivated, ref } from 'vue'
import { exemptService } from '../services/exempt'
import type {
  ExemptAttachment,
  ExemptApplication,
  ExemptPage,
  ExemptStatus,
} from '../../../shared/exemption'

const schoolReview = computed(() => access.value?.level === 'school')
const pendingStatus = computed<ExemptStatus>(() => schoolReview.value ? 'pending_school' : 'pending')
const status = ref<ExemptStatus | 'all'>(pendingStatus.value)
const search = ref('')
const current = ref(1)
const pageSize = 20
const loading = ref(false)
const error = ref('')
const data = ref<ExemptPage>({
  items: [],
  total: 0,
  page: 1,
  pageSize,
  pendingTotal: 0,
})

const detail = ref<ExemptApplication | null>(null)
const detailVisible = ref(false)
const previewFile = ref<ExemptAttachment | null>(null)
const previewLoading = ref('')
const previewError = ref('')
async function previewAttachment(file: ExemptAttachment) {
  if (!detail.value || previewLoading.value) return
  previewLoading.value = file.id
  previewError.value = ''
  try {
    const latest = await exemptService.detail(detail.value.id)
    const fresh = latest.attachments.find((item) => item.id === file.id)
    if (!fresh?.url)
      throw new Error(
        '材料链接暂不可用，请重新获取或联系管理员检查文件是否存在',
      )
    previewFile.value = fresh
  } catch (cause) {
    previewError.value =
      cause instanceof Error ? cause.message : '材料加载失败，请重试'
  } finally {
    previewLoading.value = ''
  }
}
const detailLoading = ref(false)
const reviewVisible = ref(false)
const reviewApprove = ref(true)
const reviewReason = ref('')
const busy = ref(false)
const reviewError = ref('')

const allStatusOptions: { value: ExemptStatus | 'all'; label: string }[] = [
  { value: 'pending', label: '待学院审核' },
  { value: 'pending_school', label: '待学校审核' },
  { value: 'approved', label: '已通过' },
  { value: 'rejected', label: '已驳回' },
  { value: 'all', label: '全部' },
]
const statusOptions = computed(() => schoolReview.value ? allStatusOptions.filter(option => option.value !== 'pending') : allStatusOptions)
const canReview = computed(() => detail.value?.status === pendingStatus.value && !detailLoading.value)

const statusTheme: Record<string, string> = {
  pending: 'warning',
  pending_school: 'warning',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'default',
}

const columns = [
  { colKey: 'student', title: '学生', width: 180 },
  { colKey: 'org', title: '学院 / 班级', width: 220 },
  { colKey: 'round', title: '体测轮次', width: 220 },
  { colKey: 'reason', title: '申请原因', width: 240, ellipsis: true },
  { colKey: 'status', title: '状态', width: 100 },
  { colKey: 'action', title: '操作', width: 120, fixed: 'right' as const },
]

const pagination = computed(() => ({
  current: current.value,
  pageSize,
  total: data.value.total,
  showPageSize: false,
}))

async function refresh() {
  loading.value = true
  error.value = ''
  try {
    data.value = await exemptService.page({
      page: current.value,
      pageSize,
      status: status.value,
      search: search.value.trim(),
    })
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : '加载失败，请稍后重试'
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
  previewError.value = ''
  previewFile.value = null
  detail.value = null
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
  if (!canReview.value) return
  reviewApprove.value = approve
  reviewReason.value = ''
  reviewError.value = ''
  reviewVisible.value = true
}

async function submitReview() {
  const application = detail.value
  if (!application || !canReview.value || busy.value) return
  const reason = reviewReason.value.trim()
  if (reason.length < 2) {
    reviewError.value = '请填写至少 2 个字的审核结论说明'
    return
  }
  busy.value = true
  reviewError.value = ''
  try {
    detail.value = await exemptService.review({
      id: application.id,
      approve: reviewApprove.value,
      reason,
      version: application.version,
    })
    reviewVisible.value = false
    await refresh()
  } catch (cause) {
    reviewError.value =
      cause instanceof Error ? cause.message : '审核失败，请稍后重试'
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
  if (firstActivation) {
    firstActivation = false
    return
  }
  void refresh()
})
void refresh()
</script>

<template>
  <div class="page-heading">
    <div>
      <h1>免测审核</h1>
      <p class="subtitle">
        {{ schoolReview ? '复审学院初审通过的申请，终审通过后该轮成绩按 60 分认定' : '审核本院免测申请，学院初审通过后送学校复审' }}
      </p>
    </div>
    <div class="actions">
      <t-tag v-if="data.pendingTotal" theme="warning" variant="light"
        >待审核 {{ data.pendingTotal }} 条</t-tag
      >
      <RefreshButton :loading="loading" @click="refresh" />
    </div>
  </div>

  <ResourceError :error="error" @retry="refresh" />

  <section class="panel">
    <div class="toolbar exemption-filters">
      <t-radio-group v-model="status" @change="filterChanged">
        <t-radio-button
          v-for="option in statusOptions"
          :key="option.value"
          :value="option.value"
          >{{ option.label }}</t-radio-button
        >
      </t-radio-group>
      <t-input
        v-model="search"
        placeholder="搜索学号、姓名或学院"
        clearable
        @enter="filterChanged"
        @clear="filterChanged"
      >
        <template #prefix-icon><SearchIcon /></template>
      </t-input>
      <t-button theme="primary" :loading="loading" @click="filterChanged"
        >查询</t-button
      >
    </div>
    <div class="table-toolbar">
      <span>共 {{ data.total }} 条申请</span><span>查看材料后进行审核</span>
    </div>
    <div class="table-wrap">
      <t-table
        row-key="id"
        :data="data.items"
        :columns="columns"
        :loading="loading"
        hover
        :pagination="pagination"
        @page-change="changePage"
      >
        <template #student="{ row }">
          <div class="strong">{{ row.studentName }}</div>
          <div class="muted">{{ row.studentNo }}</div>
        </template>
        <template #org="{ row }">
          <div>{{ row.college }}</div>
          <div class="muted">{{ row.className }}</div>
        </template>
        <template #round="{ row }">
          <div>{{ row.roundName }}</div>
          <div class="muted">{{ row.academicYear }}</div>
        </template>
        <template #reason="{ row }">
          <div class="exemption-reason" :title="row.reasonText">
            {{ row.reasonText }}
          </div>
          <div class="muted">{{ row.attachments.length }} 份证明材料</div>
        </template>
        <template #status="{ row }"
          ><t-tag :theme="statusTheme[row.status]" variant="light">{{
            row.statusText
          }}</t-tag></template
        >
        <template #action="{ row }"
          ><t-button variant="text" theme="primary" @click="openDetail(row)"
            >查看材料</t-button
          ></template
        >
        <template #empty
          ><t-empty
            :description="
              error ? '申请加载失败，请重新加载' : '没有符合条件的免测申请'
            "
        /></template>
      </t-table>
    </div>
  </section>

  <t-dialog
    placement="center"
    dialog-class-name="exemption-detail-dialog"
    :z-index="2300"
    :visible="detailVisible"
    header="免测申请材料"
    width="min(900px, calc(100vw - 48px))"
    :close-btn="!busy && !reviewVisible"
    :close-on-overlay-click="false"
    :close-on-esc-keydown="!busy && !previewFile && !reviewVisible"
    :footer="canReview"
    @close="!busy && (detailVisible = false)"
  >
    <t-loading :loading="detailLoading">
      <template v-if="detail">
        <div class="exemption-detail-heading">
          <h2>{{ detail.studentName }}</h2>
          <t-tag :theme="statusTheme[detail.status]" variant="light">{{
            detail.statusText
          }}</t-tag>
        </div>
        <p class="muted exemption-student-no">学号 {{ detail.studentNo }}</p>
        <t-descriptions :column="1" :label-style="{ width: '88px' }">
          <t-descriptions-item label="学院 / 班级"
            >{{ detail.college }} · {{ detail.className }}</t-descriptions-item
          >
          <t-descriptions-item label="体测轮次"
            >{{ detail.roundName }} ·
            {{ detail.academicYear }}</t-descriptions-item
          >
          <t-descriptions-item label="申请原因"
            ><span class="exemption-long-text">{{
              detail.reasonText
            }}</span></t-descriptions-item
          >
          <t-descriptions-item label="提交时间">{{
            detail.submittedAt
          }}</t-descriptions-item>
          <t-descriptions-item v-if="detail.collegeReviewReason" label="学院意见">
            <span class="exemption-long-text">{{ detail.collegeReviewReason }}</span>
          </t-descriptions-item>
        </t-descriptions>
        <div class="exemption-section-heading">
          <h2>证明材料</h2>
          <span class="muted">{{ detail.attachments.length }} 份附件</span>
        </div>
        <t-alert v-if="previewError" theme="warning" :message="previewError" />
        <t-list v-if="detail.attachments.length" split>
          <t-list-item v-for="file in detail.attachments" :key="file.id">
            <div class="exemption-file">
              <FileIcon size="22" class="primary" />
              <div class="exemption-file-info">
                <div class="exemption-file-name" :title="file.fileName">
                  {{ file.fileName }}
                </div>
                <div class="muted">{{ formatSize(file.sizeBytes) }}</div>
              </div>
            </div>
            <template #action
              ><t-button
                variant="text"
                theme="primary"
                :loading="previewLoading === file.id"
                @click="previewAttachment(file)"
                >{{ file.url ? '预览' : '获取预览' }}</t-button
              ></template
            >
          </t-list-item>
        </t-list>
        <t-empty v-else description="未上传证明材料" />
        <template v-if="detail.reviewReason">
          <div class="exemption-section-heading"><h2>审核结果</h2></div>
          <t-descriptions :column="1" :label-style="{ width: '88px' }">
            <t-descriptions-item label="审核说明"
              ><span class="exemption-long-text">{{
                detail.reviewReason
              }}</span></t-descriptions-item
            >
            <t-descriptions-item v-if="detail.reviewerName" label="审核人">{{
              detail.reviewerName
            }}</t-descriptions-item>
            <t-descriptions-item v-if="detail.reviewedAt" label="审核时间">{{
              detail.reviewedAt
            }}</t-descriptions-item>
          </t-descriptions>
        </template>
      </template>
    </t-loading>
    <template #footer
      ><div v-if="canReview" class="actions exemption-review-actions">
        <t-button
          theme="danger"
          variant="outline"
          :disabled="busy"
          @click="openReview(false)"
          >驳回申请</t-button
        ><t-button theme="primary" :disabled="busy" @click="openReview(true)"
          >{{ schoolReview ? '通过申请' : '送学校复审' }}</t-button
        >
      </div></template
    >
  </t-dialog>

  <AttachmentPreview :file="previewFile" @close="previewFile = null" />
  <t-dialog
    placement="center"
    :z-index="2400"
    :visible="reviewVisible"
    :header="reviewApprove ? (schoolReview ? '通过免测申请' : '送学校复审') : '驳回免测申请'"
    :confirm-btn="{
      content: reviewApprove ? (schoolReview ? '确认通过' : '确认送审') : '确认驳回',
      theme: reviewApprove ? 'primary' : 'danger',
      loading: busy,
    }"
    :cancel-btn="{ content: '取消', disabled: busy }"
    :close-btn="!busy"
    :close-on-esc-keydown="!busy && !previewFile"
    :close-on-overlay-click="false"
    @close="!busy && (reviewVisible = false)"
    @confirm="submitReview"
  >
    <t-alert
      :theme="reviewApprove ? 'info' : 'warning'"
      :message="
        reviewApprove
          ? (schoolReview ? '通过后，该轮体测将生成 60 分免测成绩，请确认申请材料属实。' : '确认后，申请将进入学校复审。')
          : '驳回后，学生可修改材料重新提交。请说明需要补充或修改的内容。'
      "
    />
    <t-alert v-if="reviewError" theme="error" :message="reviewError" />
    <t-form label-align="top"
      ><t-form-item label="审核说明" required-mark
        ><t-textarea
          v-model="reviewReason"
          :disabled="busy"
          :maxlength="500"
          placeholder="请填写审核结论说明，学生可查看此内容"
          :autosize="{ minRows: 4, maxRows: 8 }" /></t-form-item
    ></t-form>
  </t-dialog>
</template>

<style scoped>
:global(.exemption-detail-dialog .t-dialog__body) {
  max-height: calc(90vh - 160px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.exemption-filters .t-radio-group {
  flex-shrink: 0;
}
.exemption-reason {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.exemption-detail-heading,
.exemption-section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.exemption-student-no {
  margin: 8px 0 24px;
}
.exemption-section-heading {
  margin: 28px 0 12px;
}
.exemption-long-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.exemption-file {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.exemption-file-info {
  min-width: 0;
}
.exemption-file-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.exemption-review-actions {
  justify-content: flex-end;
}
</style>
