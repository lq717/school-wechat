// Read-only deployment check: prevents declaring cloud acceptance ready without its file bucket.
const assert=require('node:assert/strict')
const {managementClient}=require('./business-admin.cjs')
async function main(){
 const r=await managementClient().ExecutePGSql({EnvId:'sports-project-dev-d0c0vbf2ec085',Role:'cloudbase_postgres',Sql:"SELECT jsonb_build_object('bucket',(SELECT to_jsonb(b) FROM storage.buckets b WHERE id='exempt'),'policies',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) FROM pg_policies p WHERE schemaname='storage'),'rls',(SELECT bool_and(c.relrowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='storage' AND c.relname IN ('buckets','objects'))) AS readiness"})
 const row=JSON.parse(r.Rows[0]),value=Array.isArray(row)?row[0]:row.readiness,x=typeof value==='string'?JSON.parse(value):value
 assert(x.bucket,'Missing exempt PG storage bucket');assert.equal(x.bucket.public,false);assert.equal(Number(x.bucket.file_size_limit),10485760)
 assert.deepEqual([...x.bucket.allowed_mime_types].sort(),['application/pdf','image/jpeg','image/png'].sort());assert.equal(x.rls,true)
 for(const [name,command]of [['sports_exempt_bucket_metadata','SELECT'],['sports_exempt_owner_insert','INSERT'],['sports_exempt_owner_select','SELECT']]){const policy=x.policies.find(p=>p.policyname===name);assert(policy,'Missing policy '+name);assert.equal(policy.cmd,command);assert.deepEqual(policy.roles,['authenticated']);if(name!=='sports_exempt_bucket_metadata')assert(/owner_id\s*=\s*auth\.uid\(\)/.test(policy.qual||policy.with_check));if(command==='INSERT')assert(policy.with_check.includes('(pdf|jpe?g|png)'),'Missing extension guard')}
 console.log(JSON.stringify({passed:true,readOnly:true,bucket:'exempt',private:true,maxFileBytes:10485760,allowedMimeTypes:x.bucket.allowed_mime_types,ownerPoliciesPresent:true,rlsEnforced:true,note:'Native upload and signed-download regression remain separate checks.'}))
}
main().catch(e=>{console.error(JSON.stringify({passed:false,readOnly:true,code:e.code||'UPLOAD_READINESS_FAILED',reason:e.code==='ERR_ASSERTION'?String(e.message).split('\n')[0].slice(0,150):undefined}));process.exitCode=1})
