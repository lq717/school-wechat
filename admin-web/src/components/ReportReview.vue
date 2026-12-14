<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import type { ResultBatch, ResultRecord } from '../services/admin'
import type { ReportRevision } from '../../../shared/administration'
import { managementService as api } from '../services/management'
import { useMutation } from '../composables/resource'
const props=defineProps<{record:ResultRecord|null;batch:ResultBatch|null}>()
const emit=defineEmits<{updated:[batch:ResultBatch]}>()
const visible=ref(false),history=ref<ReportRevision[]>([]),historyError=ref('')
const {busy,actionError,run}=useMutation()
const form=reactive({id:'',value:0,status:'measured' as 'measured'|'missing'|'exempt'|'pending',reason:'',manual:false,score:0,bonus:0})
const item=computed(()=>props.record?.report.items.find(x=>x.id===form.id))
watch(()=>props.record?.report.id,()=>{visible.value=false;history.value=[];historyError.value='';form.id=props.record?.report.items[0]?.id||''},{immediate:true})
watch(()=>form.id,()=>{form.value=item.value?.value??0;form.status=item.value?.status||'measured';form.manual=false;form.score=item.value?.score??0;form.bonus=item.value?.reviewBonus??0},{immediate:true})
async function loadHistory(){
 const id=props.record?.report.id;if(!id)return
 historyError.value=''
 try{const rows=await api.getRevisions(id);if(id===props.record?.report.id)history.value=rows}
 catch(e){if(id===props.record?.report.id)historyError.value=e instanceof Error?e.message:'修订记录加载失败'}
}
async function save(){
 if(!props.record||!props.batch)return
 if(await run(async()=>{
   const result=await api.reviseReport({reportId:props.record!.report.id,batchVersion:props.batch!.version,reason:form.reason,
     items:[{id:form.id,status:form.status,value:form.status==='measured'?form.value:null,...(form.manual?{review:{score:form.score,bonus:form.bonus}}:{})}]})
   emit('updated',result)
 })){visible.value=false;form.reason='';await loadHistory()}
}
</script>
<template>
 <div class="actions"><t-button :disabled="!record||batch?.published" @click="visible=true;actionError=''">修订或核分</t-button><t-button variant="outline" @click="loadHistory">查看修订记录</t-button></div>
 <p v-if="batch?.published" class="muted">已发布成绩须先撤回，再修订。</p>
 <t-alert v-if="historyError" theme="error" :message="historyError"/>
 <article v-for="r in history" :key="r.id"><p>{{new Date(r.occurredAt).toLocaleString('zh-CN')}} · {{r.reason}}</p><p class="muted">总分 {{r.before.totalScore??'待评定'}} → {{r.after.totalScore??'待评定'}}；操作人 {{r.actorId}}</p></article>
 <t-dialog placement="center" :visible="visible" header="修订成绩" :confirm-loading="busy" :close-on-overlay-click="false" @close="!busy&&(visible=false)" @confirm="save">
 <t-alert v-if="actionError" theme="error" :message="actionError"/><t-form label-align="top">
 <t-form-item label="测试项目"><t-select v-model="form.id"><t-option v-for="i in record?.report.items" :key="i.id" :value="i.id" :label="i.name"/></t-select></t-form-item>
 <t-form-item label="测试状态"><t-select v-model="form.status"><t-option value="measured" label="已测量"/><t-option value="missing" label="缺测"/><t-option value="exempt" label="免测"/><t-option value="pending" label="待核分"/></t-select></t-form-item>
 <t-form-item v-if="form.status==='measured'" :label="'测量值（'+(item?.unit||'')+'）'"><t-input-number v-model="form.value" :decimal-places="3"/></t-form-item>
 <template v-if="form.status==='measured'&&!['height','weight'].includes(form.id)"><t-checkbox v-model="form.manual">采用学校核分</t-checkbox><template v-if="form.manual"><t-form-item label="单项分"><t-input-number v-model="form.score" :min="0" :max="100" :decimal-places="1"/></t-form-item><t-form-item label="附加分"><t-input-number v-model="form.bonus" :min="0" :max="10" :decimal-places="1"/></t-form-item></template></template>
 <t-form-item label="修订依据"><t-textarea v-model="form.reason" :maxlength="500" placeholder="填写核实依据和修订原因"/></t-form-item></t-form></t-dialog>
</template>
