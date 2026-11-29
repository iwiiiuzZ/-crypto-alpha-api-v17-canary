// Closed-bar market events. These are observations, not trade permission.
export const SCANNER_POLICY='closed-market-events-v1';
const TF={'15m':900000,'1h':3600000,'4h':14400000};
const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
function pivotTrend(history){
 const peaks=[],troughs=[];
 for(let i=2;i<history.length-2;i++){
  const bar=history[i],others=[history[i-2],history[i-1],history[i+1],history[i+2]];
  if(others.every(x=>x.h<bar.h))peaks.push(bar.h);
  if(others.every(x=>x.l>bar.l))troughs.push(bar.l);
 }
 if(peaks.length<2||troughs.length<2)return 'UNCONFIRMED';
 const up=peaks.at(-1)>peaks.at(-2)&&troughs.at(-1)>troughs.at(-2);
 const down=peaks.at(-1)<peaks.at(-2)&&troughs.at(-1)<troughs.at(-2);
 return up?'UP':down?'DOWN':'RANGE';
}
function structureClass(prior,direction,body,atr,volumeRatio){
 if(prior===direction)return 'BOS';
 if(prior==='UP'||prior==='DOWN')return body>=atr&&volumeRatio>=1.5?'MSS':'CHoCH';
 return 'RANGE_BREAK';
}
function emaSeries(values,n){
 const alpha=2/(n+1);let previous=values[0];
 return values.map(v=>(previous=alpha*v+(1-alpha)*previous));
}
export function scanMarketFrame(asset,timeframe,frame,now){
 const ms=TF[timeframe],blocked=reason=>({asset,timeframe,reason,events:[]});
 if(!ms||frame?.status!=='ok'||frame.quality?.passed!==true||frame.dataFreshness?.state==='stale-on-error')return blocked('FRAME_NOT_VERIFIED');
 const rows=(frame.recentCandles||[]).filter(c=>c.confirmed===true&&Date.parse(c.ts)+ms<=now).slice(-80);
 if(rows.length<35)return blocked('INSUFFICIENT_CLOSED_BARS');
 if(rows.some((r,i)=>![r.o,r.h,r.l,r.c,r.volume].every(Number.isFinite)||r.l<=0||r.volume<0||r.h<Math.max(r.o,r.c)||r.l>Math.min(r.o,r.c)||(i&&Date.parse(r.ts)-Date.parse(rows[i-1].ts)!==ms)))return blocked('INVALID_OR_GAPPED_BARS');
 const last=rows.at(-1),expected=Math.floor(now/ms)*ms-ms;
 if(Date.parse(last.ts)!==expected)return blocked('LATEST_CLOSED_BAR_MISSING');
 const prior=rows.slice(-21,-1),atr=mean(rows.slice(-15,-1).map((r,i)=>Math.max(r.h-r.l,Math.abs(r.h-rows[rows.length-16+i].c),Math.abs(r.l-rows[rows.length-16+i].c))));
 if(!(atr>0))return blocked('ATR_UNAVAILABLE');
 const avgVolume=mean(prior.map(r=>r.volume)),volumeRatio=avgVolume>0?last.volume/avgVolume:null;
 const resistance=Math.max(...prior.map(r=>r.h)),support=Math.min(...prior.map(r=>r.l)),previous=rows.at(-2),events=[];
 const add=(kind,direction,evidence)=>events.push({id:[SCANNER_POLICY,asset,timeframe,kind,last.ts].join(':'),asset,timeframe,kind,direction,source:last.source??frame.source??null,barAt:last.ts,confirmedAt:new Date(Date.parse(last.ts)+ms).toISOString(),observedAt:new Date(now).toISOString(),price:last.c,evidence,scope:'MARKET_OBSERVATION',executionPermission:false});
 const priorTrend=pivotTrend(rows.slice(0,-1));
 for(const [direction,boundary,hit] of [['UP',resistance,last.c>resistance+.1*atr&&previous.c<=resistance],['DOWN',support,last.c<support-.1*atr&&previous.c>=support]])if(hit)add(volumeRatio>=2?'VOLUME_BREAKOUT':'STRUCTURE_BREAKOUT',direction,{boundary,atr,volumeRatio,lookbackBars:20,priorTrend,classification:structureClass(priorTrend,direction,Math.abs(last.c-last.o),atr,volumeRatio)});
 const range=last.h-last.l,body=Math.abs(last.c-last.o),upper=last.h-Math.max(last.o,last.c),lower=Math.min(last.o,last.c)-last.l;
 if(range>=1.2*atr&&upper>=Math.max(body*2.5,range*.6))add('UPPER_WICK','DOWN',{wick:upper,range,atr,volumeRatio,boundary:resistance,sweep:last.h>=resistance&&last.c<resistance});
 if(range>=1.2*atr&&lower>=Math.max(body*2.5,range*.6))add('LOWER_WICK','UP',{wick:lower,range,atr,volumeRatio,boundary:support,sweep:last.l<=support&&last.c>support});
 if(range>=2.5*atr&&volumeRatio>=2&&events.some(e=>e.kind.includes('BREAKOUT')))events.find(e=>e.kind.includes('BREAKOUT')).evidence.extreme=true;
 if(range>=2.5*atr&&volumeRatio>=2&&!events.some(e=>e.kind.includes('BREAKOUT')))add('RANGE_VOLUME_SHOCK',last.c>=last.o?'UP':'DOWN',{range,atr,volumeRatio});
 const outer=rows.slice(-22,-2),oldHigh=Math.max(...outer.map(r=>r.h)),oldLow=Math.min(...outer.map(r=>r.l));
 for(const [direction,level,failed,swept] of [
  ['DOWN',oldHigh,previous.c>oldHigh+.1*atr&&last.c<oldHigh,last.h>resistance+.1*atr&&last.c<resistance],
  ['UP',oldLow,previous.c<oldLow-.1*atr&&last.c>oldLow,last.l<support-.1*atr&&last.c>support]
 ]){
  if(failed)add('FAKEOUT',direction,{boundary:level,priorTrend,volumeRatio,atr,previousClose:previous.c});
  else if(swept)add('SWEEP',direction,{boundary:direction==='UP'?support:resistance,priorTrend,volumeRatio,atr});
 }
 const closes=rows.map(r=>r.c),fast=emaSeries(closes,12),slow=emaSeries(closes,26),macd=fast.map((v,i)=>v-slow[i]);
 // Wilder RSI calculated from the same closed candles. Pivot becomes observable
 // only after two right-hand bars close; no lookahead or intrabar repainting.
 const rsi=Array(rows.length).fill(null);let gain=0,loss=0;
 for(let i=1;i<rows.length;i++){const d=rows[i].c-rows[i-1].c;if(i<=14){gain+=Math.max(d,0)/14;loss+=Math.max(-d,0)/14;}else{gain=(gain*13+Math.max(d,0))/14;loss=(loss*13+Math.max(-d,0))/14;}if(i>=14)rsi[i]=loss===0?(gain===0?50:100):100-100/(1+gain/loss);}
 for(const high of [true,false]){
  const pivots=[];for(let i=16;i<rows.length-2;i++){const v=high?rows[i].h:rows[i].l;if([-2,-1,1,2].every(k=>high?v>rows[i+k].h:v<rows[i+k].l))pivots.push(i);}
  const b=pivots.at(-1),a=pivots.at(-2);
  if(b!==rows.length-3||a===undefined||b-a<3)continue;
  const priceDelta=(high?rows[b].h-rows[a].h:rows[a].l-rows[b].l),rsiDelta=high?rsi[a]-rsi[b]:rsi[b]-rsi[a];
  const macdDelta=high?macd[a]-macd[b]:macd[b]-macd[a];
  if(a>=26&&priceDelta>=.1*atr&&macdDelta>=.05*atr)add(high?'MACD_BEARISH_DIVERGENCE':'MACD_BULLISH_DIVERGENCE',high?'DOWN':'UP',{indicator:'MACD12/26',firstPivotAt:rows[a].ts,secondPivotAt:rows[b].ts,firstValue:macd[a],secondValue:macd[b],priorTrend,volumeRatio,boundary:high?rows[b].h:rows[b].l,atr,confirmationBars:2});
  if(priceDelta>=.1*atr&&rsiDelta>=5)add(high?'BEARISH_DIVERGENCE':'BULLISH_DIVERGENCE',high?'DOWN':'UP',{indicator:'RSI14',firstPivotAt:rows[a].ts,secondPivotAt:rows[b].ts,firstRsi:rsi[a],secondRsi:rsi[b],priorTrend,volumeRatio,boundary:high?rows[b].h:rows[b].l,priceDelta,atr,confirmationBars:2});
 }
 return {asset,timeframe,reason:null,source:last.source??frame.source??null,barAt:last.ts,priorTrend,support,resistance,atr,volumeRatio,events};
}
export function marketPushAllowed(event, now, settings = {}) {
 const age = now - Date.parse(event.confirmedAt);
 if (!['ZEC','BTC'].includes(event.asset) || !(age >= 0 && age <= 300000)) return false;
 const local = new Date(now + 8 * 3600000);
 const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
 const start = settings.sleepStartMinute ?? 1410, end = settings.sleepEndMinute ?? 480;
 const quiet = start > end ? minute >= start || minute < end : minute >= start && minute < end;
 const extreme = event.kind === 'RANGE_VOLUME_SHOCK' || event.evidence.extreme === true;
 if (quiet && !(extreme && settings.allowNightExtreme === true)) return false;
 if (extreme) return true;
 if (event.timeframe === '15m') {
  return Boolean(event.evidence.externalLevels?.length) && event.evidence.volumeRatio >= 1.5 &&
   (event.kind.endsWith('BREAKOUT') || event.kind === 'SWEEP' || event.kind === 'FAKEOUT' ||
    (event.kind.endsWith('_WICK') && event.evidence.sweep));
 }
 if (event.kind==='SWEEP'||event.kind==='FAKEOUT')return event.evidence.volumeRatio>=1.5;
 if (event.kind.endsWith('_WICK')) return event.evidence.sweep && event.evidence.volumeRatio >= 1.5;
 return event.kind.endsWith('BREAKOUT') && Number.isFinite(event.evidence.boundary);
}
export function scanMarket(snapshot,now){
 const frames=[];for(const [symbol,asset] of Object.entries(snapshot.assets||{}))for(const timeframe of Object.keys(TF))frames.push(scanMarketFrame(symbol.replace(/USDT$/,''),timeframe,asset.timeframes?.[timeframe],now));
 // A higher-timeframe level must already have been observable at the start
 // of the confirming candle. Never infer a higher-timeframe break from 15m.
 for(const frame of frames){
  for(const event of frame.events){
   const evidence=event.evidence;
   const breakout=event.kind.endsWith('BREAKOUT');
   const side=(event.direction==='UP')===breakout?'resistance':'support';
   evidence.externalLevels=[];
   for(const higher of frames.filter(f=>f.asset===frame.asset && TF[f.timeframe]>TF[frame.timeframe] && !f.reason)){
    if(Date.parse(higher.barAt)>Date.parse(event.barAt))continue;
    const price=higher[side];
    if(!Number.isFinite(evidence.boundary)||Math.abs(price-evidence.boundary)>.1*frame.atr)continue;
    const bar= snapshot.assets[frame.asset+'USDT']?.timeframes?.[frame.timeframe]?.recentCandles?.find(c=>c.ts===event.barAt);
    if(!bar || !(bar.l<=price && price<=bar.h))continue;
    if(event.direction==='UP'?bar.c<=price:bar.c>=price)continue;
    evidence.externalLevels.push({timeframe:higher.timeframe,side,price,priorTrend:higher.priorTrend});
   }
  }
 }
 return {policy:SCANNER_POLICY,checkedAt:new Date(now).toISOString(),cadenceSeconds:60,continuous:true,frames,events:frames.flatMap(f=>f.events)};
}
export const EVENT_LABELS={SWEEP:'关键区扫荡收回',FAKEOUT:'假突破收回',MACD_BEARISH_DIVERGENCE:'顶背离（MACD）',MACD_BULLISH_DIVERGENCE:'底背离（MACD）',STRUCTURE_BREAKOUT:'结构突破',VOLUME_BREAKOUT:'放量突破',UPPER_WICK:'长上影线',LOWER_WICK:'长下影线',RANGE_VOLUME_SHOCK:'放量大幅波动',BEARISH_DIVERGENCE:'顶背离（RSI）',BULLISH_DIVERGENCE:'底背离（RSI）'};
