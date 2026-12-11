import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createHash,webcrypto} from 'node:crypto';

const bytes=fs.readFileSync(new URL('../main-v188.js',import.meta.url));
const manifest=JSON.parse(fs.readFileSync(new URL('./release-manifest.json',import.meta.url)));
const digest=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
assert.equal(digest,manifest.sourceGitBlobSha);
for(const asset of ['BTC','ZEC']){
 const contract=asset+'-USDT-SWAP', upstream=[];
 // Exercise failure paths in this isolated reader only. All prices and timestamps come from OKX.
 const publicRead=async(input,init)=>{
  const u=new URL(input);
  assert.equal(u.origin,'https://www.okx.com');
  assert.equal(init?.method??'GET','GET');
  if(['/api/v5/market/trades','/api/v5/market/books'].includes(u.pathname))
   return Response.json({code:'0',data:[]});
  assert.ok(['/api/v5/market/history-trades','/api/v5/market/books-full','/api/v5/public/mark-price'].includes(u.pathname));
  if(u.pathname.startsWith('/api/v5/market/'))assert.equal(u.searchParams.get('instId'),contract);
  const response=await fetch(u,{...init,redirect:'error'});upstream.push({path:u.pathname,status:response.status});return response;
 };
 const ctx=vm.createContext({Date,console,URL,URLSearchParams,Request,Response,Headers,AbortController,setTimeout,clearTimeout,structuredClone,crypto:webcrypto,fetch:publicRead});
 vm.runInContext(bytes.toString().replaceAll('export class ','class ').replaceAll('export function ','function ').replace('export default {','globalThis.worker={')+'\nglobalThis.check=verifyOkxScannerPrice;',ctx);
 try{
  const price=await ctx.check(asset+'USDT');
  assert.ok(price.verification?.passed && price.last>0 && price.bid>0 && price.ask>=price.bid);
  assert.ok(upstream.some(x=>x.path.endsWith('/history-trades')&&x.status===200));
  assert.ok(upstream.some(x=>x.path.endsWith('/books-full')&&x.status===200));
  console.log(JSON.stringify({asset,contract,source:digest,verifiedAt:price.verification.checkedAt,last:price.last,bid:price.bid,ask:price.ask,tradeAt:price.lastTradeTimestamp,bookAt:price.bookTimestamp,upstream}));
 }catch(error){console.error(JSON.stringify({asset,source:digest,upstream,error:error.message}));process.exitCode=1;}
}
