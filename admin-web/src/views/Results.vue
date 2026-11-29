<script setup lang="ts">
import RefreshButton from '../components/RefreshButton.vue'
import { onDeactivated } from 'vue'
onDeactivated(() => {
  selected.value = null
  recordVisible.value = false
  change.value = null
})
defineOptions({ name: 'ResultsPage' })
import { computed, onActivated, ref } from 'vue'
import { UploadIcon, DownloadIcon } from 'tdesign-icons-vue-next'
import { adminService } from '../services/admin'
import type { ResultBatch, ResultRecord } from '../services/admin'
import { useResource, useMutation } from '../composables/resource'
import { evaluateReport } from '../../../miniprogram/domain/scoring'
import { downloadCsv } from '../utils/files'
import ResourceError from '../components/ResourceError.vue'
import {managementService} from '../services/management'
import ReportReview from '../components/ReportReview.vue'
import ScoreDetail from '../components/ScoreDetail.vue'
const emit = defineEmits<{ navigate: [value: string] }>()
const search=ref(''),state=ref('all'),current=ref(1)
const {data,loading,error,refresh}=useResource(()=>managementService.getResultBatchPage({page:current.value,pageSize:20,search:search.value,...(state.value==='all'?{}:{published:state.value==='true'})}),{items:[] as (ResultBatch&{recordCount:number})[],total:0})
const { busy, actionError, run } = useMutation()
const selected=ref<ResultBatch|null>(null),record=ref<ResultRecord|null>(null),recordVisible=ref(false),recordSearch=ref(''),change=ref<(ResultBatch & {recordCount?:number})|null>(null)
const list=computed(()=>data.value.items)
const records = computed(() =>
  (selected.value?.records || [])
    .filter(
      (item) =>
        !recordSearch.value ||
        [item.student.name, item.student.studentNo].some((value) =>
          value.includes(recordSearch.value.trim()),
        ),
    )
    .map((item) => ({
      ...item,
      ...evaluateReport(item.report),
      id: item.report.id,
    })),
)
const pagination=computed(()=>({current:current.value,pageSize:20,total:data.value.total,showPageSize:false}))
function changePage(value:{current:number}){current.value=value.current;void refresh()}
const columns = [
  { colKey: 'name', title: '测试批次', width: 250 },
  { colKey: 'academicYear', title: '学年', width: 140 },
  { colKey: 'date', title: '测试日期', width: 130 },
  { colKey: 'count', title: '成绩人数', width: 100 },
  { colKey: 'published', title: '发布状态', width: 110 },
  { colKey: 'actions', title: '操作', width: 260 },
]
const recordColumns = [
  { colKey: 'student.studentNo', title: '学号', width: 150 },
  { colKey: 'student.name', title: '姓名', width: 110 },
  { colKey: 'context', title: '评分组别', width: 150 },
  { colKey: 'totalScore', title: '总分', width: 90 },
  { colKey: 'grade', title: '等级', width: 100 },
  { colKey: 'actions', title: '操作', width: 100 },
]
function applyRevision(batch:ResultBatch){
  selected.value=batch
  record.value=batch.records.find(x=>x.report.id===record.value?.report.id)||null
  data.value.items=data.value.items.map(x=>x.id===batch.id?{...batch,recordCount:batch.records.length}:x)
}
async function show(batch: ResultBatch) {
  await run(async()=>{selected.value = await managementService.getResultBatch(batch.id)})
  recordSearch.value = ''
}
function showRecord(value: ResultRecord) {
  record.value = value
  recordVisible.value = true
}
function ask(batch: ResultBatch) {
  change.value = batch
  actionError.value = ''
}
async function confirm() {
  const batch = change.value
  if (!batch) return
  if (
    await run(() =>
      adminService.setPublished(batch.id, !batch.published, batch.version),
    )
  ) {
    change.value = null
    await refresh()
  }
}
async function exportBatch(summary: ResultBatch) {
  await run(async()=>{
  const batch=await managementService.getResultBatch(summary.id)
  downloadCsv(batch.name, [
    [
      '学号',
      '姓名',
      '性别',
      '年级',
      '学院',
      '班级',
      '身高(cm)',
      '体重(kg)',
      '肺活量(mL)',
      '50米跑(秒)',
      '坐位体前屈(cm)',
      '立定跳远(cm)',
      '力量(次)',
      '耐力跑(秒)',
      '标准分',
      '附加分',
      '总分',
      '等级',
    ],
    ...batch.records.map((item) => {
      const score = evaluateReport(item.report)
      const byId = new Map(item.report.items.map(test => [test.id, test]))
      const ids = ['height','weight','vital','sprint','reach','jump',
        item.report.sex === 'male' ? 'pullup' : 'situp',
        item.report.sex === 'male' ? 'run1000' : 'run800']
      return [
        item.student.studentNo,
        item.student.name,
        item.report.sex === 'male' ? '男' : '女',
        item.report.collegeYear,
        item.student.college,
        item.student.className,
        ...ids.map(id => byId.get(id)?.value ?? null),
        score.standardScore,
        score.bonusScore,
        score.totalScore,
        score.grade,
      ]
    }),
  ])
  })
}
onActivated(refresh)
</script>
<template>
  <div class="page-heading">
    <div>
      <h1>成绩管理</h1>
      <p class="subtitle">核对测试批次和单项成绩，确认后统一发布</p>
    </div>
    <t-button theme="primary" @click="emit('navigate', 'import')"
      ><template #icon><UploadIcon /></template>导入成绩</t-button
    >
  </div>
  <t-alert v-if="actionError && !change" theme="error" :message="actionError"/><ResourceError :error="error" @retry="refresh" />
  <section class="panel">
    <div class="toolbar">
      <t-input
        v-model="search"
        clearable
        placeholder="搜索批次名称、学年"
        @change="current = 1; refresh()"
      /><t-select v-model="state" @change="current = 1; refresh()"
        ><t-option value="all" label="全部发布状态" /><t-option
          value="false"
          label="未发布" /><t-option value="true" label="已发布" /></t-select
      ><RefreshButton
        class="push-right"
        variant="outline"
        :loading="loading"
        @click="refresh"
        >刷新</RefreshButton
      >
    </div>
    <div class="table-wrap">
      <t-table
        row-key="id"
        :data="list"
        :columns="columns"
        :loading="loading"
        hover
        :pagination="pagination"
        @page-change="changePage"
        ><template #name="{ row }"
          ><span class="strong">{{ row.name }}</span></template
        ><template #count="{ row }">{{ row.recordCount }} 人</template
        ><template #published="{ row }"
          ><t-tag
            :theme="row.published ? 'success' : 'warning'"
            variant="light"
            >{{ row.published ? '已发布' : '未发布' }}</t-tag
          ></template
        ><template #actions="{ row }"
          ><div class="actions">
            <t-button theme="primary" variant="text" @click="show(row)"
              >查看明细</t-button
            ><t-button theme="primary" variant="text" @click="ask(row)">{{
              row.published ? '撤回发布' : '发布成绩'
            }}</t-button
            ><t-button variant="text" @click="exportBatch(row)"
              ><DownloadIcon /> 导出</t-button
            >
          </div></template
        ></t-table
      >
    </div>
  </section>
  <t-drawer
    :close-btn="true"
    :visible="!!selected"
    :header="selected?.name"
    size="850px"
    :footer="false"
    @close="selected = null"
    ><div class="toolbar" style="padding: 0 0 20px">
      <t-input
        v-model="recordSearch"
        placeholder="搜索学号、姓名"
        clearable
      /><span class="muted">共 {{ records.length }} 人</span>
    </div>
    <t-table row-key="id" :data="records" :columns="recordColumns"
      ><template #totalScore="{ row }"
        ><span class="primary strong">{{
          row.totalScore ?? '—'
        }}</span></template
      ><template #grade="{ row }"
        ><t-tag
          variant="light"
          :theme="
            row.totalScore === null
              ? 'warning'
              : row.totalScore >= 60
                ? 'success'
                : 'danger'
          "
          >{{ row.grade }}</t-tag
        ></template
      ><template #actions="{ row }"
        ><t-button theme="primary" variant="text" @click="showRecord(row)"
          >单项成绩</t-button
        ></template
      ></t-table
    ></t-drawer
  ><ScoreDetail v-model:visible="recordVisible" :record="record"><ReportReview v-if="record && selected" :record="record" :batch="selected" @updated="applyRevision"/></ScoreDetail>
  <t-dialog
    :visible="!!change"
    :header="change?.published ? '撤回成绩发布' : '发布体测成绩'"
    :confirm-loading="busy"
    :close-on-overlay-click="false"
    @close="!busy && (change = null)"
    @confirm="confirm"
    ><t-alert v-if="actionError" theme="error" :message="actionError" />
    <p>{{ change?.name }} · {{ change?.recordCount ?? change?.records.length }} 人</p>
    <p class="muted">
      {{
        change?.published
          ? '撤回后该批次不再处于已发布状态，请核实后操作。'
          : '请确认原始测量值和评分组别均已核对。待核分和不完整成绩不能发布。'
      }}
    </p></t-dialog
  >
</template>
