// Check the exact deployed CSV parser and official US Treasury transports.
import fs from 'node:fs';
const source = fs.readFileSync(new URL('../main-v188.js',import.meta.url),'utf8');
const start = source.indexOf('function parseTreasuryDailyCsv(');
const end = source.indexOf('\nfunction officialBlsRelayUrl',start);
if(start<0||end<=start) throw Error('PARSER_NOT_FOUND');
const parse = new Function(source.slice(start,end)+';return parseTreasuryDailyCsv')();
const year = new Date().getUTCFullYear();
const base = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/';
const urls = {
 monthly:base+'current-month/par-yield-curve/csv/current-month.csv',
 annual:base+'daily-treasury-rate-archives/par-yield-curve-rates-'+year+'.csv',
 annualQuery:base+'daily-treasury-rates.csv/'+year+'/all?type=daily_treasury_yield_curve&field_tdr_date_value='+year+'&page&_format=csv',
 currentJson:'https://home.treasury.gov/api/rates/daily_treasury_yield_curve/current.json'
};
for(const [id,url] of Object.entries(urls)){
 const row={id,url,checkedAt:new Date().toISOString()};
 try{
  const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(12000)});
  row.http=response.status;
  if(response.ok){
   if(id==='currentJson'){
    const value=await response.json();
    row.complete=value.complete===true&&value.legacy_type==='daily_treasury_yield_curve';
    row.effective=value.effective_date;row.currentDate=value.current?.Date;row.twoYear=value.current?.['2 Yr'];row.tenYear=value.current?.['10 Yr'];row.lastPublished=value.effective_date;
   }else{
    const result=parse(await response.text());
    row.asOf=result.asOf;row.yield2yPct=result.yield2yPct;row.yield10yPct=result.yield10yPct;
   }
  }else await response.body?.cancel();
 }catch(error){row.error=/^TREASURY_[A-Z_]+$/.test(error.message)?error.message:'TRANSPORT_OR_PARSE_FAILED';}
 console.log(JSON.stringify(row));
}
