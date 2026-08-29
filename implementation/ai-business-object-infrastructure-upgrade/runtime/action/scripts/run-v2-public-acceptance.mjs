import { execFileSync } from 'node:child_process';

const base = 'https://dune-nocobase-task-action.indivisualhub.workers.dev';
const key = execFileSync('security', ['find-generic-password','-s','com.indivisual.nocobase.chatgpt-action-rw.20260813','-a','action_api_key','-w'], {encoding:'utf8'}).trim();
function curl(path,{method='GET',body,expect=200,auth=true}={}) {
  const args=['--silent','--show-error','--max-time','45','--proxy','http://127.0.0.1:6789','--request',method,'--header','Accept: application/json',...(auth?['--header',`Authorization: Bearer ${key}`]:[]),...(body===undefined?[]:['--header','Content-Type: application/json','--data-binary',JSON.stringify(body)]),'--write-out','\n%{http_code}',`${base}${path}`];
  const output=execFileSync('curl',args,{encoding:'utf8',maxBuffer:3_000_000});
  const split=output.lastIndexOf('\n'); const payload=JSON.parse(output.slice(0,split)); const status=Number(output.slice(split+1));
  if(status!==expect) throw new Error(`unexpected_status:${path}:${status}:${JSON.stringify(payload)}`); return payload;
}
const suffix=new Date().toISOString().replace(/\D/g,'').slice(0,14);
const manifest=curl('/v2/manifest');
const lists={}; for(const type of Object.keys(manifest.objects)) lists[type]=curl(`/v2/objects?object_type=${encodeURIComponent(type)}&page_size=1`);
const create=(type,key,values)=>curl('/v2/objects',{method:'POST',body:{object_type:type,operation_key:key,values_json:JSON.stringify(values)}});
const project=create('projects',`v2-project-${suffix}`,{name:`[ACCEPTANCE][RETAIN] GPT Project OS ${suffix}`,description:'Synthetic isolated-staging acceptance project for generic Action V0.3.',status:'active',memory_project_name:null});
const projectReplay=create('projects',`v2-project-${suffix}`,{name:`[ACCEPTANCE][RETAIN] GPT Project OS ${suffix}`,description:'Synthetic isolated-staging acceptance project for generic Action V0.3.',status:'active',memory_project_name:null});
const requirement=create('requirements',`v2-requirement-${suffix}`,{project:project.record.id,title:`[ACCEPTANCE][RETAIN] Requirement ${suffix}`,description:'Verify generic cross-object Action write and relation readback.',priority:'high',status:'approved'});
const feature=create('features',`v2-feature-${suffix}`,{project:project.record.id,requirement:requirement.record.id,title:`[ACCEPTANCE][RETAIN] Feature ${suffix}`,description:'Feature linked to the acceptance requirement.',status:'planned'});
const task=create('tasks',`v2-task-${suffix}`,{project:project.record.id,title:`[ACCEPTANCE][RETAIN] Task ${suffix}`,status:'todo',priority:'medium',due_date:null,objective:null,source_proposal:null,source_proposal_key:`v2-source-${suffix}`});
const update=curl(`/v2/objects/features/${feature.record.id}`,{method:'PATCH',body:{operation_key:`v2-feature-update-${suffix}`,expected_updated_at:feature.record.updatedAt,changes_json:JSON.stringify({status:'developing',description:'Feature updated through the generic manifest-driven Action.'})}});
const exact={project:curl(`/v2/objects/projects/${project.record.id}`),requirement:curl(`/v2/objects/requirements/${requirement.record.id}`),feature:curl(`/v2/objects/features/${feature.record.id}`),task:curl(`/v2/objects/tasks/${task.record.id}`),audit:curl(`/v2/objects/audit_logs/${update.audit.id}`)};
const negatives={
  no_auth:curl('/v2/manifest',{auth:false,expect:401}),
  unknown_type:curl('/v2/objects?object_type=users',{expect:403}),
  unknown_field:curl('/v2/objects',{method:'POST',body:{object_type:'tasks',operation_key:`v2-bad-field-${suffix}`,values_json:JSON.stringify({project:project.record.id,title:'bad',status:'todo',priority:'low',is_admin:true})},expect:403}),
  cross_project:curl('/v2/objects',{method:'POST',body:{object_type:'features',operation_key:`v2-cross-project-${suffix}`,values_json:JSON.stringify({project:380345457508352,requirement:requirement.record.id,title:'bad relation',description:'must fail',status:'planned'})},expect:409}),
  audit_update:curl(`/v2/objects/audit_logs/${update.audit.id}`,{method:'PATCH',body:{operation_key:`v2-audit-update-${suffix}`,expected_updated_at:update.audit.updatedAt,changes_json:JSON.stringify({result:'failed'})},expect:403}),
  delete:curl(`/v2/objects/tasks/${task.record.id}`,{method:'DELETE',expect:405}),
};
const checks={manifest_current:manifest.object_count>=27,all_manifest_objects_listed:Object.keys(lists).length===manifest.object_count&&Object.values(lists).every((value)=>Array.isArray(value.items)),project_verified:project.verified===true&&projectReplay.replayed===true,requirement_relation:Number(exact.requirement.record.project_id)===Number(project.record.id),feature_relations:Number(exact.feature.record.project_id)===Number(project.record.id)&&Number(exact.feature.record.requirement_id)===Number(requirement.record.id),task_relation:Number(exact.task.record.project_id)===Number(project.record.id),update_verified:update.verified===true&&exact.feature.record.status==='developing',audit_verified:exact.audit.record.action_key===`v2-feature-update-${suffix}`&&exact.audit.record.result==='success',negative_count:Object.keys(negatives).length===6};
if(Object.values(checks).some((value)=>value!==true)) throw new Error(`acceptance_failed:${JSON.stringify(checks)}`);
console.log(JSON.stringify({result:'PASS',worker:base,registry_version:manifest.registry_version,objects:Object.keys(manifest.objects),ids:{project:project.record.id,requirement:requirement.record.id,feature:feature.record.id,task:task.record.id,project_audit:project.audit.id,requirement_audit:requirement.audit.id,feature_audit:feature.audit.id,task_audit:task.audit.id,update_audit:update.audit.id},checks,negatives:Object.fromEntries(Object.entries(negatives).map(([name,value])=>[name,value.error??value]))},null,2));
