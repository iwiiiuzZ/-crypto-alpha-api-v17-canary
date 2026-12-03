import assert from 'node:assert/strict';
import {assessCurrentRelease} from '../ops/current-release.mjs';
const manifest={build:'known-build',sourceGitBlobSha:'known-blob',stateOwnerContract:'owner-local-dispatch-v1',apiVersion:'7.6.0'};
const baseline={build:manifest.build,sourceGitBlobSha:manifest.sourceGitBlobSha,status:'PRODUCTION_WINDOW_VERIFIED_AWAITING_FINAL_ACCEPTANCE',autonomousWindowPassed:true,deploymentId:'known-deployment',versionId:'known-version',namespaceFingerprint:'aedfbcd14cd1'};
const cloudflare={deploymentId:baseline.deploymentId,singleVersion:true,versions:[{id:baseline.versionId,percentage:100}],bindingMatches:true,binding:{namespaceFingerprint:baseline.namespaceFingerprint}};
const fast={build:manifest.build,apiVersion:manifest.apiVersion,backendIdentity:{matched:true,frontendBuild:manifest.build,stateOwnerBuild:manifest.build,stateOwnerContract:manifest.stateOwnerContract}};
const good={manifest,sourceGitBlobSha:manifest.sourceGitBlobSha,baseline,cloudflare,fast};
assert.equal(assessCurrentRelease(good).alreadyDeployed,true);
const changes=[v=>v.baseline.autonomousWindowPassed=false,v=>v.baseline.status='CANDIDATE',v=>v.sourceGitBlobSha='different',v=>v.baseline.sourceGitBlobSha='different',v=>v.cloudflare.deploymentId='other',v=>v.cloudflare.versions[0].id='other',v=>v.cloudflare.versions[0].percentage=90,v=>v.cloudflare.versions.push({id:'second',percentage:10}),v=>v.cloudflare.singleVersion=false,v=>v.cloudflare.binding.namespaceFingerprint='other',v=>v.fast.backendIdentity.stateOwnerBuild='old',v=>v.fast.backendIdentity.matched=false,v=>v.fast.apiVersion='old'];
for(const change of changes){const value=structuredClone(good);change(value);assert.equal(assessCurrentRelease(value).alreadyDeployed,false);}
assert.equal(assessCurrentRelease({}).alreadyDeployed,false);
console.log(JSON.stringify({passed:true,cases:changes.length+2,scope:'EXACT_SOURCE_IDEMPOTENCY_FAIL_CLOSED_NO_CLOUDFLARE_MUTATION'}));

const {readFileSync} = await import('node:fs');
const predecessor = JSON.parse(readFileSync(new URL('../ops/desk-r9-baseline.json', import.meta.url)));
const evidence = predecessor.autonomousWindowEvidence;
assert.equal(evidence.operationalPassed, true);
for (const name of ['observationWindow','versionIdentity','independentHealth','autonomousSamples','minuteScanner','newEightModelReview','newsConsumer']) {
  assert.equal(evidence.gates[name], true, name);
}
for (const physical of [evidence.before, evidence.after]) {
  assert.equal(physical.deploymentId, predecessor.deploymentId);
  assert.deepEqual(physical.versions, [{id: predecessor.versionId, percentage: 100}]);
  assert.equal(physical.binding.namespaceFingerprint, predecessor.namespaceFingerprint);
}
assert.ok(evidence.samples.length >= 3);
for (const sample of evidence.samples) {
  assert.equal(sample.owner, predecessor.build);
  assert.equal(sample.build, predecessor.build);
  assert.equal(sample.matched && sample.stateReadSucceeded, true);
  assert.ok(Date.parse(sample.lastSuccessfulCycleAt) <= Date.parse(sample.readAt));
}
assert.ok(Date.parse(evidence.samples.at(-1).lastSuccessfulCycleAt) > Date.parse(evidence.samples[0].lastSuccessfulCycleAt));
assert.equal(predecessor.requiredNewsCoveragePassed, false);
assert.deepEqual(evidence.unavailableSources, ['US_TREASURY_YIELD_DAILY']);
assert.equal(evidence.result, 'DEGRADED');
console.log('PASS recorded r9 physical scanner window and outstanding source failure');

const {postflightObservation} = await import('../ops/desk-release.mjs');
const start = Date.parse(evidence.samples[0].readAt);
const observe = (previous, t, physical = evidence.before, now = t) =>
  postflightObservation(previous, physical, new Date(t).toISOString(), now);
const first = observe(null, start);
assert.equal(first.count, 1);
assert.equal(observe(first, start, evidence.after, start + 15_000).count, 1);
assert.equal(observe(first, start + 15_000).count, 2);
assert.equal(observe(first, start - 1).count, 1);
assert.equal(observe(first, start + 15_000, {...evidence.before, deploymentId: 'changed'}).count, 1);
assert.equal(observe(first, start + 15_000, {...evidence.before, versions: [{id: 'other', percentage: 100}]}).count, 1);
assert.equal(observe(first, start, evidence.before, start + 60_000), null);
assert.equal(observe(first, start, evidence.before, start - 1), null);
assert.equal(observe(first, start, {...evidence.before, versions: [{id: first.versionId, percentage: 50}]}), null);
console.log('PASS deployment convergence excludes cached, stale and mixed physical observations');

const {ownsDeployment}=await import('../ops/promote-desk-version.mjs');
assert.equal(ownsDeployment(evidence.before,predecessor,predecessor.versionId,predecessor.deploymentId),true);
for(const modify of [s=>s.deploymentId='other',s=>s.versions[0].id='other',s=>s.versions[0].percentage=99,
 s=>s.versions.push(s.versions[0]),s=>s.binding.namespaceFingerprint='other',s=>s.bindingMatches=false]){
 const snapshot=structuredClone(evidence.before);modify(snapshot);
 assert.equal(ownsDeployment(snapshot,predecessor,predecessor.versionId,predecessor.deploymentId),false);
}

const {mkdtempSync,writeFileSync,readFileSync:read,rmSync}=await import('node:fs');
const {tmpdir}=await import('node:os');
const {join}=await import('node:path');
const {pathToFileURL}=await import('node:url');
const dir=mkdtempSync(join(tmpdir(),'desk-promotion-'));
const receipt=JSON.parse(read(new URL('./baselines/r10-staged-version.json',import.meta.url)));
const previousFetch=globalThis.fetch;
try{
 writeFileSync(join(dir,'desk-staged-version.json'),JSON.stringify(receipt));
 for(const file of ['promote-desk-version.mjs'])
   writeFileSync(join(dir,file),read(new URL('../ops/'+file,import.meta.url)));
 writeFileSync(join(dir,'desk-content-audit.mjs'),'export async function versionModules(){return globalThis.deskTest.modules}');
 writeFileSync(join(dir,'diagnostics.mjs'),'export async function cloudflareSnapshot(){return globalThis.deskTest.snap};export async function requestJson(){return globalThis.deskTest.scanner}');
 writeFileSync(join(dir,'desk-release.mjs'),'export async function deskPostflight(){await globalThis.deskTest.postflight()}');
 const {promoteDeskVersion}=await import(pathToFileURL(join(dir,'promote-desk-version.mjs')));
 for(const scenario of ['success','rollback','concurrent','wrong-content']){
   const writes=[];
   const state=globalThis.deskTest={snap:structuredClone(evidence.before),modules:scenario==='wrong-content'?[]:receipt.modules,
     scanner:{build:predecessor.build,backendIdentity:{matched:true},diagnostics:{stateReadSucceeded:true}},
     postflight(){if(scenario==='concurrent')state.snap.deploymentId='third-party';if(scenario!=='success')throw Error('synthetic postflight failure')}};
   globalThis.fetch=async(url,options)=>{
     assert.equal(options.method,'POST');
     const versions=JSON.parse(options.body).versions,version=versions[0].version_id;
     writes.push(version);
     const id='test-deployment-'+writes.length;
     state.snap={...state.snap,deploymentId:id,versions:[{id:version,percentage:100}]};
     return Response.json({success:true,result:{id}});
   };
   const invoke=()=>promoteDeskVersion({accountId:'test',worker:'test'}, {sourceGitBlobSha:receipt.sourceBlob},predecessor,{});
   if(scenario==='success')await invoke();else await assert.rejects(invoke);
   assert.deepEqual(writes,scenario==='rollback'?[receipt.candidateVersion,receipt.liveVersion]:scenario==='wrong-content'?[]:[receipt.candidateVersion],scenario);
 }
}finally{globalThis.fetch=previousFetch;delete globalThis.deskTest;rmSync(dir,{recursive:true,force:true});}
console.log('PASS guarded promotion, restoration, concurrent ownership and staged byte mismatch');
