import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';

const root=new URL('../',import.meta.url),require=createRequire(import.meta.url);
const unit=['test-release-identity.mjs','test-r4-preflight.mjs','test-r5-preflight.mjs','test-news-consumption-receipts.mjs','test-r5-release-intent.mjs','test-r5-guarded-rollback.mjs','test-r5-news-audit.mjs','test-official-bls-relay.mjs','test-official-bls-relay-client.mjs','test-production-parity.mjs','test-transport-references.mjs','test-deployment-convergence.mjs','test-soak-monitor.mjs','test-operations.mjs','test-cost-contract.mjs','test-course-engine.mjs','test-flow-cache-budget.mjs','test-rate-protection.mjs','test-fast-monitor.mjs','test-monitor-coordination.mjs','test-owner-local-dispatch.mjs','test-push-observability.mjs','test-consolidated-cross-module.mjs','test-consolidated-preservation.mjs','test-final-swing-liquidity.mjs','test-market-envelope.mjs','test-multivenue-linkage.mjs','test-public-orderflow.mjs','test-regime-submodels.mjs','test-resilience.mjs','test-response-parser.mjs','test-v20-range.mjs','test-v22-1-repair.mjs','test-v22-durable-structure.mjs','test-v22-integration.mjs','test-v23-lifecycle.mjs','test-v23-preservation.mjs','test-v24-models.mjs','test-v25-reliability.mjs','test-v26-1-data-access.mjs','test-v26-actionable.mjs','test-v27-adaptive-news.mjs','test-v27-news-integration.mjs','test-v27-news-transport.mjs'];
unit.push('test-orderflow-book-fallback.mjs','test-fast-refresh-budget.mjs','test-review-receipt-recovery.mjs','test-current-release.mjs','test-desk-version-equivalence.mjs');
unit.push('test-bls-dispatch.mjs');
unit.push('test-personal-intraday.mjs');
unit.push('test-deployment-secret-file.mjs');
unit.push('test-bls-renewal-observer.mjs');
unit.push('test-collector-pin.mjs');
unit.push('test-macro-reference.mjs','test-macro-reference-cache.mjs','test-macro-worker-integration.mjs');
unit.push('test-desk-dual.mjs','test-desk-autonomy.mjs','test-desk-runtime.mjs');
unit.push('test-observation-window.mjs','test-desk-ai-bridge.mjs','test-desk-market-scanner.mjs','test-desk-owner-release.mjs');
const native=['verify-workerd-full-system.mjs','verify-workerd-fast-monitor.mjs','verify-workerd-owner-local.mjs','verify-workerd-news-runtime.mjs','verify-workerd-monitor-contention.mjs','verify-workerd-owner-identity.mjs','verify-workerd-response-isolation.mjs'];
native.push('verify-workerd-bls-dispatch.mjs');
mkdirSync(new URL('test-results/',root),{recursive:true});
const summary=[];
let binary=process.env.WORKERD_BIN;
if(!process.argv.includes('--unit')&&!binary){
  // Run the native executable: the npm JS launcher does not preserve control fd 3.
  if(process.platform!=='linux'||process.arch!=='x64')throw Error('Native suite requires Linux x64 or explicit WORKERD_BIN');
  binary=require.resolve('@cloudflare/workerd-linux-64/bin/workerd');
}
if(binary&&!existsSync(binary))throw Error('WORKERD_BIN_NOT_FOUND');
for(const suite of [...unit,...(process.argv.includes('--unit')?[]:native)]){
  const p=spawnSync(process.execPath,[new URL('../tests/'+suite,import.meta.url).pathname,...(suite.startsWith('verify-')?[binary]:[])],{cwd:root,encoding:'utf8',timeout:240000,maxBuffer:4*1024*1024,env:{...process.env,CLOUDFLARE_API_TOKEN:'',SCANNER_TOKEN:'',BARK_DEVICE_KEY:'',JIN10_MCP_TOKEN:''}});
  const ok=p.status===0&&!p.error;
  writeFileSync(new URL('test-results/'+suite+'.log',root),(p.stdout||'')+(p.stderr||''));
  summary.push({suite,passed:ok});
  console.log((ok?'PASS ':'FAIL ')+suite);
  if(!ok){console.error((p.stderr||p.stdout||p.error?.code||'TEST_FAILED').slice(-4000));break;}
}
writeFileSync(new URL('test-results/summary.json',root),JSON.stringify({mode:'ISOLATED_FIXTURES_ONLY',productionVerified:false,suites:summary},null,2));
if(summary.some(s=>!s.passed))process.exitCode=1;
