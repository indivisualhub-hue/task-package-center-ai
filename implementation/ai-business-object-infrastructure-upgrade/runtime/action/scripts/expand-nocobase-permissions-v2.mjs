import { execFileSync } from 'node:child_process';
import { permissionResources, REGISTRY } from '../../../registry-seed/action-registry-v0.2.0.mjs';

const baseUrl = 'https://nocobase-app-staging.up.railway.app';
const adminService = 'com.indivisual.nocobase.staging.20260809';
const actionService = 'com.indivisual.nocobase.chatgpt-action-rw.20260813';
const roleName = 'chatgpt_action_task_rw_v01';
const resources = permissionResources();

const secret = (service, account) => execFileSync('security', ['find-generic-password','-s',service,'-a',account,'-w'], {encoding:'utf8'}).trim();
async function request(path,{method='GET',body,token}={}) { const response=await fetch(`${baseUrl}${path}`,{method,headers:{Accept:'application/json','X-Timezone':'+08:00','X-Locale':'zh-CN',...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)}); const payload=await response.json().catch(()=>null); return {ok:response.ok,status:response.status,payload}; }
const rows=(response)=>Array.isArray(response.payload?.data)?response.payload.data:Array.isArray(response.payload?.data?.rows)?response.payload.data.rows:[];
const data=(response)=>response.payload?.data?.data??response.payload?.data??response.payload;
const ok=(label,response)=>{if(!response.ok)throw new Error(`${label}_${response.status}`);};

const signIn=await request('/api/auth:signIn',{method:'POST',body:{account:secret(adminService,'admin_username'),password:secret(adminService,'admin_password')}}); ok('admin_sign_in',signIn); const adminToken=signIn.payload?.data?.token;
const roles=await request(`/api/roles:list?pageSize=10&filter=${encodeURIComponent(JSON.stringify({name:roleName}))}`,{token:adminToken}); ok('role_read',roles); if(rows(roles).length!==1)throw new Error('role_not_exact');
const applied=await request(`/api/roles:applyDataPermissions?filterByTk=${encodeURIComponent(roleName)}`,{method:'POST',token:adminToken,body:{dataSourceKey:'main',resources}}); ok('permissions_apply',applied); if(Number(data(applied)?.count)!==resources.length)throw new Error('permission_count_mismatch');
const readback=await request(`/api/dataSourcesRolesResources:list?pageSize=100&appends=actions&filter=${encodeURIComponent(JSON.stringify({roleName}))}`,{token:adminToken}); ok('permissions_readback',readback); const actual=rows(readback);
if(actual.length!==resources.length)throw new Error(`permission_resource_count:${actual.length}`);
for(const resource of resources){ const found=actual.find((row)=>row.name===resource.name); if(!found)throw new Error(`missing_resource:${resource.name}`); const expected=resource.actions.map((action)=>`${action.name}:${[...action.fields].sort().join(',')}`).sort(); const got=(found.actions??[]).map((action)=>`${action.name}:${[...(action.fields??[])].sort().join(',')}`).sort(); if(JSON.stringify(expected)!==JSON.stringify(got))throw new Error(`permission_mismatch:${resource.name}`); if((found.actions??[]).some((action)=>action.name==='destroy'))throw new Error('destroy_found'); }
const token=secret(actionService,'nocobase_api_key');
const allowed=[]; for(const [type,item] of Object.entries(REGISTRY)){ const response=await request(`/api/${item.collection}:list?pageSize=1&fields=${encodeURIComponent(item.fields.join(','))}`,{token}); allowed.push({type,collection:item.collection,status:response.status,pass:response.ok}); }
if(allowed.some((check)=>!check.pass))throw new Error(`allowed_read_failed:${allowed.filter((x)=>!x.pass).map((x)=>x.type).join(',')}`);
const negatives=[]; for(const path of ['/api/users:list?pageSize=1','/api/roles:list?pageSize=1','/api/apiKeys:list?pageSize=1','/api/applicationPlugins:list?pageSize=1','/api/workflows:list?pageSize=1','/api/backups:list?pageSize=1']){const response=await request(path,{token});negatives.push({path,status:response.status,pass:[401,403].includes(response.status)});} for(const item of Object.values(REGISTRY)){const response=await request(`/api/${item.collection}:destroy?filterByTk=-1`,{method:'POST',body:{},token});negatives.push({path:`${item.collection}:destroy`,status:response.status,pass:[401,403].includes(response.status)});} const auditUpdate=await request(`/api/${REGISTRY.audit_logs.collection}:update?filterByTk=-1`,{method:'POST',body:{result:'failed'},token}); negatives.push({path:'audit:update',status:auditUpdate.status,pass:[401,403].includes(auditUpdate.status)}); if(negatives.some((x)=>!x.pass))throw new Error(`negative_failed:${negatives.filter((x)=>!x.pass).map((x)=>x.path).join(',')}`);
console.log(JSON.stringify({result:'PASS',role:roleName,permission_resources:resources.length,object_types:Object.keys(REGISTRY),allowed_reads:allowed,negative_count:negatives.length,delete:false,system_admin:false,business_record_writes:0,secrets_in_output:false},null,2));
