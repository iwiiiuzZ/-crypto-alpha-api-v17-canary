import assert from 'node:assert/strict';
import vm from 'node:vm';
import {fixture} from './v24-fixtures.mjs';
let passed=0,failed=0;const cases=[];
async function test(name,fn){try{await fn();passed++;cases.push({name,passed:true});}catch(e){failed++;cases.push({name,passed:false,error:e.message});console.error(name,e.stack);}}
function setup(){const f=fixture();f.c.TextDecoder=TextDecoder;f.c.Intl=Intl;
 const t=vm.runInContext('({boundedNewsFetch,coordinatedNewsContext,loadJin10,newsFailure})',f.c),db=new Map();
 const owner={env:{},ctx:{storage:{get:async k=>db.get(k),put:async(k,v)=>db.set(k,structuredClone(v))}}};
 return {f,t,db,owner};}
function feed(f){return `<rss><channel><item><title>ZEC news</title><link>https://example.org/news</link><pubDate>${new Date(f.now()).toUTCString()}</pubDate></item></channel></rss>`;}
function reply(f,u){return new Response(u.endsWith('.ics')?'BEGIN:VCALENDAR\nEND:VCALENDAR':feed(f));}
await test('network exception is classified without publishing secret or fabricated HTTP status',async()=>{const {f,t,owner}=setup();f.c.fetch=async()=>{throw new TypeError('fetch failed https://secret.example/?token=sk-private-value');};const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.COINDESK.reason,'SOURCE_NETWORK_OR_RUNTIME_ERROR');assert.equal(r.sources.COINDESK.httpStatus,null);assert.equal(r.sources.COINDESK.failureStage,'CONNECT');assert.ok(!JSON.stringify(r).includes('sk-private'));});
await test('429 releases response and respects explicit retry-after',async()=>{const {f,t,owner}=setup();f.c.fetch=async u=>u.includes('coindesk')?new Response('limited',{status:429,headers:{'retry-after':'1200'}}):reply(f,u);const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.COINDESK.httpStatus,429);assert.ok(Date.parse(r.sources.COINDESK.nextAttemptAt)>=f.now()+1200000);assert.equal(r.sources.BLS_CPI.status,'ok');});
await test('Treasury retries at failure backoff expiry and caches a recovered daily feed',async()=>{
 const {f,t,owner}=setup();
 let attempts=0;
 f.c.fetch=async url=>{
   if(!url.includes('treasury.gov')) return reply(f,url);
   attempts++;
   return attempts===1?new Response('busy',{status:503}):new Response('Date,2 Yr,10 Yr\n10/01/2026,4.10,4.20');
 };
 const first=await t.coordinatedNewsContext(owner);
 const due=Date.parse(first.sources.US_TREASURY_YIELD_DAILY.nextAttemptAt);
 assert.equal(first.sources.US_TREASURY_YIELD_DAILY.status,'unavailable');
 assert.ok(due>f.now());
 f.advance(due-f.now()-1);
 await t.coordinatedNewsContext(owner);
 assert.equal(attempts,1);
 f.advance(1);
 const recovered=await t.coordinatedNewsContext(owner);
 assert.equal(attempts,2);
 assert.equal(recovered.sources.US_TREASURY_YIELD_DAILY.status,'ok');
 f.advance(120000);
 await t.coordinatedNewsContext(owner);
 assert.equal(attempts,2);
});
await test('Treasury monthly 404 recovers only from fresh official annual data',async()=>{
 for(const [code,annual,expected] of [[404,'10/01/2026','ok'],[404,'01/01/2025','unavailable'],[429,'10/01/2026','unavailable']]){
  const {f,t,owner}=setup();let annualReads=0;
  f.c.fetch=async url=>{
    if(!url.includes('treasury.gov'))return reply(f,url);
    if(url.includes('current-month'))return new Response(null,{status:code});
    assert.ok(url.endsWith('/par-yield-curve-rates-2026.csv'));annualReads++;
    return new Response('Date,2 Yr,10 Yr\n'+annual+',4.1,4.2');
  };
  const news=await t.coordinatedNewsContext(owner);
  const row=news.sources.US_TREASURY_YIELD_DAILY;
  assert.equal(row.status,expected);assert.equal(annualReads,code===429?0:1);
  if(expected==='ok')assert.equal(row.sourceProvenance,'OFFICIAL_TREASURY_ANNUAL_CSV');
 }
});
await test('Treasury falls back to validated official daily JSON when both CSV paths are missing',async()=>{
 for(const scenario of ['valid','incomplete','mismatchedDate','missingYield','stale','future','rateLimited']){
  const {f,t,owner}=setup();let jsonReads=0;
  f.c.fetch=async url=>{
   if(!url.includes('treasury.gov'))return reply(f,url);
   if(url.endsWith('.csv'))return new Response(null,{status:scenario==='rateLimited'?429:404});
   assert.equal(url,'https://home.treasury.gov/api/rates/daily_treasury_yield_curve/current.json');jsonReads++;
   const date=scenario==='stale'?['2025-01-01','01/01/2025']:scenario==='future'?['2027-01-01','01/01/2027']:['2026-10-01','10/01/2026'];
   return Response.json({legacy_type:'daily_treasury_yield_curve',complete:scenario!=='incomplete',effective_date:date[0],
    current:{Date:scenario==='mismatchedDate'?'10/02/2026':date[1],'2 Yr':'4.86','10 Yr':scenario==='missingYield'?null:'5.08'}});
  };
  const result=await t.coordinatedNewsContext(owner),receipt=result.sources.US_TREASURY_YIELD_DAILY;
  assert.equal(jsonReads,scenario==='rateLimited'?0:1);
  assert.equal(receipt.status,scenario==='valid'?'ok':'unavailable');
  if(scenario==='valid'){assert.equal(receipt.sourceProvenance,'OFFICIAL_TREASURY_DAILY_JSON');assert.equal(result.treasuryDaily.yield10yPct,5.08);assert.equal(result.treasuryDaily.previousAsOf,null);}
 }
});
await test('BLS calendar refreshes before the twenty-minute consumption limit',async()=>{
 const {f,t,owner}=setup();let reads=0;
 f.c.fetch=async url=>{if(url.endsWith('bls.ics'))reads++;return reply(f,url);};
 await t.coordinatedNewsContext(owner);
 f.advance(899000);await t.coordinatedNewsContext(owner);assert.equal(reads,1);
 f.advance(1000);const result=await t.coordinatedNewsContext(owner);assert.equal(reads,2);
 assert.equal(Date.parse(result.sources.BLS_CALENDAR.fetchedAt),f.now());
});
await test('upstream response success is retained when XML parsing fails',async()=>{const {f,t,owner}=setup();f.c.fetch=async u=>u.includes('coindesk')?new Response('<html>unavailable</html>'):reply(f,u);const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.COINDESK.httpStatus,200);assert.equal(r.sources.COINDESK.reason,'NOT_A_NEWS_FEED');assert.equal(r.sources.COINDESK.failureStage,'PARSE');});
await test('cold refresh limits simultaneous source requests to three',async()=>{const {f,t,owner}=setup();let active=0,max=0;f.c.fetch=async u=>{max=Math.max(max,++active);await new Promise(r=>setTimeout(r,3));active--;return reply(f,u);};const r=await t.coordinatedNewsContext(owner);assert.equal(max,3);assert.equal(r.sources.COINDESK.status,'ok');assert.equal(r.sources.BLS_CALENDAR.status,'ok');});
await test('hotfix bypasses old generic-error backoff once then obeys new TTL',async()=>{const {f,t,owner,db}=setup();db.set('news:context:v27',{records:{COINDESK:{status:'unavailable',reason:'SOURCE_FETCH_FAILED',nextAttemptAt:f.now()+3600000,lastAttemptAt:new Date(f.now()).toISOString()}}});let reads=0;f.c.fetch=async u=>{if(u.includes('coindesk'))reads++;return reply(f,u);};const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.COINDESK.status,'ok');assert.equal(r.sources.COINDESK.transportRevision,'27.0.2');await t.coordinatedNewsContext(owner);assert.equal(reads,1);});
await test('401 reports actual Jin10 initialization stage and does not retry before backoff',async()=>{const {f,t,owner}=setup();owner.env.JIN10_MCP_TOKEN='synthetic-token';let attempts=0;f.c.fetch=async(u,o)=>{if(u.includes('jin10')){attempts++;return new Response('denied',{status:401});}return reply(f,u);};const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.JIN10.httpStatus,401);assert.equal(r.sources.JIN10.failureStage,'initialize:RESPONSE_HEADERS');assert.equal(r.sources.JIN10.reason,'SOURCE_AUTH_OR_ACCESS_DENIED');assert.equal(r.coverage.jin10Connected,false);await t.coordinatedNewsContext(owner);assert.equal(attempts,1);});
await test('mid-handshake connection failure never reuses prior HTTP200 as current status',async()=>{const {f,t,owner}=setup();owner.env.JIN10_MCP_TOKEN='synthetic-token';f.c.fetch=async(u,o)=>{if(!u.includes('jin10'))return reply(f,u);const b=JSON.parse(o.body);if(b.method==='initialize')return Response.json({jsonrpc:'2.0',id:1,result:{protocolVersion:'2025-03-26'}});throw new TypeError('network failed');};const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.JIN10.httpStatus,null);assert.equal(r.sources.JIN10.failureStage,'notifications/initialized:CONNECT');assert.ok(r.sources.JIN10.handshakeAt);assert.equal(r.coverage.jin10Connected,false);});
await test('successful official-shaped flash response records handshake, HTTP and real publication separately',async()=>{const {f,t,owner}=setup();owner.env.JIN10_MCP_TOKEN='synthetic-token';f.c.fetch=async(u,o)=>{if(!u.includes('jin10'))return reply(f,u);const b=JSON.parse(o.body);let result={};if(b.method==='initialize')result={protocolVersion:'2025-03-26'};if(b.method==='notifications/initialized')return new Response(null,{status:202});if(b.method==='tools/list')result={tools:[{name:'list_flash',inputSchema:{properties:{}}}]};if(b.method==='tools/call')result={structuredContent:{status:200,data:{items:[{title:'ZEC exchange news',time:new Date(f.now()-120000).toISOString(),url:'https://flash.jin10.com/detail/test'}]}}};return Response.json({jsonrpc:'2.0',id:b.id,result});};const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.JIN10.status,'ok');assert.equal(r.sources.JIN10.httpStatus,200);assert.ok(r.sources.JIN10.handshakeAt);assert.notEqual(r.sources.JIN10.latestPublishedAt,r.sources.JIN10.fetchedAt);assert.equal(r.coverage.jin10Connected,true);});
await test('all malformed flash timestamps cannot be reported as a working Jin10 news feed',async()=>{const {f,t,owner}=setup();owner.env.JIN10_MCP_TOKEN='synthetic-token';f.c.fetch=async(u,o)=>{if(!u.includes('jin10'))return reply(f,u);const b=JSON.parse(o.body);let result={};if(b.method==='initialize')result={protocolVersion:'2025-03-26'};if(b.method==='notifications/initialized')return new Response(null,{status:202});if(b.method==='tools/list')result={tools:[{name:'list_flash',inputSchema:{properties:{}}}]};if(b.method==='tools/call')result={structuredContent:{status:200,data:{items:[{title:'ZEC news',time:'2026-10-02 09:00:00',url:'https://flash.jin10.com/detail/test'}]}}};return Response.json({jsonrpc:'2.0',id:b.id,result});};const r=await t.coordinatedNewsContext(owner);assert.equal(r.sources.JIN10.reason,'JIN10_NO_VALID_TIMESTAMPED_ITEMS');assert.equal(r.sources.JIN10.httpStatus,200);assert.equal(r.coverage.jin10Connected,false);});
await test('fetch and body timeouts are bounded and distinguishable from access denial',async()=>{const {f,t}=setup();f.c.fetch=async(u,o)=>new Promise((resolve,reject)=>o.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError'))));await assert.rejects(()=>t.boundedNewsFetch('https://example.org',{},100,5),e=>e.message==='SOURCE_TIMEOUT'&&e.stage==='CONNECT'&&e.httpStatus===null);});
await test('Cloudflare-compatible manual mode reaches a feed without error-mode construction',async()=>{const {f,t}=setup();f.c.fetch=async(u,o)=>{assert.equal(o.redirect,'manual');return new Response('feed');};assert.equal((await t.boundedNewsFetch('https://example.org/feed')).text,'feed');});
await test('unsupported runtime redirect option is not mislabeled as real upstream redirect',()=>{const {t}=setup(),e=t.newsFailure(new TypeError('Invalid redirect value, must be one of follow or manual (error won\'t be implemented)'),'CONNECT');assert.equal(e.message,'SOURCE_RUNTIME_REDIRECT_OPTION_UNSUPPORTED');assert.equal(e.httpStatus,null);});
await test('same-origin HTTPS public canonical redirect is inspected and followed',async()=>{const {f,t}=setup();let calls=0;f.c.fetch=async(u,o)=>{calls++;assert.equal(o.redirect,'manual');return calls===1?new Response(null,{status:301,headers:{location:'/canonical'}}):new Response('feed');};assert.equal((await t.boundedNewsFetch('https://example.org/feed')).text,'feed');assert.equal(calls,2);});
await test('Bearer never follows a cross-origin redirect',async()=>{const {f,t}=setup();let calls=0;f.c.fetch=async()=>{calls++;return new Response(null,{status:307,headers:{location:'https://other.example/mcp'}});};await assert.rejects(()=>t.boundedNewsFetch('https://mcp.jin10.com/mcp',{method:'POST',headers:{authorization:'Bearer synthetic'}}),e=>e.message==='SOURCE_REDIRECT_TARGET_NOT_ALLOWED'&&e.httpStatus===307);assert.equal(calls,1);});
await test('HTTPS redirects cannot downgrade or carry URL credentials',async()=>{for(const location of ['http://example.org/feed','https://u:p@example.org/feed']){const {f,t}=setup();f.c.fetch=async()=>new Response(null,{status:302,headers:{location}});await assert.rejects(()=>t.boundedNewsFetch('https://example.org/feed'),/SOURCE_REDIRECT_TARGET_NOT_ALLOWED/);}});
await test('MCP POST 307 retains request method body and same-origin authentication',async()=>{const {f,t}=setup();let calls=0;f.c.fetch=async(u,o)=>{calls++;assert.equal(o.method,'POST');assert.equal(o.body,'synthetic-body');assert.equal(o.headers.authorization,'Bearer synthetic');return calls===1?new Response(null,{status:307,headers:{location:'/mcp/'}}):new Response('ok');};assert.equal((await t.boundedNewsFetch('https://mcp.jin10.com/mcp',{method:'POST',body:'synthetic-body',headers:{authorization:'Bearer synthetic'}})).text,'ok');assert.equal(calls,2);});
await test('MCP POST 303 cannot silently become GET or replay under changed semantics',async()=>{const {f,t}=setup();let calls=0;f.c.fetch=async()=>{calls++;return new Response(null,{status:303,headers:{location:'/login'}});};await assert.rejects(()=>t.boundedNewsFetch('https://mcp.jin10.com/mcp',{method:'POST'}),/SOURCE_REDIRECT_METHOD_CHANGE_NOT_ALLOWED/);assert.equal(calls,1);});
await test('redirect loop stops after two followed hops',async()=>{const {f,t}=setup();let calls=0;f.c.fetch=async()=>{calls++;return new Response(null,{status:302,headers:{location:'/loop'}});};await assert.rejects(()=>t.boundedNewsFetch('https://example.org/feed'),/SOURCE_REDIRECT_LIMIT_EXCEEDED/);assert.equal(calls,3);});
console.log(JSON.stringify({suite:'v27-news-transport',passed,failed,cases,liveJin10AuthorizationVerified:false},null,2));process.exitCode=failed?1:0;
