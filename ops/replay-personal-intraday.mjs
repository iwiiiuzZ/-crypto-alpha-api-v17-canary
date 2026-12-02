// Input: normalized closed public perpetual candles named BTC-15m.json etc.
import fs from 'node:fs';
import path from 'node:path';
import { intradaySession,intradaySetups } from '../modules/desk-intraday.mjs';
const intervals={'15m':900000,'1h':3600000,'4h':14400000};
const root=process.argv[2];
const result={source:'Binance USD-M perpetual klines',scope:'结构代理回放。在信号有效期内逐分钟检查开盘是否进入合格区，假设往返总成本15/30基点。逐分钟检查止损、止盈和23:30退出；同分钟双触达列未决。缺历史欧易盘口、逐笔CVD、实际资金费；各模型独立抽样，非实盘成绩。',assets:{}};
function simulate(row,now,minutes,costBps){
 const sign=row.direction==='LONG'?1:-1;
 const worst=sign===1?row.entryHigh:row.entryLow,worstCost=worst*costBps/10000;
 if(intradaySession(Date.parse(row.structureAt)+intervals['15m'])!=='ENTRY')return 'outsideWindow';
 if((sign*(row.target-worst)-worstCost)/(sign*(worst-row.stop)+worstCost)<2)return 'rr';
 let at=now,entry=null;
 for(;at<Date.parse(row.expiresAt);at+=60000){
  const bar=minutes.get(at);if(!bar)return 'missing';
  if(bar.o>=row.entryLow&&bar.o<=row.entryHigh){entry=bar.o;break;}
  if(sign===1?(bar.l<=row.stop||bar.h>=row.target):(bar.h>=row.stop||bar.l<=row.target))return 'outside';
 }
 if(entry===null)return 'outside';
 const cost=entry*costBps/10000,risk=sign*(entry-row.stop)+cost;
 const end=Math.floor((now+28800000)/86400000)*86400000-28800000+1410*60000;
 for(let t=at;t<end;t+=60000){
  const b=minutes.get(t);if(!b)return 'missing';
  const stopped=sign===1?b.l<=row.stop:b.h>=row.stop,won=sign===1?b.h>=row.target:b.l<=row.target;
  if(stopped&&won)return 'ambiguous';
  const mark=stopped?(sign===1?Math.min(row.stop,b.o):Math.max(row.stop,b.o)):won?row.target:b.c;
  if(stopped||won||t+60000===end)return (sign*(mark-entry)-cost)/risk;
 }
 return 'missing';
}
for(const asset of ['BTC','ZEC']){
 const bars={},index={};
 for(const [tf,ms] of Object.entries(intervals)){
  bars[tf]=JSON.parse(fs.readFileSync(path.join(root,asset+'-'+tf+'.json')));
  if(bars[tf].some((r,i)=>!Number.isFinite(Date.parse(r.ts))||(i&&Date.parse(r.ts)-Date.parse(bars[tf][i-1].ts)!==ms)))throw Error('Gapped input '+asset+'/'+tf);
  index[tf]=0;
 }
 const counts=Object.fromEntries(['DT01','DT02','DT03','DT04','DT05'].map(id=>[id,{matched:0,geometry:0}]));
 const minuteFile=path.join(root,asset+'-1m.json'),minutes=new Map(JSON.parse(fs.readFileSync(minuteFile)).map(r=>[Date.parse(r.ts),r]));
 const scenarios=[15,30].map(costBps=>({costBps,models:Object.fromEntries(Object.keys(counts).map(id=>[id,{observed:0,outsideWindow:0,outside:0,rr:0,missing:0,ambiguous:0,samples:[],meanNetR:null,maxDrawdownR:null}]))}));
 let sessions=0;
 for(const bar of bars['15m']){
  const now=Date.parse(bar.ts)+intervals['15m'];
  if(intradaySession(now)!=='ENTRY')continue;
  const frames={};
  for(const [tf,ms] of Object.entries(intervals)){
   while(index[tf]<bars[tf].length&&Date.parse(bars[tf][index[tf]].ts)+ms<=now)index[tf]++;
   frames[tf]={status:'ok',quality:{passed:true},recentCandles:bars[tf].slice(Math.max(0,index[tf]-145),index[tf])};
  }
  sessions++;
  for(const row of intradaySetups(asset,frames,now)){
   if(row.structureMatched)counts[row.id].matched++;
   if(Number.isFinite(row.stop)){
    counts[row.id].geometry++;
    for(const scenario of scenarios){
     const record=scenario.models[row.id],outcome=simulate(row,now,minutes,scenario.costBps);
     record.observed++;
     if(typeof outcome==='number')record.samples.push(outcome);else record[outcome]++;
    }
   }
  }
 }
 for(const scenario of scenarios)for(const record of Object.values(scenario.models)){
  if(!record.samples.length)continue;
  let total=0,peak=0,dd=0;for(const r of record.samples){total+=r;peak=Math.max(peak,total);dd=Math.max(dd,peak-total);}
  record.meanNetR=total/record.samples.length;record.maxDrawdownR=dd;
 }
 result.assets[asset]={scenarios,start:bars['15m'][0].ts,end:bars['15m'].at(-1).ts,bars15m:bars['15m'].length,entryWindowChecks:sessions,counts};
}
console.log(JSON.stringify(result,null,2));
