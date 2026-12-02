import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash, createCipheriv, createDecipheriv, randomBytes, scryptSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {cloudflareSnapshot,requestJson} from './diagnostics.mjs';

const magic=Buffer.from('JULIU-DO-1\n');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function key(secret,salt){
  if(!secret || Buffer.byteLength(secret)<32)throw Error('BACKUP_KEY_MISSING_OR_SHORT');
  return scryptSync(secret,salt,32);
}
export function seal(plain,secret){
  const salt=randomBytes(16),iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key(secret,salt),iv);
  cipher.setAAD(magic);
  const body=Buffer.concat([cipher.update(plain),cipher.final()]);
  return Buffer.concat([magic,salt,iv,cipher.getAuthTag(),body]);
}
export function unseal(data,secret){
  if(!data.subarray(0,magic.length).equals(magic))throw Error('INVALID_BACKUP_HEADER');
  const at=magic.length;
  const decipher=createDecipheriv('aes-256-gcm',key(secret,data.subarray(at,at+16)),data.subarray(at+16,at+28));
  decipher.setAAD(magic);
  decipher.setAuthTag(data.subarray(at+28,at+44));
  return Buffer.concat([decipher.update(data.subarray(at+44)),decipher.final()]);
}
async function run(){
  const dest=process.argv[2],secret=process.env.SCANNER_TOKEN;
  if(!dest)throw Error('OUTPUT_PATH_REQUIRED');
  if(process.argv[3]==='decrypt'){
    const plain=unseal(await fs.readFile(dest),secret);
    await fs.writeFile(process.argv[4],plain,{mode:0o600,flag:'wx'});
    return;
  }
  const cfg=JSON.parse(await fs.readFile(new URL('./config.json',import.meta.url)));
  const baseline=JSON.parse(await fs.readFile(new URL('./desk-production-baseline.json',import.meta.url)));
  const token=process.env.CLOUDFLARE_API_TOKEN;
  const headers={authorization:'Bearer '+token};
  async function verifyIdentity(){
    const physical=await cloudflareSnapshot(fetch,cfg,token);
    if(!physical.singleVersion||!physical.bindingMatches||physical.deploymentId!==baseline.deploymentId||
       physical.versions[0]?.id!==baseline.versionId||physical.binding.namespaceFingerprint!==baseline.namespaceFingerprint)
      throw Error('SOURCE_DEPLOYMENT_CHANGED');
  }
  await verifyIdentity();
  const base='https://api.cloudflare.com/client/v4/accounts/'+cfg.accountId+'/workers';
  const settings=await requestJson(fetch,base+'/scripts/'+cfg.worker+'/settings',headers);
  const ns=settings.result?.bindings?.find(b=>b.name===cfg.stateBinding)?.namespace_id;
  if(!ns||hash(ns).slice(0,12)!==baseline.namespaceFingerprint)throw Error('SOURCE_NAMESPACE_CHANGED');
  const response=await fetch(base+'/durable_objects/namespaces/'+encodeURIComponent(ns)+'/export?durable_object_name=crypto-alpha-primary&jurisdiction=none',
    {headers,redirect:'error',signal:AbortSignal.timeout(180000)});
  if(!response.ok){
    const error=await response.json().catch(()=>null);
    for(const row of error?.errors||[]){
      const detail=String(row.message||'').replace(/[a-f0-9]{16,}/gi,'[id]').slice(0,200);
      console.error(JSON.stringify({stage:'export',http:response.status,code:row.code,detail}));
    }
    throw Error('EXPORT_HTTP_'+response.status);
  }
  const plain=Buffer.from(await response.arrayBuffer());
  const encrypted=seal(plain,secret);
  const restored=unseal(encrypted,secret);
  if(!restored.equals(plain))throw Error('BACKUP_ROUNDTRIP_FAILED');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'juliu-backup-'));
  try{
    const copy=path.join(dir,'restored.zip');
    await fs.writeFile(copy,restored,{mode:0o600});
    const check=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./check-desk-export.py',import.meta.url)),copy],{encoding:'utf8'}));
    await verifyIdentity();
    await fs.writeFile(dest,encrypted,{mode:0o600,flag:'wx'});
    console.log(JSON.stringify({capturedAt:new Date().toISOString(),deploymentId:baseline.deploymentId,versionId:baseline.versionId,
      namespaceFingerprint:baseline.namespaceFingerprint,archiveSha256:hash(plain),encryptedSha256:hash(encrypted),...check}));
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)await run();
