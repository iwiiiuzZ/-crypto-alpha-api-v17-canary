// A closed-bar setup can be reported without conferring execution permission.
const quarter = 900000;
const mean = values => values.reduce((sum,value)=>sum+value,0)/values.length;
const high = bars => Math.max(...bars.map(bar=>bar.h));
const low = bars => Math.min(...bars.map(bar=>bar.l));
const models = ['DT01','DT02','DT03','DT04','DT05'];
// NYSE regular-session holidays, https://www.nyse.com/trade/hours-calendars
const closures = new Set(('2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25 2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24 2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19 2028-07-04 2028-09-04 2028-11-23 2028-12-25').split(' '));
const ny = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
export function intradaySession(now){
 const date=new Date(now+28800000),minute=date.getUTCHours()*60+date.getUTCMinutes();
 if(minute>=1290 && minute<1380)return 'ENTRY';
 if(minute>=1380 && minute<1410)return 'MANAGE';
 return minute===1410?'CLOSE':'MONITOR';
}
function validBars(frame,ms,now){
 const rows=frame?.recentCandles?.filter(r=>r.confirmed===true && Date.parse(r.ts)+ms<=now)??[];
 if(frame?.status!=='ok'||frame?.quality?.passed!==true||frame?.dataFreshness?.state==='stale-on-error'||Date.parse(rows.at(-1)?.ts)!==Math.floor(now/ms)*ms-ms)return [];
 return rows.every((r,i)=>[r.o,r.c,r.h,r.l,r.volume].every(Number.isFinite)&&r.l>0&&r.volume>=0&&r.l<=Math.min(r.o,r.c)&&r.h>=Math.max(r.o,r.c)&&(!i||Date.parse(r.ts)-Date.parse(rows[i-1].ts)===ms))?rows:[];
}
function trend(rows){
 if(rows.length<12)return 0;
 const prior=rows.slice(-12,-6),recent=rows.slice(-6);
 return high(recent)>high(prior)&&low(recent)>low(prior)?1:high(recent)<high(prior)&&low(recent)<low(prior)?-1:0;
}
function compression(rows){
 if(rows.length<120)return null;
 const tr=rows.map((r,i)=>Math.max(r.h-r.l,Math.abs(r.h-(rows[i-1]?.c??r.o)),Math.abs(r.l-(rows[i-1]?.c??r.o))));
 const atr=tr.map((_,i)=>i>=13?mean(tr.slice(i-13,i+1)):null);
 const widths=rows.slice(19).map((_,i)=>{const closes=rows.slice(i,i+20).map(r=>r.c),m=mean(closes);return 4*Math.sqrt(mean(closes.map(c=>(c-m)**2)))/Math.abs(m);});
 const rank=[...widths.slice(-101,-1)].sort((a,b)=>a-b);
 if(!(atr.at(-1)<.75*mean(atr.slice(-51,-1))&&widths.at(-1)<=rank[Math.floor((rank.length-1)*.2)]))return null;
 for(let n=12;n>=6;n--){
  const box=rows.slice(-n),prior=rows.slice(-2*n,-n);
  if(high(box)-low(box)<high(prior)-low(prior))return {length:n,high:high(box),low:low(box)};
 }
 return null;
}
export function intradaySetups(asset,frames,now){
 const session=intradaySession(now),bars=validBars(frames['15m'],quarter,now),hour=validBars(frames['1h'],4*quarter,now),four=validBars(frames['4h'],16*quarter,now);
 const side=trend(hour),aligned=side!==0&&trend(four)===side;
 const wait=(id,reason)=>({asset,id,session,reason,executionPermission:false});
 if(!aligned||bars.length<23)return models.map(id=>wait(id,'等待完整收盘数据及同向4H/1H结构'));
 const mirror=r=>side===1?r:{...r,o:-r.o,c:-r.c,h:-r.l,l:-r.h};
 const rows=bars.map(mirror),last=rows.at(-1),trigger=rows.at(-2),before=rows.slice(0,-2),levels=before.slice(-20),boundary=high(levels),floor=low(levels);
 const volume=mean(levels.map(r=>r.volume)),ratio=volume>0?trigger.volume/volume:0;
 const retest=level=>trigger.o<=level&&trigger.c>level&&last.l<=level&&last.c>level;
 const openingDate=ny.format(now).slice(0,10),weekday=new Date(openingDate+'T12:00:00Z').getUTCDay();
 const opening=before.find(r=>ny.format(Date.parse(r.ts))===openingDate+' 09:30');
 const calendarKnown=/^202[678]-/.test(openingDate);
 const inCalendar=calendarKnown&&weekday>0&&weekday<6&&!closures.has(openingDate);
 const reference=hour.filter(r=>Date.parse(r.ts)+4*quarter<=Date.parse(trigger.ts)).slice(-6).map(mirror);
 const priorHourly=hour.filter(r=>Date.parse(r.ts)+4*quarter<=Date.parse(trigger.ts)).map(mirror);
 // A pivot is observable only after both adjacent hourly candles have closed.
 // Prefer the most recent hourly level that the breakout and retest both accept.
 const hourlyBreak=priorHourly.findLast((r,k)=>k>0&&k+1<priorHourly.length&&
  r.h>priorHourly[k-1].h&&r.h>priorHourly[k+1].h&&retest(r.h));
 const breakoutLevel=hourlyBreak?.h??boundary;
 const box=compression(before);
 const pullback=reference.length===6&&trigger.l<=high(reference)&&trigger.c>=high(reference)&&trigger.volume<volume&&last.c>trigger.h&&last.volume>volume;
 const matches=[pullback,ratio>=1.5&&retest(breakoutLevel),box&&ratio>=1.8&&retest(box.high),trigger.l<floor&&trigger.c>floor&&last.c>trigger.h,inCalendar&&opening&&retest(opening.h)&&ratio>=1.5];
 const lastClosed=Date.parse(last.ts)+quarter;
 const zoneAnchors=[reference.length?high(reference):null,breakoutLevel,box?.high,floor,opening?.h];
 const atr=mean(before.slice(-14).map((r,i)=>{const prev=before.at(i-15);return Math.max(r.h-r.l,Math.abs(r.h-prev.c),Math.abs(r.l-prev.c));}));
 const sessionEnd=Math.floor((now+28800000)/86400000)*86400000-28800000+1380*60000;
 return models.map((id,i)=>{
  const basic={...wait(id,matches[i]?'价格形态成立，待资金、盘口、成本及人工复核':'等待价格形态'),direction:side===1?'LONG':'SHORT',structureMatched:!!matches[i],confirmedAt:new Date(lastClosed).toISOString()};
  if(id==='DT03'&&before.length<120)return {...basic,reason:'15M 已收盘历史不足，压缩基准及突破回测合计需要122根'};
  if(id==='DT05'){
   if(!calendarKnown)return {...basic,reason:'美股交易日历尚未覆盖该日期'};
   if(!inCalendar)return {...basic,reason:'美股周末或休市，开盘区间模型停用'};
   // Opening range, breakout and retest each require a separate closed 15m bar.
   if(ny.format(sessionEnd).slice(-5)<='10:15')return {...basic,reason:'开盘区间、突破与回测收盘最早在北京时间23:15完成，已超过23:00新机会截止'};
  }
  if(!matches[i])return basic;
  const anchor=zoneAnchors[i],upper=anchor+.15*atr;
  const protection=(i===3?trigger.l:last.l)-.05*atr;
  // First established overhead pivot. A fabricated multiple of risk is not a target.
  const targets=priorHourly.filter((r,k)=>k>0&&k+1<priorHourly.length&&r.h>priorHourly[k-1].h&&r.h>priorHourly[k+1].h&&r.h>upper).map(r=>r.h);
  if(!targets.length||!(protection<anchor))return {...basic,reason:'缺少已确认第一目标或有效结构保护'};
  const edge=[anchor*side,upper*side].sort((a,b)=>a-b);
  return {...basic,structureAt:trigger.ts,entryLow:edge[0],entryHigh:edge[1],stop:protection*side,target:Math.min(...targets)*side,atr15:atr,
   expiresAt:new Date(Math.min(lastClosed+quarter,sessionEnd)).toISOString(),eventKey:[asset,side,trigger.ts,anchor*side].join(':'),parameterStatus:'INITIAL_REPLAY_ONLY'};
 });
}
