import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {deserialize} from 'node:v8';
import {setTimeout as delay} from 'node:timers/promises';
import {cloudflareSnapshot,requestJson} from './diagnostics.mjs';

const read=file=>JSON.parse(fs.readFileSync(new URL(file,import.meta.url)));
const config=read('./config.json'),manifest=read('./release-manifest.json'),receipt=read('./desk-staged-version.json');
const token=process.env.CLOUDFLARE_API_TOKEN,headers={authorization:'Bearer '+token};
const base='https://api.cloudflare.com/client/v4/accounts/'+config.accountId+'/workers';
const settings=await requestJson(fetch,base+'/scripts/'+config.worker+'/settings',headers);
const ns=settings.result?.bindings?.find(b=>b.name===config.stateBinding)?.namespace_id;
if(!ns||createHash('sha256').update(ns).digest('hex').slice(0,12)!=='aedfbcd14cd1')throw Error('WRONG_OWNER_NAMESPACE');
const queryUrl=base+'/durable_objects/namespaces/'+encodeURIComponent(ns)+'/query/v2';
const ids=['DT01','DT02','DT03','DT04','DT05'];
async function sample(){
  const live=await cloudflareSnapshot(fetch,config,token);
  if(!live.bindingMatches||!live.singleVersion||live.versions[0].id!==receipt.candidateVersion)throw Error('CANDIDATE_NOT_SERVING');
  const status=await requestJson(fetch,config.origin+'/scanner/status',{authorization:'Bearer '+process.env.SCANNER_TOKEN});
  if(status.build!==manifest.build||status.backendIdentity?.stateOwnerBuild!==manifest.build||
     status.backendIdentity?.matched!==true||status.diagnostics?.stateReadSucceeded!==true)throw Error('OWNER_BUILD_MISMATCH');
  const response=await fetch(queryUrl,{method:'POST',headers:{...headers,'content-type':'application/json'},redirect:'error',
    signal:AbortSignal.timeout(25000),body:JSON.stringify({durable_object_name:'crypto-alpha-primary',jurisdiction:'none',
      queries:[{sql:"SELECT hex(value) FROM _cf_KV WHERE key = 'desk:v2:market-scanner'"}]})});
  if(!response.ok)throw Error('OBSERVATION_HTTP_'+response.status);
  const data=await response.json(),result=data.result?.results?.[0],bytes=result?.rows?.[0]?.[0];
  if(!data.success||data.result.error||result.meta.rows_written!==0||result.rows.length!==1||
     typeof bytes!=='string'||!bytes.length||bytes.length%2||!/^[0-9a-f]+$/i.test(bytes))throw Error('OBSERVATION_ROW_UNAVAILABLE');
  const state=deserialize(Buffer.from(bytes,'hex'));
  const checked=Date.parse(state.checkedAt),age=Date.now()-checked;
  if(!(checked>=Date.parse(live.deployedAt)&&age>=0&&age<=180000))throw Error('OBSERVATION_NOT_FRESH');
  const rows=state.personalIntraday;
  if(!Array.isArray(rows)||rows.length!==10||!rows.every(r=>r.executionPermission===false))throw Error('MODEL_COVERAGE_MISSING');
  const assets={};
  for(const asset of ['BTC','ZEC']){
    const selected=rows.filter(r=>r.asset===asset);
    if(selected.map(r=>r.id).sort().join()!==ids.join())throw Error('MODEL_SET_MISMATCH');
    assets[asset]={models:selected.map(r=>({id:r.id,stage:r.stage??0,reason:r.reason})),frames:state.frames.filter(f=>f.asset===asset).map(f=>({tf:f.timeframe,blocked:f.reason??null,barAt:f.barAt??null}))};
  }
  return {checkedAt:state.checkedAt,deploymentId:live.deploymentId,versionId:live.versions[0].id,enabled:state.enabled,assets};
}
const first=await sample();await delay(65000);const second=await sample();
if(first.deploymentId!==second.deploymentId||Date.parse(second.checkedAt)<=Date.parse(first.checkedAt))throw Error('AUTONOMOUS_PROGRESS_NOT_PROVEN');
console.log(JSON.stringify({scope:'observed model scans only',build:manifest.build,first,second}));
