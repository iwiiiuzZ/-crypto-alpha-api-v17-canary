import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {deserialize} from 'node:v8';
import {setTimeout as delay} from 'node:timers/promises';
import {auditPaperSnapshot} from './audit-paper-snapshot.mjs';
import {statistics} from '../modules/desk-autonomy.mjs';
import {reconcileMacroReferences} from './macro-reference-consumption-check.mjs';
import {cloudflareSnapshot,requestJson} from './diagnostics.mjs';

const read=file=>JSON.parse(fs.readFileSync(new URL(file,import.meta.url)));
const config=read('./config.json'),manifest=read('./release-manifest.json'),receipt=read('./desk-staged-version.json');
const token=process.env.CLOUDFLARE_API_TOKEN,headers={authorization:'Bearer '+token};
const base='https://api.cloudflare.com/client/v4/accounts/'+config.accountId+'/workers';
const settings=await requestJson(fetch,base+'/scripts/'+config.worker+'/settings',headers);
const ns=settings.result?.bindings?.find(b=>b.name===config.stateBinding)?.namespace_id;
const observedNamespace = ns && createHash('sha256').update(ns).digest('hex').slice(0,12);
if(observedNamespace!=='aedfbcd14cd1'){
  console.error(JSON.stringify({scope:'owner binding check',present:Boolean(ns),observedFingerprint:observedNamespace||null}));
  throw Error('WRONG_OWNER_NAMESPACE');
}
const queryUrl=base+'/durable_objects/namespaces/'+encodeURIComponent(ns)+'/export?durable_object_name=crypto-alpha-primary&jurisdiction=none';
const ids=['DT01','DT02','DT03','DT04','DT05'];
async function servingDeployment(){
  const live=await cloudflareSnapshot(fetch,config,token);
  if(!live.bindingMatches||!live.singleVersion||live.versions[0].id!==receipt.candidateVersion||live.binding.namespaceFingerprint!=='aedfbcd14cd1'){
    console.error(JSON.stringify({scope:'observed production identity mismatch',deploymentId:live.deploymentId,deployedAt:live.deployedAt,versions:live.versions,bindingMatches:live.bindingMatches,namespaceFingerprint:live.binding.namespaceFingerprint}));
    throw Error('CANDIDATE_NOT_SERVING');
  }
  return live;
}
async function sample(){
  const live=await servingDeployment();
  const status=await requestJson(fetch,config.origin+'/scanner/status',{authorization:'Bearer '+process.env.SCANNER_TOKEN});
  if(status.build!==manifest.build||status.backendIdentity?.stateOwnerBuild!==manifest.build||
     status.backendIdentity?.matched!==true||status.diagnostics?.stateReadSucceeded!==true)throw Error('OWNER_BUILD_MISMATCH');
  const response=await fetch(queryUrl,{headers,redirect:'error',signal:AbortSignal.timeout(90000)});
  if(!response.ok)throw Error('EXPORT_HTTP_'+response.status);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'desk-sample-'));
  let state,paper,retirement;
  try{
    const copy=path.join(dir,'state.zip');
    fs.writeFileSync(copy,Buffer.from(await response.arrayBuffer()),{mode:0o600});
    const bytes=execFileSync('python3',[fileURLToPath(new URL('./check-desk-export.py',import.meta.url)),copy,'--scanner'],{maxBuffer:8*1024*1024});
    state=deserialize(bytes);
    const index=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./check-desk-export.py',import.meta.url)),copy,'--paper-summary'],{maxBuffer:32*1024*1024}));
    const records=index.rows.map(encoded=>deserialize(Buffer.from(encoded,'base64')));
    if(records.length!==Math.min(index.total,index.limit))throw Error('LEDGER_PAGE_INCOMPLETE');
    const decodeList=encoded=>{
      if(encoded===null)return [];
      const value=deserialize(Buffer.from(encoded,'base64'));
      if(!Array.isArray(value))throw Error('UNEXPECTED_QUEUE_FORMAT');
      return value;
    };
    const watches=decodeList(index.watches),alerts=decodeList(index.alerts);
    const pending=alerts.filter(row=>!['ACCEPTED','SUPPRESSED'].includes(row.status));
    const ethAlerts=pending.filter(row=>/(?:^|[^A-Z])ETH(?:USDT|[^A-Z]|$)|以太坊/i.test(row.id+' '+row.title)).length;
    retirement={watches:watches.length,ethWatches:watches.filter(row=>row.plan?.asset==='ETH').length,
      pendingAlerts:pending.length,pendingEthAlerts:ethAlerts,scope:'Desk watch list and pending desk alert queue only'};
    const counts=rows=>{const stats=statistics(rows);return {records:rows.length,entries:stats.paperEntries,settled:stats.sampleSize,unresolved:stats.unresolved,open:stats.open,targetExits:stats.targetExits,stopExits:stats.stopExits,timeExits:stats.timeExits,netExpectancyR:stats.netExpectancyR,maxDrawdownR:stats.sampleSize?stats.maxDrawdownR:null,winRate:stats.winRate};};
    paper={total:index.total,inspected:records.length,complete:records.length===index.total,byAsset:{},realFillsVerified:false};
    if(paper.complete)paper.replayedHandler=await auditPaperSnapshot(records,manifest);
    for(const symbol of ['BTC','ZEC']){
      const own=records.filter(row=>row.plan?.asset===symbol);
      paper.byAsset[symbol]={...counts(own),byModel:Object.fromEntries(ids.map(id=>[id,counts(own.filter(row=>row.plan.model===id))]))};
    }
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
  const checked=Date.parse(state.checkedAt),age=Date.now()-checked;
  if(!(checked>=Date.parse(live.deployedAt)&&age>=0&&age<=180000))throw Error('OBSERVATION_NOT_FRESH');
  if(state.enabled!==true)throw Error('SCANNER_DISABLED');
  const rows=state.personalIntraday;
  if(!Array.isArray(rows)||rows.length!==10||!rows.every(r=>r.executionPermission===false))throw Error('MODEL_COVERAGE_MISSING');
  if(!Array.isArray(state.frames)||state.frames.length!==6||!Array.isArray(state.events))
    throw Error('FRAME_OR_EVENT_COLLECTION_MISSING');
  const supported=asset=>asset==='BTC'||asset==='ZEC';
  if(state.frames.some(row=>!supported(row.asset))||state.events.some(row=>!supported(row.asset))||
     Object.keys(state.cursors??{}).some(key=>key.startsWith('ETH:')))throw Error('UNSUPPORTED_SCANNER_ASSET');
  const assets={};
  for(const asset of ['BTC','ZEC']){
    const selected=rows.filter(r=>r.asset===asset);
    if(selected.map(r=>r.id).sort().join()!==ids.join())throw Error('MODEL_SET_MISMATCH');
    const frames=state.frames.filter(f=>f.asset===asset);
    if(frames.map(f=>f.timeframe).sort().join()!=='15m,1h,4h')throw Error('FRAME_COVERAGE_MISSING');
    assets[asset]={models:selected.map(r=>({id:r.id,stage:r.stage??0,reason:r.reason})),frames:frames.map(f=>({tf:f.timeframe,blocked:f.reason??null,barAt:f.barAt??null}))};
  }
  const active=Object.values(state.personalActive??{});
  const counts=state.signalCountState;
  if(!counts||typeof counts.byAsset!=='object'||typeof counts.byStrategy!=='object')throw Error('MISSING_SIGNAL_LEDGER');
  const counters={};
  for(const asset of ['BTC','ZEC']){
    const totals=counts.byAsset[asset]??{observations:0,conditionsMet:0,invalidated:0};
    if(!['observations','conditionsMet','invalidated'].every(k=>Number.isSafeInteger(totals[k])&&totals[k]>=0)
      ||totals.conditionsMet>totals.observations||totals.invalidated>totals.observations)throw Error('INVALID_SIGNAL_COUNTERS');
    counters[asset]={observations:totals.observations,conditionsMet:totals.conditionsMet,invalidated:totals.invalidated};
  }
  const attempts=status.notificationAudit?.recentAttempts;
  const naturalReceipts=Array.isArray(attempts)?attempts.filter(row=>
    row.producerBuild===manifest.build&&Date.parse(row.attemptedAt)>=Date.parse(live.deployedAt)&&
    Date.parse(row.completedAt)>=Date.parse(row.attemptedAt)&&row.outcome==="PROVIDER_ACCEPTED"&&
    row.providerCode===200&&row.httpStatus>=200&&row.httpStatus<300&&
    (row.kind!=="CONTROL"||(row.stage==="AUTONOMOUS_NOTICE"&&row.eventId?.startsWith("DESK:")))
  ).map(({kind,stage,eventId,completedAt})=>({kind,stage,completedAt,
    eventDigest:eventId?createHash('sha256').update(JSON.stringify(['juliu',kind,eventId,stage])).digest('hex'):null})):null;
  const minute=(Math.floor(checked/60000)+480)%1440;
  return {paper,retirement,naturalReceipts,activeEvents:active.length,counters,newOpportunityWindow:minute>=1290&&minute<1380,checkedAt:state.checkedAt,deployedAt:live.deployedAt,deploymentId:live.deploymentId,versionId:live.versions[0].id,enabled:state.enabled,assets};
}
async function publicContext(live){
 const news=await requestJson(fetch,config.origin+'/?view=news');
 if(news.build!==manifest.build)throw Error('NEWS_BUILD_MISMATCH');
 const treasury=news.newsContext?.sources?.US_TREASURY_YIELD_DAILY;
 // Keep the observed public batch fixed while the minute scanner consumes it.
 let status,references,bls;
 for(let attempt=0;attempt<6;attempt++){
   if(attempt)await delay(12000);
   status=await requestJson(fetch,config.origin+'/scanner/status',{authorization:'Bearer '+process.env.SCANNER_TOKEN});
   if(status.build!==manifest.build||status.backendIdentity?.matched!==true||!status.diagnostics?.stateReadSucceeded)throw Error('NEWS_OWNER_MISMATCH');
   references=reconcileMacroReferences(news.newsContext?.macroReferences,status,{build:manifest.build});
   const consumed=Date.parse(status.diagnostics.newsConsumption?.consumedAt);
   bls=['BLS_CPI','BLS_PPI','BLS_EMPLOYMENT','BLS_CALENDAR'].map(id=>{
     const row=news.newsContext?.sources?.[id],receipt=status.diagnostics.newsSourceReceipts?.[id];
     const at=Date.parse(row?.fetchedAt),age=Date.now()-at;
     const current=row?.status==='ok'&&receipt?.status==='ok'&&receipt.fetchedAt===row.fetchedAt
       &&at>=Date.parse(live.deployedAt)
       &&consumed>=at&&age>=0&&age<=1200000;
     const matched=Boolean(current&&row.sourceProvenance==='AUTHORIZED_GITHUB_ACTIONS_BLS_RELAY_DELAYED');
     return {id,matched,current:Boolean(current),observedAt:row?.fetchedAt??null,receiptAt:receipt?.fetchedAt??null,transport:row?.sourceProvenance??null};
   });
   if(bls.every(row=>row.current)&&references.passed&&status.diagnostics.newsSourceReceipts?.US_TREASURY_YIELD_DAILY?.fetchedAt===treasury?.fetchedAt)break;
 }
 const consumer=status.diagnostics.newsSourceReceipts?.US_TREASURY_YIELD_DAILY;
 const consumedAt=status.diagnostics.newsConsumption?.consumedAt;
 const sameVersionBatch=treasury?.status==='ok'&&consumer?.status==='ok'&&consumer.fetchedAt===treasury.fetchedAt&&
   Date.parse(treasury.fetchedAt)>=Date.parse(live.deployedAt)&&Date.parse(consumedAt)>=Date.parse(treasury.fetchedAt);

 const after=await servingDeployment();
 if(after.deploymentId!==live.deploymentId)throw Error("DEPLOYMENT_CHANGED_DURING_NEWS_AUDIT");
 console.log(JSON.stringify({scope:"four BLS relay batches",deploymentId:live.deploymentId,build:manifest.build,consumedAt,passed:bls.every(row=>row.matched),consumedAllCurrent:bls.every(row=>row.current),sources:bls}));
 const sameDeployment=Date.parse(references.consumedAt)>=Date.parse(live.deployedAt);
 const macroBatch={...references,sameDeployment,passed:references.passed&&sameDeployment};
 console.log(JSON.stringify({scope:'official macro reference consumption',build:manifest.build,macroBatch}));
 return {sameVersionBatch,consumedAt:consumedAt??null,source:treasury?.sourceProvenance??null,status:treasury?.status??null,http:treasury?.httpStatus??null,fetchedAt:treasury?.fetchedAt??null,
   lastAttempt:treasury?.lastAttemptAt??null,retryAt:treasury?.nextAttemptAt??null,
   failureStage:treasury?.failureStage??null,reason:/^[A-Z0-9_]+$/.test(treasury?.reason)?treasury.reason:null,
   asOf:news.newsContext?.treasuryDaily?.asOf??null};
}
const live=await servingDeployment();
console.log(JSON.stringify({scope:'official daily Treasury production read',deploymentId:live.deploymentId,build:manifest.build,treasury:await publicContext(live)}));
const first=await sample();await delay(65000);const second=await sample();
if(first.deploymentId!==second.deploymentId||Date.parse(second.checkedAt)<=Date.parse(first.checkedAt))throw Error('AUTONOMOUS_PROGRESS_NOT_PROVEN');
console.log(JSON.stringify({scope:'observed model scans only',build:manifest.build,first,second}));

