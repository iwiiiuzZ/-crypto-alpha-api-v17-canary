import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {validateTarget,wranglerCLI} from './deployment.mjs';
import {cloudflareSnapshot} from './diagnostics.mjs';
import {ownsDeployment} from './promote-desk-version.mjs';
import {versionModules} from './desk-content-audit.mjs';
import {requestJson} from './diagnostics.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(name,import.meta.url)));
const config=read('./config.json'), baseline=read('./desk-production-baseline.json'), manifest=read('./release-manifest.json');
const digest=(bytes,algorithm='sha256')=>createHash(algorithm).update(bytes).digest('hex');
const source=fs.readFileSync('main-v188.js');
const blob=digest(Buffer.concat([Buffer.from('blob '+source.length+'\0'),source]),'sha1');
if(blob!==manifest.sourceGitBlobSha || digest(fs.readFileSync('wrangler.jsonc'))!==manifest.wranglerSha256 ||
   manifest.priorLiveBuild!==baseline.build || manifest.status!=='CANDIDATE_NOT_DEPLOYED')throw Error('CANDIDATE_IDENTITY_MISMATCH');
validateTarget(read('../wrangler.jsonc'),config,process.env.CLOUDFLARE_ACCOUNT_ID);
const token=process.env.CLOUDFLARE_API_TOKEN;
async function verifyStagingPredecessor(){
 const [live,status]=await Promise.all([
  cloudflareSnapshot(fetch,config,token),
  requestJson(fetch,config.origin+'/scanner/status',{authorization:'Bearer '+process.env.SCANNER_TOKEN})
 ]);
 if(!ownsDeployment(live,baseline,baseline.versionId,baseline.deploymentId) ||
    status.build!==baseline.build || status.backendIdentity?.stateOwnerBuild!==baseline.build ||
    status.backendIdentity?.matched!==true || status.diagnostics?.stateReadSucceeded!==true)
   throw Error('STAGING_PREDECESSOR_CHANGED');
}
await verifyStagingPredecessor();
const url='https://api.cloudflare.com/client/v4/accounts/'+config.accountId+'/workers/scripts/'+config.worker+'/versions';
const tag='dt-'+blob.slice(0,12);
async function versions(){
 const data=await requestJson(fetch,url,{authorization:'Bearer '+token});
 if(!data.success||!Array.isArray(data.result?.items))throw Error('VERSION_LIST_UNAVAILABLE');
 return data.result.items.filter(v=>v.annotations?.['workers/tag']===tag);
}
const matches=await versions();
if(matches.length>1)throw Error('AMBIGUOUS_STAGE_VERSION');
const out=fs.mkdtempSync(path.join(os.tmpdir(),'desk-version-'));
try{
 const args=['versions','upload','--config','wrangler.jsonc','--keep-vars','--outdir',out,'--tag',tag,'--message','BTC/ZEC candidate '+blob];
 if(matches.length)args.push('--dry-run');
 execFileSync(process.execPath,[wranglerCLI(),...args],{stdio:'inherit',env:{...process.env,CI:'true',CLOUDFLARE_ACCOUNT_ID:config.accountId}});
 const tagged=await versions();
 if(tagged.length!==1)throw Error('STAGED_VERSION_UNCONFIRMED');
 const version=tagged[0].id;
 const modules=await versionModules(config,version,token);
 for(const m of modules){
   if(path.basename(m.name)!==m.name || digest(fs.readFileSync(path.join(out,m.name)))!==m.digest)throw Error('STAGED_BYTES_MISMATCH');
 }
 await verifyStagingPredecessor();
 console.log(JSON.stringify({stage:'staged-desk-version',candidateVersion:version,sourceBlob:blob,modules,liveVersion:baseline.versionId,
    liveDeployment:baseline.deploymentId,productionTrafficSwitched:false}));
}finally{fs.rmSync(out,{recursive:true,force:true});}
