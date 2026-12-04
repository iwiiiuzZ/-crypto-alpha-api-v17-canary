import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {statistics} from '../modules/desk-autonomy.mjs';

// Replay the exact release handler against a read-only copy of an exported journal.
export async function auditPaperSnapshot(records,manifest){
  const source=readFileSync(new URL('../main-v188.js',import.meta.url));
  const hash=createHash('sha1').update('blob '+source.length+'\0').update(source).digest('hex');
  assert.equal(hash,manifest.sourceGitBlobSha,'Production source fingerprint mismatch');
  const code=source.toString('utf8');
  const start=code.indexOf('async function deskLedgerStatistics(');
  const end=code.indexOf('async function deskJournal(',start);
  assert.ok(start>=0&&end>start);
  const prefix='desk:v2:journal:';
  const summarize=runInNewContext('('+code.slice(start,end).trim()+')',{AlphaDeskAutonomy:{statistics},DESK_JOURNAL_PREFIX:prefix});
  // Data arrives newest first from the SQLite query. Preserve that order over pagination.
  const entries=records.map((row,i)=>[prefix+String(records.length-i).padStart(8,'0'),row]);
  const storage={list:async({prefix:requested,reverse,limit,end})=>{
    assert.equal(requested,prefix);assert.equal(reverse,true);
    return new Map(entries.filter(([key])=>!end||key<end).slice(0,limit));
  }};
  const summary=await summarize({ctx:{storage}});
  const active=records.filter(row=>['BTC','ZEC'].includes(row.plan?.asset));
  assert.equal(summary.recordCount,records.length);
  assert.equal(summary.supportedRecordCount,active.length);
  for(const [rows,stats] of [[active,summary],[records,summary.allHistory]]){
    const resolved=rows.filter(r=>!r.uncertain&&['WIN','LOSS','TIME_EXIT'].includes(r.status)&&Number.isFinite(r.exit?.netR));
    const net=resolved.reduce((sum,r)=>sum+r.exit.netR,0);
    assert.equal(stats.sampleSize,resolved.length);
    assert.equal(stats.winRate,resolved.length?resolved.filter(r=>r.exit.netR>0).length/resolved.length:null);
    assert.equal(stats.netExpectancyR,resolved.length?net/resolved.length:null);
  }
  return {sourceBlob:hash,records:records.length,supported:active.length,archivedOtherOrUnknown:records.length-active.length,
    resolvedPaperSamples:summary.sampleSize,winRate:summary.winRate,netExpectancyR:summary.netExpectancyR,
    scope:'Exact release ledger handler replayed on captured records; live website display and real fills require separate evidence'};
}
