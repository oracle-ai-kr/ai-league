/* 국내 일봉 수집. 바깥에서 부를 수 있는 주소는 없고 예약 실행(wrangler.toml 의 crons)으로만 돈다.
   과거: collect_jobs 에서 pending 인 종목만 하나씩, 2020-01-02 부터 전부 받는다.
   날마다: *daily 줄이 on 일 때만, 이미 done 인 종목만 하루치 1번 호출로 더한다.
   daily_candles_raw 에는 원주가 그대로 넣는다. 거래정지일은 시가·고가·저가·거래량이 0 이고 종가만 있다. */
import {fetchKrDaily,toCandle,KR_SOURCE} from "./data/kr-public-api.js";
const FIRST_DAY="20200101", ANCHOR="005930", BUDGET_MS=200e3, MAX_TRIES=3;
const iso=d=>d.slice(0,4)+"-"+d.slice(4,6)+"-"+d.slice(6);
const flat=d=>d.replace(/-/g,"");
const nextDay=d=>new Date(Date.parse(d+"T00:00:00Z")+864e5).toISOString().slice(0,10);
const N=v=>Number(v);

/* 호가 단위(2023년 1월 전 표). 지금 표보다 같거나 커서 옛 날짜에도 쓸 수 있다. */
export const tick=p=>p<1000?1:p<5000?5:p<10000?10:p<50000?50:p<100000?100:p<500000?500:1000;
/* 기준가 = 종가 - 전일 대비. 전날 종가와 다르면 분할·권리락 같은 일이 있던 날이다.
   상장주식수 비율로 나눈 전날 종가가 기준가와 1호가 안으로 맞을 때만 auto, 나머지는 사람이 본다. */
export function findEvent(prev,x){
 const base=N(x.clpr)-N(x.vs), shares=N(x.lstgStCnt);
 if(!prev||!Number.isFinite(prev.close)||!Number.isFinite(base)||base===prev.close) return null;
 const r=shares>0&&prev.shares>0?shares/prev.shares:NaN;
 const ok=Number.isFinite(r)&&r!==1&&Math.abs(prev.close/r-base)<=tick(base);
 return {date:iso(x.basDt),prev_close:prev.close,base_price:base,prev_shares:prev.shares||null,shares:shares||null,
  ratio:ok?r:null,status:ok?"auto":"review",
  note:ok?null:(r===1?"기준가만 바뀜":"기준가와 상장주식수 비율이 맞지 않음")};
}
const row=c=>[c.ticker,c.date,c.open,c.high,c.low,c.close,c.volume];
/* 값이 달라졌을 때만 고친다. 같은 자료를 다시 받아도 fetched_at 이 바뀌지 않는다. */
const putCandles=(env,rows)=>env.DB.prepare(`INSERT INTO daily_candles_raw (ticker,date,open,high,low,close,volume,source)
 SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),json_extract(value,'$[5]'),json_extract(value,'$[6]'),?2
 FROM json_each(?1) WHERE true
 ON CONFLICT(ticker,date,source) DO UPDATE SET open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,volume=excluded.volume,fetched_at=datetime('now')
 WHERE daily_candles_raw.open IS NOT excluded.open OR daily_candles_raw.high IS NOT excluded.high OR daily_candles_raw.low IS NOT excluded.low OR daily_candles_raw.close IS NOT excluded.close OR daily_candles_raw.volume IS NOT excluded.volume`)
 .bind(JSON.stringify(rows),KR_SOURCE);
/* 이미 있는 줄은 그대로 둔다. 사람이 confirmed, ignored 로 정한 것을 덮지 않는다. */
const putEvents=(env,list)=>env.DB.prepare(`INSERT INTO price_events (ticker,date,prev_close,base_price,prev_shares,shares,ratio,status,note,source)
 SELECT json_extract(value,'$.ticker'),json_extract(value,'$.date'),json_extract(value,'$.prev_close'),json_extract(value,'$.base_price'),json_extract(value,'$.prev_shares'),json_extract(value,'$.shares'),json_extract(value,'$.ratio'),json_extract(value,'$.status'),json_extract(value,'$.note'),?2
 FROM json_each(?1) WHERE true ON CONFLICT(ticker,date,source) DO NOTHING`).bind(JSON.stringify(list),KR_SOURCE);

/* 받은 자료가 온전한지. 문제가 있으면 글을, 없으면 null 을 준다. */
function problem(r,c){
 if(r.http!==200||r.code!=="00") return "API "+r.http+" "+r.code+" "+r.msg;
 if(!r.items.length) return "0줄";
 if(r.items.length!==r.total) return "받은 줄 "+r.items.length+" / 전체 "+r.total;
 if(c.some(x=>!x)) return "빈 값이 있는 줄 "+c.filter(x=>!x).length;
 return null;
}
export async function backfillOne(env,ticker){
 const r=await fetchKrDaily(env,{ticker,begin:FIRST_DAY,rows:10000,timeout:60000});
 const items=[...r.items].sort((a,b)=>String(a.basDt).localeCompare(String(b.basDt))), c=items.map(toCandle);
 const p=problem(r,c); if(p) return {ok:false,msg:p};
 if(c.some(x=>x.ticker!==ticker)) return {ok:false,msg:"다른 종목이 섞임"};
 if(new Set(c.map(x=>x.date)).size!==c.length) return {ok:false,msg:"같은 날이 두 번 있음"};
 const events=items.slice(1).map((x,i)=>findEvent({close:c[i].close,shares:N(items[i].lstgStCnt)},x)).filter(Boolean).map(e=>({ticker,...e}));
 await env.DB.batch([putCandles(env,c.map(row)),putEvents(env,events)]);
 const s=await env.DB.prepare("SELECT COUNT(*) AS n FROM daily_candles_raw WHERE ticker=? AND source=?").bind(ticker,KR_SOURCE).first();
 if(s.n!==c.length) return {ok:false,msg:"저장된 줄 "+s.n+" / 받은 줄 "+c.length};
 const last=c[c.length-1];
 await env.DB.prepare("UPDATE collect_jobs SET status='done',total=?2,saved=?3,oldest=?4,newest=?5,last_close=?6,last_shares=?7,msg=?8,updated_at=datetime('now') WHERE ticker=?1")
  .bind(ticker,r.total,s.n,c[0].date,last.date,last.close,N(items[items.length-1].lstgStCnt),"기준가가 바뀐 날 "+events.length+" (자동 "+events.filter(e=>e.status==="auto").length+")").run();
 return {ok:true,saved:s.n,events:events.length};
}
export async function runBackfill(env){
 const t0=Date.now(), log=[];
 await env.DB.prepare("UPDATE collect_jobs SET status='pending',msg='멈춰서 다시 받음' WHERE status='running' AND updated_at<datetime('now','-20 minutes')").run();
 while(Date.now()-t0<BUDGET_MS){
  /* 고르기와 잡기를 한 문장으로 해서 두 번 겹쳐 돌아도 같은 종목을 같이 받지 않는다. */
  const j=await env.DB.prepare("UPDATE collect_jobs SET status='running',tries=tries+1,updated_at=datetime('now') WHERE status='pending' AND ticker=(SELECT ticker FROM collect_jobs WHERE status='pending' ORDER BY tries,ticker LIMIT 1) RETURNING ticker,tries").first();
  if(!j) break;
  let r; try{r=await backfillOne(env,j.ticker)}catch(e){r={ok:false,msg:"오류 "+String(e?.message||e).slice(0,200)}}
  log.push(j.ticker+(r.ok?" "+r.saved:" 실패 "+r.msg));
  if(!r.ok){
   await env.DB.prepare("UPDATE collect_jobs SET status=?2,msg=?3,updated_at=datetime('now') WHERE ticker=?1").bind(j.ticker,j.tries>=MAX_TRIES?"error":"pending",r.msg).run();
   break; /* 한도나 키 문제일 수 있어 이번에는 멈추고 다음 예약 때 다시 한다. */
  }
 }
 return log;
}
const dailyNote=(env,msg,newest)=>env.DB.prepare("UPDATE collect_jobs SET msg=?1,newest=COALESCE(?2,newest),updated_at=datetime('now') WHERE ticker='*daily'").bind(msg,newest||null).run();
/* at 은 예약된 때(ms). 한국 시간 19시 40분 회차가 그날의 마지막이다. */
export async function runDaily(env,at=Date.now()){
 const sw=await env.DB.prepare("SELECT status,newest,msg FROM collect_jobs WHERE ticker='*daily'").first();
 if(sw?.status!=="on") return "꺼짐";
 if(!sw.newest) return "시작 날짜 없음";
 const a=await fetchKrDaily(env,{ticker:ANCHOR,begin:flat(nextDay(sw.newest)),rows:100,timeout:40000});
 if(a.http!==200||a.code!=="00"){await dailyNote(env,"API "+a.http+" "+a.code+" "+a.msg);return "API 오류";}
 const days=[...new Set(a.items.map(x=>String(x.basDt)))].sort().slice(0,5);
 /* 연결이 잠깐 끊겼던 옛 오류 글이 남지 않게 지운다. */
 if(!days.length){if(String(sw.msg||"").startsWith("API ")) await dailyNote(env,"정상 · 새 자료 없음");return "새 날 없음";}
 const kst=new Date(at+9*3600e3), last=kst.getUTCHours()*60+kst.getUTCMinutes()>=19*60+40;
 let prev=sw.newest;
 for(const d of days){
  const day=iso(d), r=await fetchKrDaily(env,{date:d,rows:10000,timeout:60000});
  const raw=new Map(r.items.map(x=>[String(x.srtnCd).replace(/^A(?=.{6}$)/,""),x]));
  const jobs=(await env.DB.prepare("SELECT ticker,newest,last_close,last_shares FROM collect_jobs WHERE status='done' AND newest<?").bind(day).all()).results||[];
  const mine=jobs.filter(j=>raw.has(j.ticker)), c=mine.map(j=>toCandle(raw.get(j.ticker)));
  const p=problem(r,c)||(r.items.some(x=>String(x.basDt)!==d)?"다른 날이 섞임":null);
  if(p){await dailyNote(env,day+" "+p);return day+" "+p;}
  /* 어제까지 있던 종목이 안 보이면 아직 덜 올라온 것일 수 있어 그날 마지막 회차까지 기다린다. */
  const gone=jobs.filter(j=>!raw.has(j.ticker)&&j.newest>=prev).map(j=>j.ticker);
  if(gone.length&&!last){const m=day+" 아직 안 보이는 종목 "+gone.length+": "+gone.slice(0,10).join(" ");await dailyNote(env,m);return m;}
  /* 사이에 빠진 날이 있는 종목은 하루만 더하지 않고 처음부터 다시 받는다. */
  const fresh=mine.map((j,i)=>({j,c:c[i],x:raw.get(j.ticker)})).filter(o=>o.j.newest>=prev), stale=mine.filter(j=>j.newest<prev).map(j=>j.ticker);
  const events=fresh.map(o=>{const e=findEvent({close:o.j.last_close,shares:o.j.last_shares},o.x);return e&&{ticker:o.j.ticker,...e}}).filter(Boolean);
  const msg=day+" "+fresh.length+"종목"+(events.length?" · 기준가 바뀜 "+events.map(e=>e.ticker).join(" "):"")+(gone.length?" · 안 보임 "+gone.join(" "):"")+(stale.length?" · 다시 받음 "+stale.join(" "):"");
  await env.DB.batch([
   putCandles(env,fresh.map(o=>row(o.c))),
   putEvents(env,events),
   env.DB.prepare("UPDATE collect_jobs SET newest=?2,last_close=j.c,last_shares=j.s,total=total+1,saved=saved+1,updated_at=datetime('now') FROM (SELECT json_extract(value,'$[0]') AS t,json_extract(value,'$[1]') AS c,json_extract(value,'$[2]') AS s FROM json_each(?1)) AS j WHERE collect_jobs.ticker=j.t")
    .bind(JSON.stringify(fresh.map(o=>[o.j.ticker,o.c.close,N(o.x.lstgStCnt)])),day),
   env.DB.prepare("UPDATE collect_jobs SET status='pending',tries=0,msg='빠진 날이 있어 다시 받음' WHERE ticker IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(stale)),
   env.DB.prepare("UPDATE collect_jobs SET msg=?1,newest=?2,updated_at=datetime('now') WHERE ticker='*daily'").bind(msg.slice(0,500),day)]);
  prev=day;
 }
 return "끝 "+prev;
}
