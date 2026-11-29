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
