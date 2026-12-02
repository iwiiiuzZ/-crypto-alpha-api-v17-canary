import fs from 'node:fs';
import {cloudflareSnapshot,requestJson} from './diagnostics.mjs';
import {versionModules} from './desk-content-audit.mjs';
import {deskPostflight} from './desk-release.mjs';

export function ownsDeployment(snapshot,baseline,version,id){
  return !!id && snapshot.deploymentId===id && snapshot.singleVersion===true &&
    snapshot.versions?.length===1 && snapshot.versions[0].percentage===100 && snapshot.versions[0].id===version &&
    snapshot.bindingMatches===true && snapshot.binding?.namespaceFingerprint===baseline.namespaceFingerprint;
}
export async function promoteDeskVersion(config,manifest,baseline,env=process.env){
  const receipt=JSON.parse(fs.readFileSync(new URL('./desk-staged-version.json',import.meta.url)));
  const token=env.CLOUDFLARE_API_TOKEN;
  if(receipt.sourceBlob!==manifest.sourceGitBlobSha || receipt.liveVersion!==baseline.versionId ||
     receipt.liveDeployment!==baseline.deploymentId || receipt.candidateVersion===receipt.liveVersion)
    throw Error('STALE_STAGING_RECEIPT');
  const modules=await versionModules(config,receipt.candidateVersion,token);
  if(!modules.length || JSON.stringify(modules)!==JSON.stringify(receipt.modules))throw Error('STAGED_MODULE_MISMATCH');
  const snapshot=()=>cloudflareSnapshot(fetch,config,token);
  const endpoint='https://api.cloudflare.com/client/v4/accounts/'+config.accountId+'/workers/scripts/'+config.worker+'/deployments';
  async function switchTo(version,message){
    const response=await fetch(endpoint,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
      body:JSON.stringify({strategy:'percentage',versions:[{version_id:version,percentage:100}],annotations:{'workers/message':message}}),
      redirect:'error',signal:AbortSignal.timeout(30000)});
    if(!response.ok)throw Error('DESK_SWITCH_HTTP_'+response.status);
    const data=await response.json();
    if(!data.success || !data.result?.id)throw Error('DESK_SWITCH_RECEIPT_MISSING');
    return data.result.id;
  }
  if(!ownsDeployment(await snapshot(),baseline,receipt.liveVersion,receipt.liveDeployment))throw Error('LIVE_CHANGED_BEFORE_SWITCH');
  const id=await switchTo(receipt.candidateVersion,'Publish byte-verified BTC/ZEC desk version');
  console.log(JSON.stringify({stage:'desk-promoted',deploymentId:id,versionId:receipt.candidateVersion}));
  try{
    await deskPostflight(config,manifest,env);
    if(!ownsDeployment(await snapshot(),baseline,receipt.candidateVersion,id))throw Error('CANDIDATE_DEPLOYMENT_CHANGED');
  }catch(error){
    if(!ownsDeployment(await snapshot(),baseline,receipt.candidateVersion,id))throw Error('CONCURRENT_DEPLOYMENT_NO_AUTOMATIC_ROLLBACK',{cause:error});
    const restored=await switchTo(receipt.liveVersion,'Restore verified predecessor after failed desk postflight');
    if(!ownsDeployment(await snapshot(),baseline,receipt.liveVersion,restored))throw Error('DESK_RESTORATION_NOT_VERIFIED',{cause:error});
    const scanner=await requestJson(fetch,config.origin+'/scanner/status',{authorization:'Bearer '+env.SCANNER_TOKEN});
    if(scanner.build!==baseline.build||!scanner.backendIdentity?.matched||!scanner.diagnostics?.stateReadSucceeded)
      throw Error('RESTORED_OWNER_NOT_VERIFIED',{cause:error});
    console.log(JSON.stringify({stage:'desk-restored',deploymentId:restored,versionId:receipt.liveVersion}));
    throw error;
  }
}
