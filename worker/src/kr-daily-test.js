/* 시험용: 국내 일봉 1종목(005930) 최근 10일. 확인이 끝나면 이 파일과 router.js 의 두 줄을 지운다.
   바깥에서 바꿀 수 있는 값이 없고, D1 에 쓰지 않는다. 원본은 하루치만 보여준다. */
import {json} from "./http.js";
import {fetchKrDaily,toCandle} from "./data/kr-public-api.js";
const TICKER="005930", DAYS=10;
let memo=null, until=0;
const kst=ms=>new Date(ms+9*3600e3).toISOString();
export async function krDailyTest(env){
 const now=Date.now();
 if(memo&&now<until) return json({...memo,cached:true},200,env);
 const begin=kst(now-24*864e5).slice(0,10).replace(/-/g,"");
 const r=await fetchKrDaily(env,{ticker:TICKER,begin,rows:30});
 const out={test:"kr-daily",called_at_kst:kst(now).slice(0,19)+"+09:00",ticker:TICKER,begin,
  http:r.http,code:r.code,msg:r.msg,total:r.total};
 const items=[...r.items].sort((a,b)=>String(b.basDt).localeCompare(String(a.basDt))).slice(0,DAYS);
 if(items.length){
  const c=items.map(toCandle), n=v=>Number(v);
  const pairs=items.slice(0,-1).map((x,i)=>[x,items[i+1]]);
  out.fields=Object.entries(items[0]).map(([k,v])=>k+":"+typeof v);
  out.dates=items.map(x=>x.basDt);
  out.sample_raw=items[0];
  out.sample_row=c[0];
  out.checks={rows:items.length,mapped:c.filter(Boolean).length,
   only_ticker:c.every(x=>x&&x.ticker===TICKER),
   high_low_ok:c.filter(x=>x&&x.high>=Math.max(x.open,x.close)&&x.low<=Math.min(x.open,x.close)).length,
   cap_is_close_x_shares:items.filter(x=>n(x.clpr)*n(x.lstgStCnt)===n(x.mrktTotAmt)).length,
   change_is_close_minus_prev:pairs.filter(([a,b])=>n(a.clpr)-n(b.clpr)===n(a.vs)).length+"/"+pairs.length};
  out.closes=c.map(x=>x&&[x.date,x.close,x.volume]);
 }
 memo=out; until=now+(items.length?600e3:30e3);
 return json(out,200,env);
}
