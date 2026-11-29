// Input: normalized closed public perpetual candles named BTC-15m.json etc.
import fs from 'node:fs';
import path from 'node:path';
import { intradaySession,intradaySetups } from '../modules/desk-intraday.mjs';
const intervals={'15m':900000,'1h':3600000,'4h':14400000};
const root=process.argv[2];
const result={source:'Binance USD-M perpetual klines',scope:'price structure only, no execution or outcome labels',assets:{}};
for(const asset of ['BTC','ZEC']){
 const bars={},index={};
 for(const [tf,ms] of Object.entries(intervals)){
  bars[tf]=JSON.parse(fs.readFileSync(path.join(root,asset+'-'+tf+'.json')));
  if(bars[tf].some((r,i)=>!Number.isFinite(Date.parse(r.ts))||(i&&Date.parse(r.ts)-Date.parse(bars[tf][i-1].ts)!==ms)))throw Error('Gapped input '+asset+'/'+tf);
  index[tf]=0;
 }
 const counts=Object.fromEntries(['DT01','DT02','DT03','DT04','DT05'].map(id=>[id,{matched:0,geometry:0}]));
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
   if(Number.isFinite(row.stop))counts[row.id].geometry++;
  }
 }
 result.assets[asset]={start:bars['15m'][0].ts,end:bars['15m'].at(-1).ts,bars15m:bars['15m'].length,entryWindowChecks:sessions,counts};
}
console.log(JSON.stringify(result,null,2));
