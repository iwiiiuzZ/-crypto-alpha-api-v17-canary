import assert from 'node:assert/strict';
import {observable,createRecord,advance,statistics,ingestTape,volatility} from '../modules/desk-autonomy.mjs';
const now=Date.parse('2026-11-09T08:00:10Z'),iso=n=>new Date(n).toISOString();
const p={id:'ZEC-B1-LONG-INTRADAY-a',revision:'v1',asset:'ZEC',model:'B1',direction:'LONG',horizon:'INTRADAY',low:99,high:100,stop:95,invalidation:97,target:116,costPct:.15,capturedAt:iso(now),expiresAt:iso(now+900000)};
const q=(n,price)=>({ready:true,independent:true,bid:price-.01,ask:price,last:price,bookAt:iso(n),tradeAt:iso(n)});
assert(observable(p,{ready:true,quote:q(now,105)},now),'out-of-zone observations must be registerable without execution permission');
assert(!observable({...p,target:101},{ready:true,quote:q(now,100)},now),'reject fake RR');
assert(!observable({...p,invalidation:100},{ready:true,quote:q(now,100)},now));
let r=createRecord(p,now);r=advance(r,q(now+1000,100),now+1000,false);assert.equal(r.status,'WAITING','price alone cannot fill');
const confirmed=advance(r,q(now+1000,100),now+1200,true);
assert.equal(confirmed.status,'OPEN','a valid independent review may arrive after the quote was already sampled');
assert.deepEqual(advance(confirmed,q(now+1000,100),now+1300,true),confirmed,'repeat review cannot fill twice');
assert.equal(advance(r,q(now+900,100),now+1200,true).status,'WAITING','older reviewed quote cannot fill');
for(const invalid of [{bookAt:'invalid'},{tradeAt:'invalid'},{tradeAt:iso(now+10000)}]){
 assert.equal(advance(r,{...q(now+1000,100),...invalid},now+1200,true).status,'WAITING');
}
assert.equal(advance(r,q(now+1000,100),now+12000,true).status,'WAITING','review cannot revive an expired quote');
r=advance(r,q(now+2000,100),now+2000,true);assert.equal(r.status,'OPEN');assert.equal(r.entry.price,100);
let win=advance(r,q(now+12000,117),now+12000);assert.equal(win.status,'WIN');assert(win.exit.netR>3);assert.equal(win.plan.target,116);
let loss=advance(r,q(now+12000,94),now+12000);assert.equal(loss.status,'LOSS');assert(loss.exit.netR< -1,'gap through stop uses observed counterparty, not invented stop fill');
let missing=advance(r,null,now+5000);missing=advance(missing,q(now+12000,117),now+12000);assert.equal(missing.status,'UNRESOLVED');assert.equal(statistics([win,loss,missing]).sampleSize,2);
let gap=advance(r,q(now+50000,117),now+50000);assert.equal(gap.status,'UNRESOLVED','sampling gap cannot manufacture a win');
let expired=advance(createRecord(p,now),q(now+1000000,100),now+1000000,true);assert.equal(expired.status,'EXPIRED');assert.equal(statistics([expired]).sampleSize,0);
let duplicate=advance(r,q(now+2000,117),now+3000);assert.equal(duplicate.status,'OPEN','same snapshot cannot advance lifecycle');
const short={...p,direction:'SHORT',low:100,high:101,stop:105,invalidation:103,target:84};
let s=advance(createRecord(short,now),q(now+1000,101),now+1000,true);assert.equal(s.status,'OPEN');assert.equal(s.entry.price,100.99);s=advance(s,q(now+10000,83),now+10000);assert.equal(s.status,'WIN');
let tape=ingestTape(null,{status:'ok',tradeFresh:true,trades:[{id:'a',ts:now,price:100,notional:1000,side:'buy'}]},now);
tape=ingestTape(tape,{status:'ok',tradeFresh:true,trades:[{id:'a',ts:now,price:100,notional:1000,side:'buy'},{id:'b',ts:now+1000,price:101,notional:500,side:'sell'}]},now+2000);
assert.equal(tape.buckets[0].buy,1000);assert.equal(tape.buckets[0].sell,500);assert.equal(tape.continuousCoverageVerified,false);
tape=ingestTape(tape,{status:'ok',tradeFresh:true,trades:[{id:'c',ts:now+80000,price:100,notional:200,side:'buy'}]},now+80000);assert.equal(tape.segments,1);assert.equal(tape.buckets.reduce((a,b)=>a+b.buy,0),200);
const candles=Array.from({length:80},(_,i)=>({ts:iso(Math.floor(now/3600000)*3600000-(80-i)*3600000),o:100,h:102,l:98,c:100}));
const v=volatility({timeframes:{'1h':{candles}}},now);assert.equal(v.atr2h,4);assert.equal(v.atr4h,4);assert.equal(v.threshold,4);
const broken=structuredClone(candles);broken.splice(-10,1);assert.equal(volatility({timeframes:{'1h':{candles:broken}}},now).threshold,null);
assert.equal(volatility({timeframes:{'1h':{candles:[]}}},now).threshold,null);
console.log('PASS autonomy: gated forward entries, frozen revisions, opposite quotes, gaps, RR, expiry, tape dedup, closed 2h/4h baseline');

const {readFileSync}=await import('node:fs');const source=readFileSync(new URL('../main-v188.js',import.meta.url),'utf8');const module=readFileSync(new URL('../modules/desk-autonomy.mjs',import.meta.url),'utf8').replaceAll('export const ','const ').replaceAll('export function ','function ');assert(source.includes(module),'production embedded lifecycle matches tested module');

const history=[
 {status:'WIN',entry:{},exit:{netR:2},closedAt:'2026-11-01'},
 {status:'TIME_EXIT',entry:{},exit:{netR:-.5},closedAt:'2026-11-02'},
 {status:'LOSS',entry:{},exit:{netR:-1},closedAt:'2026-11-03'},
 {status:'INVALIDATED'},
 {status:'UNRESOLVED',entry:{},uncertain:true},
 {status:'OPEN',entry:{}},
 {status:'WIN',entry:{},exit:{netR:10},uncertain:true}
];
const resultStats=statistics(history);
assert.equal(resultStats.paperEntries,6);
assert.equal(resultStats.ledgerType,'PAPER');
assert.equal(resultStats.sampleSize,3);
assert.equal(resultStats.targetExits,1);
assert.equal(resultStats.stopExits,1);
assert.equal(resultStats.timeExits,1);
assert.equal(resultStats.invalidations,1);
assert.equal(resultStats.averageWinningR,2);
assert.equal(resultStats.averageLosingR,-.75);
assert.equal(resultStats.netExpectancyR,.5/3);
assert.equal(resultStats.maxDrawdownR,1.5);
assert.equal(statistics([]).netExpectancyR,null);

const trade = (id,ts) => ({id,ts,price:100,notional:5,side:'buy'});
const page = trades => ({status:'ok',tradeFresh:true,trades});
const first = trade('first',now);
const second = trade('second',now+80000);
const initial = ingestTape(null,page([first,first]),now);
assert.equal(initial.buckets[0].count,1);
const outage = ingestTape(initial,page([]),now+70000);
assert.equal(outage.status,'unavailable');
assert.equal(outage.sampledAt,iso(now));
const recovered = ingestTape(outage,page([first,second,second]),now+80000);
assert.equal(recovered.segments,1);
assert.equal(recovered.buckets.reduce((sum,b)=>sum+b.buy,0),5);
assert.deepEqual(recovered.ids,['first','second']);
const legacyUnavailable={...outage};
delete legacyUnavailable.sampledAt;
assert.equal(ingestTape(legacyUnavailable,page([first,second]),now+80000).segments,1);
console.log('PASS identical trade IDs, empty pages and interrupted CVD sampling');
