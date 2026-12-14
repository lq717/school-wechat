<script setup lang="ts">
import { computed } from 'vue'
import type { ResultRecord } from '../services/admin'
import { evaluateReport } from '../../../miniprogram/domain/scoring'
const props = defineProps<{ visible: boolean; record: ResultRecord | null }>()
defineEmits<{ 'update:visible': [value: boolean] }>()
const assessment = computed(() =>
  props.record ? evaluateReport(props.record.report) : null,
)
const columns = [
  { colKey: 'name', title: '测试项目', width: 170 },
  { colKey: 'grade', title: '等级', width: 100 },
  { colKey: 'value', title: '测量值', width: 130 },
  { colKey: 'score', title: '得分', width: 80 },
  { colKey: 'weight', title: '权重', width: 80 },
]
</script>
<template>
  <t-dialog placement="center"
    :close-btn="true"
    :visible="visible"
    header="单项成绩核对"
    width="min(900px, 94vw)"
    :footer="false"
    @close="$emit('update:visible', false)"
    ><template v-if="record && assessment"
      ><t-alert v-if="assessment.recognitionText" theme="info" :message="assessment.recognitionText" />
      <div class="detail-grid">
        <div>
          <label>学生</label>{{ record.student.name }} ·
          {{ record.student.studentNo }}
        </div>
        <div>
          <label>评分组别</label><span>{{ assessment.context }}</span>
        </div>
        <div><label>测试批次</label>{{ record.report.batch }}</div>
        <div>
          <label>国标总分</label
          ><span class="score-number">{{ assessment.totalScore ?? '—' }}</span>
          <t-tag variant="light">{{ assessment.grade }}</t-tag>
        </div>
      </div>
      <t-alert
        v-if="assessment.pendingSummary"
        theme="warning"
        :message="assessment.pendingSummary"
      /><t-table
        row-key="id"
        :data="assessment.rows"
        :columns="columns"
        size="small"
        ><template #grade="{ row }"
          ><t-tag
            variant="light"
            :theme="
              row.tone === 'danger'
                ? 'danger'
                : row.tone === 'success'
                  ? 'success'
                  : row.tone === 'warning'
                    ? 'warning'
                    : 'default'
            "
            >{{ row.grade }}</t-tag
          ></template
        ><template #value="{ row }"
          >{{ row.valueText }}
          <span class="muted">{{ row.unit }}</span></template
        ><template #score="{ row }">{{ row.score ?? '—' }}</template
        ><template #weight="{ row }">{{
          row.weight ? row.weight + '%' : '—'
        }}</template></t-table
      >
      <p class="muted">
        标准分 {{ assessment.standardScore ?? '—' }} · 附加分
        {{
          assessment.bonusScore
        }}。按《国家学生体质健康标准（2014年修订）》大学组评分，缺测和待核分不补零。
      </p><slot /></template
    ></t-dialog
  >
</template>
