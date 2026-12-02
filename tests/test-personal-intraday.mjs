import assert from 'node:assert/strict';
import {intradaySession,intradaySetups} from '../modules/desk-intraday.mjs';
import {marketPushAllowed} from '../modules/desk-market-scanner.mjs';
for(const [clock,state] of [['13:29','MONITOR'],['13:30','ENTRY'],['14:59','ENTRY'],['15:00','MANAGE'],['15:29','MANAGE'],['15:30','CLOSE'],['15:31','MONITOR']]){
 assert.equal(intradaySession(Date.parse('2026-11-29T'+clock+':00Z')),state);
}
const now=Date.parse('2026-11-29T13:30:00Z');
for(const asset of ['BTC','ZEC']){
 assert.equal(intradaySetups(asset,{},now).filter(r=>r.executionPermission===false).length,5);
 const event={asset,timeframe:'15m',kind:'UPPER_WICK',confirmedAt:new Date(now).toISOString(),evidence:{sweep:true,volumeRatio:1.5}};
 assert.equal(marketPushAllowed(event,now),false);
 assert.equal(marketPushAllowed({...event,timeframe:'1h'},now),true);
 assert.equal(marketPushAllowed({...event,timeframe:'4h',evidence:{sweep:false,volumeRatio:3}},now),false);
 assert.equal(marketPushAllowed({...event,kind:'RANGE_VOLUME_SHOCK'},now),true);
 assert.equal(marketPushAllowed({...event,kind:'RANGE_VOLUME_SHOCK'},now+300001),false);
 const night=now+7200000;
 assert.equal(marketPushAllowed({...event,timeframe:'4h',confirmedAt:new Date(night).toISOString()},night),false);
}
console.log('PASS intraday schedule, two-asset coverage, stale-event rejection, quiet hours and market escalation');

// Each model receives its own closed price sequence. A price setup still needs
// the live funding, tape and book review before it can reach the third stage.
const t=Date.parse('2026-07-07T14:15:00Z');
const makeFrame=(interval,count,bar)=>{
 const end=Math.floor(t/interval)*interval;
 return {status:'ok',quality:{passed:true},recentCandles:Array.from({length:count},(_,i)=>({
  ts:new Date(end-(count-i)*interval).toISOString(),confirmed:true,volume:100,...bar(i)
 }))};
};
function priceFixture(model,short){
 const trend=i=>({o:80+i*.2,c:81+i*.2,h:82+i*.2,l:79+i*.2});
 const hourly=makeFrame(3600000,100,trend);
 hourly.recentCandles[50].h=135; // An overhead pivot known before the setup.
 const four=makeFrame(14400000,60,trend);
 const fifteen=makeFrame(900000,145,i=>{
  if(model==='DT03'){
   const width=i>=131?.2:2;
   const amplitude=i>=131?.01:1;
   const c=100+(i%2?amplitude:-amplitude);
   return {o:c,c,h:100+width,l:100-width};
  }
  return {o:100,c:100,h:101,l:99};
 });
 const bars=fifteen.recentCandles,trigger=bars.at(-2),last=bars.at(-1);
 if(model==='DT01'){
  const anchor=Math.max(...hourly.recentCandles.filter(r=>Date.parse(r.ts)+3600000<=Date.parse(trigger.ts)).slice(-6).map(r=>r.h));
  Object.assign(trigger,{o:anchor,c:anchor,h:anchor+.2,l:anchor-.3,volume:50});
  Object.assign(last,{o:anchor,c:anchor+.5,h:anchor+.7,l:anchor-.2,volume:180});
 }else if(model==='DT04'){
  Object.assign(trigger,{o:100,c:100,h:101,l:98,volume:160});
  Object.assign(last,{o:100,c:102,h:103,l:99.9});
 }else{
  const level=model==='DT03'?100.2:101;
  Object.assign(trigger,{o:level-.2,c:level+.5,h:level+.7,l:level-.3,volume:200});
  Object.assign(last,{o:level+.4,c:level+.2,h:level+.8,l:level-.1});
 }
 const frames={'15m':fifteen,'1h':hourly,'4h':four};
 if(short)for(const frame of Object.values(frames))for(const r of frame.recentCandles){
  Object.assign(r,{o:200-r.o,h:200-r.l,l:200-r.h,c:200-r.c});
 }
 return frames;
}
for(const model of ['DT01','DT02','DT03','DT04','DT05']){
 for(const [symbol,short] of [['BTC',false],['BTC',true],['ZEC',false],['ZEC',true]]){
  const frames=priceFixture(model,short);
  const run=(clock=t)=>intradaySetups(symbol,frames,clock).find(r=>r.id===model);
  const row=run();
  assert.ok(row.eventKey,symbol+' '+model+' '+short+' '+row.reason);
  assert.equal(row.direction,short?'SHORT':'LONG');
  assert.equal(row.executionPermission,false);
  assert.ok(row.entryHigh>=row.entryLow);
  assert.ok(short?row.target<row.entryLow&&row.stop>row.entryHigh:row.target>row.entryHigh&&row.stop<row.entryLow);
  assert.ok(Date.parse(row.expiresAt)>t);
  assert.equal(run(t+900000).eventKey,undefined); // missed close
  frames['15m'].recentCandles.at(-1).confirmed=false;
  assert.equal(run().eventKey,undefined);
 }
}
console.log('PASS five closed price setups in both directions on BTC/ZEC, structure stops, targets, missed and unconfirmed bars');
for(const model of ['DT01','DT02','DT03','DT04','DT05']){
 const frames=priceFixture(model,false);
 const bars=frames['15m'].recentCandles;
 if(model==='DT04')bars.at(-2).l=99; // no sweep below the prior lows
 else if(model==='DT01')bars.at(-1).volume=50; // no resumption volume
 else bars.at(-2).volume=120; // below breakout threshold
 assert.equal(intradaySetups('BTC',frames,t).find(r=>r.id===model).eventKey,undefined);
}
for(const date of ['2026-07-03','2026-07-04','2026-07-05','2026-11-30','2028-07-04','2028-07-05']){
 const frames=priceFixture('DT05',false),clock=Date.parse(date+'T14:15:00Z');
 for(const [period,frame] of Object.entries(frames)){
  const ms={'4h':14400000,'1h':3600000,'15m':900000}[period];
  const end=Math.floor(clock/ms)*ms;
  frame.recentCandles.forEach((bar,i)=>bar.ts=new Date(end-(frame.recentCandles.length-i)*ms).toISOString());
 }
 const dt05=intradaySetups('BTC',frames,clock).find(r=>r.id==='DT05');
 if(date==='2028-07-05')assert.ok(dt05.eventKey);
 else {
  assert.equal(dt05.eventKey,undefined);
  assert.match(dt05.reason,date==='2026-11-30'?/23:15/:/休市/);
 }
}

const {fixture}=await import('./v24-fixtures.mjs');
const {runInContext}=await import('node:vm');
const review=runInContext('reviewPersonalSetup',fixture().c);
const timestamp=new Date(t).toISOString();
const start=t-900000;
const aggregateOi=runInContext('aggregateGateStats',fixture().c);
const points=Array.from({length:4},(_,i)=>({timestamp:start/1000+i*300,openInterestUsd:100+i,openInterestContracts:200+i,buyUsd:10,sellUsd:5,longLiquidationUsd:0,shortLiquidationUsd:0}));
const riskObservation=runInContext('gateRiskObservation',fixture().c);
const riskRows=Array.from({length:23},(_,i)=>({timestamp:t/1000+(i-22)*300,openInterestContracts:10000+i,buyUsd:7000,sellUsd:3000,hasLiquidations:true,longLiquidationUsd:2,shortLiquidationUsd:1}));
assert.equal(riskObservation(riskRows,t),null);
const shocked=structuredClone(riskRows);
shocked.at(-1).openInterestContracts=9800;
shocked.at(-2).longLiquidationUsd=250;
shocked.at(-1).shortLiquidationUsd=10000; // open bucket, never a settled liquidation
const shock=riskObservation(shocked,t);
assert.deepEqual(Array.from(shock.flags,f=>f.name),['OI_CHANGE_PCT','LONG_LIQ_USD']);
assert.equal(shock.confirmedAt,new Date(t).toISOString());
assert.equal(riskObservation(shocked,t+300000),null);
assert.equal(riskObservation(shocked.filter((_,i)=>i!==4),t),null);
assert.deepEqual(Array.from(riskObservation(shocked.map(p=>({...p,hasLiquidations:false})),t).flags,f=>f.name),['OI_CHANGE_PCT']);
const oiWindow=aggregateOi(points,3,'15m');
assert.equal(oiWindow.closedQuarterOi.unit,'contracts');
assert.equal(aggregateOi(points.map(v=>({...v,openInterestContracts:200})),3,'15m').closedQuarterOi.changePct,0);
assert.equal(aggregateOi(points.map(v=>({...v,openInterestContracts:null})),3,'15m').closedQuarterOi,null);
assert.ok(aggregateOi(points.map((v,i)=>({...v,openInterestContracts:200-i})),3,'15m').closedQuarterOi.changePct<0);
assert.deepEqual(aggregateOi([...points,{...points[3],timestamp:t/1000+300}],3,'15m').closedQuarterOi,oiWindow.closedQuarterOi);
const legacySource=(await import('node:fs')).readFileSync(new URL('./baselines/V27_5_0_main-v188.js',import.meta.url),'utf8');
const legacyAggregate=runInContext(legacySource.slice(legacySource.indexOf('function aggregateGateStats('),legacySource.indexOf('function parseGateStats('))+';aggregateGateStats',fixture().c);
for(const sample of [points,points.slice(1),points.map((p,i)=>i===3?{...p,openInterestUsd:null}:p)]){
 const {closedQuarterOi,...unchanged}=aggregateOi(sample,3,'15m');
 assert.deepEqual(JSON.parse(JSON.stringify(unchanged)),JSON.parse(JSON.stringify(legacyAggregate(sample,3,'15m'))));
}
assert.equal(aggregateOi(points.slice(1),3,'15m').closedQuarterOi,null);
assert.equal(aggregateOi(points.map((v,i)=>i===1?{...v,timestamp:v.timestamp-300}:v),3,'15m').closedQuarterOi,null);
for(const symbol of ['BTC','ZEC'])for(const short of [false,true]){
 const flow=short?{buy:10,sell:30}:{buy:30,sell:10};
 const tape={status:'sampled',checkedAt:timestamp,buckets:Array.from({length:15},(_,i)=>({at:start+i*60000,...flow}))};
 for(const id of ['DT01','DT02','DT03','DT04','DT05']){
  const row=intradaySetups(symbol,priceFixture(id,short),t).find(r=>r.id===id);
  const entry=(row.entryLow+row.entryHigh)/2;
  const data={ticker:{status:'ok',source:'OKX_USDT_PERPETUAL',last:entry,bid:entry-.001,ask:entry+.001,exchangeTimestamp:timestamp,lastTradeTimestamp:timestamp,bookTimestamp:timestamp},
   crossVenueLiquidity:{checkedAt:timestamp,arrivalRecheck:{passed:true},venues:['OKX','BYBIT'].map(venue=>({venue,status:'ok',tradeAgeSeconds:1,flow:{buyUsdt:flow.buy,sellUsdt:flow.sell}}))},
   derivatives:{funding:{status:'ok',ratePct:.01}},
   capitalFlow:{periods:{'15m':{...oiWindow,closedQuarterOi:{...oiWindow.closedQuarterOi}}}}};
  const check=(sample=tape,equity=short?-1:1)=>review(row,data,t,sample,equity,row.direction);
  const ready=check();
  assert.equal(ready.stage,3,symbol+' '+id+' '+ready.pending);
  assert.equal(ready.manualReviewReady,true);
  assert.equal(ready.executionPermission,false);
  assert.equal(check({...tape,buckets:tape.buckets.slice(1)}).stage,2);
  assert.equal(check({...tape,checkedAt:new Date(t+1).toISOString()}).stage,2);
  // The exchange flow was one second old when the book was captured.
  data.crossVenueLiquidity.checkedAt=new Date(t-9000).toISOString();
  assert.equal(check().stage,2);
  data.crossVenueLiquidity.checkedAt=new Date(t-8999).toISOString();
  assert.equal(check().stage,3);
  data.crossVenueLiquidity.checkedAt=timestamp;
  const original={...data.ticker};
  data.ticker.last=entry*1.01;
  assert.equal(check().stage,2);
  Object.assign(data.ticker,original);
  if(short)data.ticker.ask=entry*1.01;
  else data.ticker.bid=entry*.99;
  assert.equal(check().stage,2);
  Object.assign(data.ticker,original);
  const samples=data.crossVenueLiquidity.venues;
  for(const invalid of [{...samples[1],venue:'okx'},{...samples[1],flow:null},{...samples[1],flow:{buyUsdt:0,sellUsdt:0}}]){
   data.crossVenueLiquidity.venues=[samples[0],invalid];
   assert.equal(check().stage,2);
  }
  data.crossVenueLiquidity.venues=samples;
  if(id==='DT05')assert.equal(check(tape,0).stage,2);
  if(id==='DT03'){
   const oi=data.capitalFlow.periods['15m'].closedQuarterOi;
   oi.startAt=new Date(start-3600000).toISOString();
   assert.equal(check().stage,2);
   oi.startAt=new Date(start).toISOString();
   oi.changePct=0;
   assert.equal(check().stage,2);
  }
  const near=row.entryHigh+row.atr15*.15;
  Object.assign(data.ticker,{last:near,bid:near-.001,ask:near+.001});
  assert.equal(check().stage,1);
  data.ticker.lastTradeTimestamp=new Date(t-11000).toISOString();
  assert.equal(check().stage,0);
 }
}
console.log('PASS review levels 0–3 with missing tape, stale trade, OI and equity filters; manual-only across 20 asset/model/direction combinations');
const groupEvents=runInContext('deskPersonalEvents',fixture().c);
// The opening range and the 20-bar breakout may coincide or target different
// actual prices within the same breakout candle.
for(const asset of ['BTC','ZEC'])for(const short of [false,true]){
 const frames=priceFixture('DT02',short);
 const read=()=>intradaySetups(asset,frames,t).filter(row=>['DT02','DT05'].includes(row.id));
 const grouped=rows=>Object.values(groupEvents(rows.map(row=>({...row,stage:3}))));
 const shared=read();
 assert.ok(shared.every(row=>row.eventKey));
 assert.equal(grouped(shared).length,1);
 const bars=frames['15m'].recentCandles;
 const opening=bars.find(row=>row.ts==='2026-07-07T13:30:00.000Z');
 if(short)opening.l+=.05;
 else opening.h-=.05;
 const distinct=read();
 assert.ok(distinct.every(row=>row.eventKey));
 assert.equal(grouped(distinct).length,2);
 assert.equal(distinct[0].eventKey,shared[0].eventKey);
}
for(const short of [false,true]){
 const frames=priceFixture('DT02',short);
 const bars=frames['15m'].recentCandles;
 // An older 15m wick puts the rolling boundary beyond this breakout.
 if(short)bars.at(-8).l=96;
 else bars.at(-8).h=104;
 const hourly=frames['1h'].recentCandles;
 const test=()=>intradaySetups('BTC',frames,t).find(row=>row.id==='DT02');
 assert.equal(test().eventKey,undefined);
 const pivot=hourly.at(-15);
 if(short)pivot.l=99;
 else pivot.h=101;
 const accepted=test();
 assert.ok(accepted.eventKey);
 assert.equal(short?accepted.entryHigh:accepted.entryLow,short?99:101);
 // An unresolved last hourly extreme cannot supply a confirmed pivot.
 if(short){pivot.l=101;hourly.at(-1).l=99;}
 else {pivot.h=100;hourly.at(-1).h=101;}
 assert.equal(test().eventKey,undefined);
}
for(const stages of [[2,3,3],[3,2,3],[3,3,2]]){
 const setups=stages.map((stage,i)=>({stage,id:'DT0'+(i+1),eventKey:'BTC:long:time'}));
 const event=groupEvents([...setups,setups[0]])['BTC:long:time'];
 assert.equal(event.stage,3);
 assert.deepEqual(Array.from(event.models),setups.filter(r=>r.stage===3).map(r=>r.id));
}
const countSignals=runInContext('deskSignalCounts',fixture().c);
const signal=(id,stage)=>({id,stage,eventKey:'BTC:structure:1',asset:'BTC',expiresAt:new Date(t+60000).toISOString()});
let counts=countSignals(null,[signal('DT01',1),signal('DT02',2)],t);
counts=countSignals(JSON.parse(JSON.stringify(counts)),[signal('DT01',1),signal('DT02',3)],t+1000);
counts=countSignals(counts,[signal('DT02',3),signal('DT02',3)],t+2000);
counts=countSignals(counts,[signal('DT01',3),signal('DT02',3)],t+3000);
assert.equal(counts.byStrategy.BTC.DT01.conditionsMet,0);
assert.equal(counts.byStrategy.BTC.DT01.invalidated,1);
assert.equal(counts.byStrategy.BTC.DT02.conditionsMet,1);
assert.equal(counts.byAsset.BTC.observations,1);
assert.equal(counts.byAsset.BTC.conditionsMet,1);
counts=countSignals(counts,[signal('DT02',3)],t+60000);
assert.equal(counts.byAsset.BTC.invalidated,1);
assert.equal(counts.byStrategy.BTC.DT02.invalidated,1);
assert.equal(Object.keys(counts.tracked).length,0);
