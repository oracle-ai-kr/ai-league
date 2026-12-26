/* 참가 자료: 요약표(350줄)와 고른 종목의 상세 봉, 그리고 회차 자료 고정.
   요약표의 수익률, 이동평균선까지의 거리, range20 은 소수다(0.04 = 4%). market_cap(종가 × 상장주식수)과 value20(최근 20일 종가 × 거래량의 평균)은 억원.
   range20 은 거래가 있던 최근 20일의 (고가 - 저가) ÷ 전날 종가의 평균. 셈은 조정 봉, 종가는 기준 날짜의 실제 종가.
   참가자는 고정된 회차 자료만 본다. 주최자는 고정 전에도 as_of 를 적어 미리 볼 수 있다. */
import {json,corsHeaders} from "./http.js";
import {audit,sha256Hex} from "./db.js";
import {adjustDaily,tickerBars} from "./bars.js";
import {INDEXES,indexBars,indexReady} from "./market-index.js";
import {isHalted} from "./conditional.js";
import {KR_SOURCE} from "./data/kr-public-api.js";
import {kindOf,openRound,zoned,kstDate} from "./rounds.js";
export const MARKET="KR", MAX_NEW=20;
export const SUMMARY_COLS=["ticker","name","market","close","ret5","ret20","ret60","ma20_dist","ma60_dist","ma200_dist","volume_multiple","market_cap","value20","range20","halted","data_missing","flag"];
const FLAG={managed:"관리종목",delisting:"상장폐지 예고"};
const TF={daily:"d",weekly:"w",monthly:"m"}, CHUNK=50, BACK_DAYS=420, HOUR=3600e3;
const r4=x=>x==null||!Number.isFinite(x)?null:Math.round(x*1e4)/1e4;
const isDate=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||"");

/* 그 회차에 신규 편입을 막는 종목: 종목 → 까닭. 자료가 고정됐으면 고정된 요약표의 표시만 보고, 고정 전이면 지금까지 받은 명단을 본다. 거래정지 종목은 out.halted 에도 넣는다. */
export async function entryBlocks(env,round){
 const s=await snapshot(env,round), out=new Map(); out.halted=new Set(); out.frozen=!!s;
 if(!s){for(const [t,f] of await roundFlags(env,round)) out.set(t,f);return out;}
 const {cols,rows}=JSON.parse(s.summary), m=cols.indexOf("data_missing"), f=cols.indexOf("flag"), h=cols.indexOf("halted");
 for(const r of rows){if(r[h]){out.set(r[0],"거래정지");out.halted.add(r[0]);}if(r[m]) out.set(r[0],"자료 수집 실패");if(r[f]) out.set(r[0],r[f]);}
 return out;
}
const roundFlags=async(env,round)=>new Map(((await env.DB.prepare("SELECT ticker,kind FROM round_flags WHERE round=?").bind(round).all()).results||[]).map(x=>[x.ticker,FLAG[x.kind]||x.kind]));
/* 한 종목 한 줄. rows 는 기준 날짜까지의 원주가(날짜순), events 는 그 종목의 기준가 변경 목록. 자료가 없으면 null. */
export function summaryRow(t,rows,events,asOf,failed=false,flag="",shares=null){
 if(!rows.length) return null;
 const a=adjustDaily(rows,events), n=a.length, last=rows[n-1], c=a[n-1].close;
 const ret=k=>n>k?r4(c/a[n-1-k].close-1):null;
 const dist=k=>{if(n<k) return null;let s=0;for(let i=n-k;i<n;i++) s+=a[i].close;return r4(c/(s/k)-1)};
 /* 기준 날짜에 봉이 없거나 수집이 멈춘 종목은 data_missing. 거래정지일에는 봉이 있으므로 서로 다르다. 종가와 거래정지는 마지막으로 들어온 봉의 것. */
 const halted=isHalted(last), missing=failed||last.date<asOf;
 let vol=null; if(!halted&&!missing&&n>20){let s=0;for(let i=n-21;i<n-1;i++) s+=a[i].volume;vol=s>0?r4(a[n-1].volume/(s/20)):null}
 const cap=shares>0?Math.round(last.close*shares/1e8):null, r20=rows.slice(-20), val=r20.length===20?Math.round(r20.reduce((s,x)=>s+x.close*x.volume,0)/20/1e7)/10:null;
 const moves=[]; for(let i=n-1;i>0&&moves.length<20;i--) if(a[i].volume>0&&a[i-1].close>0) moves.push((a[i].high-a[i].low)/a[i-1].close); const range=moves.length===20?r4(moves.reduce((s,x)=>s+x,0)/20):null;
 return [t.ticker,t.name||t.ticker,t.market,last.close,ret(5),ret(20),ret(60),dist(20),dist(60),dist(200),vol,cap,val,range,halted,missing,flag];
}
const krTickers=async env=>(await env.DB.prepare("SELECT ticker,name,market FROM universe_tickers WHERE market IN ('KOSPI','KOSDAQ') ORDER BY ticker").all()).results||[];
const krEvents=async(env,asOf)=>(await env.DB.prepare("SELECT ticker,date,prev_close,base_price FROM price_events WHERE source=?1 AND date<=?2 AND status<>'ignored' ORDER BY ticker,date").bind(KR_SOURCE,asOf).all()).results||[];
export async function buildSummary(env,asOf,events,round){
 const tickers=await krTickers(env), ev=new Map(), out=[], flags=await roundFlags(env,round);
 const shares=new Map(((await env.DB.prepare("SELECT ticker,last_shares FROM collect_jobs WHERE last_shares>0").all()).results||[]).map(x=>[x.ticker,x.last_shares]));
 const failed=new Set(((await env.DB.prepare("SELECT ticker FROM collect_jobs WHERE status='error'").all()).results||[]).map(x=>x.ticker));
 for(const e of events){if(!ev.has(e.ticker)) ev.set(e.ticker,[]);ev.get(e.ticker).push(e);}
 const from=new Date(Date.parse(asOf+"T00:00:00Z")-BACK_DAYS*864e5).toISOString().slice(0,10);
 for(let i=0;i<tickers.length;i+=CHUNK){
  const part=tickers.slice(i,i+CHUNK), by=new Map(part.map(t=>[t.ticker,[]]));
  const q=await env.DB.prepare("SELECT ticker,date,open,high,low,close,volume FROM daily_candles_raw WHERE ticker IN (SELECT value FROM json_each(?1)) AND source=?2 AND date>=?3 AND date<=?4 ORDER BY ticker,date")
   .bind(JSON.stringify(part.map(t=>t.ticker)),KR_SOURCE,from,asOf).all();
  for(const x of q.results||[]) by.get(x.ticker).push(x);
  for(const t of part){const r=summaryRow(t,by.get(t.ticker),ev.get(t.ticker)||[],asOf,failed.has(t.ticker),flags.get(t.ticker)||"",shares.get(t.ticker));if(r) out.push(r);}
 }
 return out;
}

/* 회차 자료 고정. 마감 전에 들어와 있는 마지막 거래일로 고정하고, 한 번 고정하면 바꾸지 않는다.
   나중에 사람이 분할을 확인하거나 자료를 다시 받아도 참가 자료가 흔들리지 않게 요약표와 조정 목록을 같이 넣는다. */
export async function freezeRound(env,round,now=Date.now()){
 const have=await snapshot(env,round); if(have) return {ok:true,already:true,round,as_of:have.as_of,sha256:have.sha256};
 const rd=await env.DB.prepare("SELECT round,submit_deadline FROM rounds WHERE round=?").bind(round).first();
 if(!rd) return {ok:false,err:"없는 회차"};
 const end=zoned(rd.submit_deadline); if(!Number.isFinite(end)) return {ok:false,err:"마감 시각 설정 오류"};
 if(now>end) return {ok:false,err:"마감이 지나 고정할 수 없음"};
 const asOf=(await env.DB.prepare("SELECT newest FROM collect_jobs WHERE ticker='*daily'").first())?.newest;
 if(!isDate(asOf)) return {ok:false,err:"일봉 기준 날짜 없음"};
 const total=(await krTickers(env)).length;
 /* 기준 날짜 봉이 없는 종목은 요약표의 data_missing 으로 나간다. 어느 종목인지 기록에 남긴다. */
 const missing=((await env.DB.prepare("SELECT ticker FROM universe_tickers u WHERE market IN ('KOSPI','KOSDAQ') AND NOT EXISTS (SELECT 1 FROM daily_candles_raw d WHERE d.ticker=u.ticker AND d.date=?1 AND d.source=?2) ORDER BY ticker").bind(asOf,KR_SOURCE).all()).results||[]).map(x=>x.ticker);
 const events=await krEvents(env,asOf), rows=await buildSummary(env,asOf,events,round);
 if(rows.length!==total) return {ok:false,err:"요약표 줄 "+rows.length+" / 명단 "+total};
 const summary=JSON.stringify({cols:SUMMARY_COLS,rows}), ev=JSON.stringify(events);
 const hash=await sha256Hex(JSON.stringify([round,MARKET,asOf,total,summary,ev]));
 await env.DB.prepare("INSERT INTO round_snapshots (round,market,as_of,ticker_count,sha256,summary,events) VALUES (?,?,?,?,?,?,?) ON CONFLICT(round,market) DO NOTHING")
  .bind(round,MARKET,asOf,total,hash,summary,ev).run();
 const s=await snapshot(env,round);
 const flagged=rows.filter(r=>r[r.length-1]).map(r=>r[0]);
 await audit(env,"system","round_frozen",{round,as_of:s.as_of,ticker_count:total,missing,flagged,sha256:s.sha256});
 return {ok:true,round,as_of:s.as_of,ticker_count:total,missing,flagged,sha256:s.sha256};
}
/* 언제 고정하나. 어떤 날의 종가는 다음 평일 13:10 부터 들어온다.
   want: 마감 전에 들어올 수 있는 마지막 평일. 이 날 자료가 다 들어오면 바로 고정한다(일요일 18시 마감이면 금요일 13:15쯤).
   last: want 가 휴장이거나 자료가 늦으면 이때까지만 기다린다(들어올 날의 19:50, 마감이 더 이르면 마감 3시간 전). */
export function freezePlan(deadline){
 const DAY=864e5, wd=d=>new Date(d+"T00:00:00Z").getUTCDay()%6!==0, add=(d,n)=>new Date(Date.parse(d+"T00:00:00Z")+n*DAY).toISOString().slice(0,10);
 let come=kstDate(deadline); while(!wd(come)||Date.parse(come+"T13:10:00+09:00")>=deadline-HOUR) come=add(come,-1);
 let want=add(come,-1); while(!wd(want)) want=add(want,-1);
 return {want,from:Date.parse(come+"T13:10:00+09:00"),last:Math.min(Date.parse(come+"T19:50:00+09:00"),deadline-3*HOUR)};
}
/* 5분 예약에서 부른다. 다시 받는 중인 종목이 있으면 끝날 때까지 기다리되, 마감 24시간 안쪽이고 last 도 지났으면 기다리지 않는다. */
export async function autoFreeze(env,now=Date.now()){
 const open=(await env.DB.prepare("SELECT round,submit_deadline FROM rounds WHERE status='open' ORDER BY round").all()).results||[], out=[];
 for(const r of open){
  const end=zoned(r.submit_deadline); if(!(end>now)) continue;
  const p=freezePlan(end); if(now<p.from||await snapshot(env,r.round)) continue;
  const newest=(await env.DB.prepare("SELECT newest FROM collect_jobs WHERE ticker='*daily'").first())?.newest||"";
  if(newest<p.want&&now<p.last) continue;
  if(now<Math.max(p.last,end-24*HOUR)&&(await env.DB.prepare("SELECT COUNT(*) AS n FROM collect_jobs WHERE ticker<>'*daily' AND status IN ('pending','running')").first()).n) continue;
  const f=await freezeRound(env,r.round,now); out.push(r.round+"회차 "+(f.ok?"고정 "+f.as_of:"고정 못 함 "+f.err));
 }
 return out;
}
const snapshot=(env,round)=>env.DB.prepare("SELECT round,market,as_of,ticker_count,sha256,summary,events,created_at FROM round_snapshots WHERE round=? AND market=?").bind(round,MARKET).first();

const cell=v=>v==null?"":/[",\n]/.test(String(v))?'"'+String(v).replace(/"/g,'""')+'"':String(v);
export const csv=(cols,rows)=>[cols,...rows].map(r=>r.map(cell).join(",")).join("\n");
const fail=(status,errs,env,more)=>json({ok:false,errs:[errs],...more},status,env);
/* 부른 사람이 볼 수 있는 회차와 기준 날짜. 참가자는 열린 회차의 고정된 자료만. */
async function scope(u,env,who){
 const org=who.role==="organizer", q=u.searchParams, open=(await openRound(env,org?"real":kindOf(who.id)))?.round, given=q.get("round"), round=given===null?open:Number(given), want=q.get("as_of");
 if(want&&!isDate(want)) return {bad:fail(400,"as_of 는 2027-01-14 꼴",env)};
 if(!Number.isInteger(round)) return {bad:given===null?fail(409,"열린 회차 없음",env):fail(400,"round 는 숫자",env)};
 if(!org&&round!==open) return {bad:fail(403,"지금 열린 회차만 볼 수 있음",env)};
 const s=await snapshot(env,round);
 if(!org){
  if(!s) return {bad:fail(409,"아직 회차 자료가 고정되지 않음",env)};
  if(want&&want!==s.as_of) return {bad:fail(409,"이 회차의 기준 날짜는 "+s.as_of,env)};
 }
 if(s&&(!want||want===s.as_of)) return {round,as_of:s.as_of,frozen:true,frozen_at:s.created_at,sha256:s.sha256,summary:JSON.parse(s.summary),events:JSON.parse(s.events)};
 const newest=(await env.DB.prepare("SELECT newest FROM collect_jobs WHERE ticker='*daily'").first())?.newest, asOf=want||newest;
 if(!asOf||asOf>newest) return {bad:fail(409,"아직 없는 날짜. 가장 최근은 "+newest,env)};
 return {round,as_of:asOf,frozen:false,sha256:null,events:await krEvents(env,asOf)};
}
const text=(s,env)=>new Response(s,{headers:{"content-type":"text/csv; charset=utf-8",...corsHeaders(env)}});
export async function summaryView(req,env,who){
 const u=new URL(req.url), s=await scope(u,env,who); if(s.bad) return s.bad;
 const t=s.summary||{cols:SUMMARY_COLS,rows:await buildSummary(env,s.as_of,s.events,s.round)};
 if(u.searchParams.get("format")==="csv") return text(csv(t.cols,t.rows),env);
 const why=(await env.DB.prepare("SELECT ticker,kind,reason,source,checked_on FROM round_flags WHERE round=? ORDER BY ticker").bind(s.round).all()).results||[];
 return json({ok:true,round:s.round,as_of:s.as_of,frozen:s.frozen,frozen_at:s.frozen_at||null,sha256:s.sha256,count:t.rows.length,...t,flags:why.map(x=>({...x,kind:FLAG[x.kind]||x.kind})),index:await indexReady(env,s.as_of)},200,env);
}
export async function barsView(req,env,who){
 const u=new URL(req.url), q=u.searchParams, ticker=(q.get("ticker")||"").toUpperCase(), name=q.get("timeframe")||"daily", k=Object.hasOwn(TF,name)?TF[name]:null;
 if(!k) return fail(400,"timeframe 은 daily, weekly, monthly",env);
 const s=await scope(u,env,who); if(s.bad) return s.bad;
 /* 지수는 새 종목 20개에 세지 않는다 */
 if(Object.hasOwn(INDEXES,ticker)){
  const b=await indexBars(env,ticker,s.as_of); if(!b) return fail(404,"지수 자료가 아직 없음",env);
  if(q.get("format")==="csv") return text(csv(b.cols[k],b[k]),env);
  return json({ok:true,round:s.round,as_of:s.as_of,frozen:s.frozen,ticker,name:INDEXES[ticker],market:"INDEX",timeframe:name,count:b[k].length,cols:b.cols[k],rows:b[k],in_progress:k==="w"?b.week_in_progress:k==="m"?b.month_in_progress:null,adjusted:[]},200,env);
 }
 const t=await env.DB.prepare("SELECT ticker,name,market FROM universe_tickers WHERE ticker=? AND market IN ('KOSPI','KOSDAQ')").bind(ticker).first();
 if(!t) return fail(404,"명단 밖 종목: "+ticker.slice(0,20),env);
 const b=await tickerBars(env,ticker,s.as_of,s.events.filter(e=>e.ticker===ticker));
 if(!b) return fail(404,"봉 없음: "+ticker,env);
 let used=null;
 if(who.role==="participant"){
  const v=await countView(env,s.round,who.id,ticker);
  if(!v.ok) return fail(403,"이번 회차에 볼 수 있는 새 종목 "+MAX_NEW+"개를 모두 봄",env,{new_used:v.used,new_limit:MAX_NEW});
  used={new_used:v.used,new_limit:MAX_NEW,held:v.held};
 }
 if(q.get("format")==="csv") return text(csv(b.cols[k],b[k]),env);
 return json({ok:true,round:s.round,as_of:s.as_of,frozen:s.frozen,...t,timeframe:name,count:b[k].length,cols:b.cols[k],rows:b[k],
  in_progress:k==="w"?b.week_in_progress:k==="m"?b.month_in_progress:null,adjusted:b.adjusted,...used},200,env);
}
/* 새 종목 세기. 무엇을 봤는지는 주최자만 볼 수 있어 참가자에게는 개수만 준다. 일·주·월봉은 한 종목으로 세고, 이미 본 종목과 보유 종목은 다시 봐도 된다.
   세기와 넣기를 한 문장으로 해서 동시에 불러도 20개를 넘지 않는다. */
async function countView(env,round,who,ticker){
 const held=!!(await env.DB.prepare("SELECT 1 AS x FROM holdings WHERE participant=? AND ticker=? AND quantity>0").bind(who,ticker).first());
 if(!held) await env.DB.prepare("INSERT INTO bar_views (round,participant,ticker) SELECT ?1,?2,?3 WHERE (SELECT COUNT(*) FROM bar_views WHERE round=?1 AND participant=?2)<?4 ON CONFLICT(round,participant,ticker) DO NOTHING")
  .bind(round,who,ticker,MAX_NEW).run();
 const v=await env.DB.prepare("SELECT COUNT(*) AS n,SUM(ticker=?3) AS seen FROM bar_views WHERE round=?1 AND participant=?2").bind(round,who,ticker).first();
 return {ok:held||v.seen>0,held,used:v.n};
}
