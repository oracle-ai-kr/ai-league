/* 주최자의 실제 매매와 AI 매매를 나란히 보기. 주최자 키로만. 발표와 상관없이 셈이 끝난 날까지 나온다.
   my_trades 표는 이 파일에서만 읽고 쓴다. 공개 주소, 참가자 주소, 체결과 순위는 이 표를 모른다.
   산 자리(position)와 그 뒤 수익률(after)은 양쪽 모두 같은 함수(measure)로 셈한다. 값은 소수(0.04 = 4%). */
import {json} from "./http.js";
import {entryPosition} from "./conditional.js";
import {adjustDaily} from "./bars.js";
import {kindOf,kstDate} from "./rounds.js";
import {dummyTag} from "./dummy.js";
import {KR_SOURCE} from "./data/kr-public-api.js";
const ANCHOR="005930", CHUNK=40, BACK=420*864e5, MAX_MEMO=200;
const all=async q=>(await q.all()).results||[], bad=(s,e,env)=>json({ok:false,errs:[].concat(e)},s,env), r4=x=>Math.round(x*1e4)/1e4;
const isDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&new Date(s+"T00:00:00Z").toJSON()?.slice(0,10)===s, pos=v=>typeof v==="number"&&Number.isFinite(v)&&v>0;
const newestOf=async env=>(await env.DB.prepare("SELECT newest FROM collect_jobs WHERE ticker='*daily'").first())?.newest||null;

/* rows: 그 종목의 원주가(날짜순), events: 기준가 변경. price 는 그날의 실제 가격.
   position 은 전날까지의 봉으로 본 자리(settle.js 가 AI 매수에 남기는 값과 같은 셈), after 는 k 거래일 뒤 종가와 견준 값. 아직 안 지났으면 null.
   out_of_range 는 그날 저가와 고가 사이가 아닌 가격(정지일이면 저가와 고가가 0 이라 언제나 true) */
export function measure(rows,events,date,price){
 const ev=events.filter(e=>e.prev_close>0&&e.base_price>0), f=d=>ev.reduce((a,e)=>e.date>d?a*e.base_price/e.prev_close:a,1);
 const j=rows.findIndex(r=>r.date===date), before=adjustDaily(rows.filter(r=>r.date<date).slice(-260),ev.filter(e=>e.date<=date));
 const position=entryPosition(before,price); if(j<0) return {position,after:null,out_of_range:false};
 const base=price*f(date), ret=r=>r?r4(r.close*f(r.date)/base-1):null, last=rows[rows.length-1], day=rows[j];
 return {position,after:{d5:ret(rows[j+5]),d20:ret(rows[j+20]),now:ret(last),now_date:last.date},out_of_range:!(price>=day.low&&price<=day.high)};
}
/* 줄마다 measure 를 붙인다. 봉이 없는 종목(명단 밖)은 null */
async function measured(env,list,newest){
 const T=[...new Set(list.map(x=>x.ticker))], R=new Map(), E=new Map(); if(!T.length||!newest) return list.map(x=>({...x,position:null,after:null,out_of_range:false}));
 const from=new Date(Date.parse(list.map(x=>x.date).sort()[0]+"T00:00:00Z")-BACK).toISOString().slice(0,10);
 for(let i=0;i<T.length;i+=CHUNK){
  const js=JSON.stringify(T.slice(i,i+CHUNK));
  for(const x of await all(env.DB.prepare("SELECT ticker,date,open,high,low,close,volume FROM daily_candles_raw WHERE ticker IN (SELECT value FROM json_each(?1)) AND source=?2 AND date>=?3 AND date<=?4 ORDER BY ticker,date").bind(js,KR_SOURCE,from,newest))){if(!R.has(x.ticker)) R.set(x.ticker,[]);R.get(x.ticker).push(x);}
  for(const e of await all(env.DB.prepare("SELECT ticker,date,prev_close,base_price FROM price_events WHERE ticker IN (SELECT value FROM json_each(?1)) AND source=?2 AND date<=?3 AND status<>'ignored' ORDER BY date").bind(js,KR_SOURCE,newest))){if(!E.has(e.ticker)) E.set(e.ticker,[]);E.get(e.ticker).push(e);}
 }
 return list.map(x=>({...x,...(R.has(x.ticker)?measure(R.get(x.ticker),E.get(x.ticker)||[],x.date,x.price):{position:null,after:null,out_of_range:false})}));
}
export async function tradesView(req,env){
 const kind=new URL(req.url).searchParams.get("kind")??"real"; if(kind!=="real"&&kind!=="test") return bad(400,"kind 는 real 또는 test",env);
 const newest=await newestOf(env), tickers=await all(env.DB.prepare("SELECT ticker,name,market FROM universe_tickers WHERE market IN ('KOSPI','KOSDAQ') ORDER BY name")), name=new Map(tickers.map(t=>[t.ticker,t.name]));
 const mine=await all(env.DB.prepare("SELECT id,date,ticker,side,price,quantity,memo FROM my_trades ORDER BY date DESC,id DESC"));
 const ai=(await all(env.DB.prepare("SELECT e.id,e.participant,e.round,e.executed_on AS date,e.ticker,e.side,e.kind,e.price,e.amount/v.equity*100 AS weight FROM executions e LEFT JOIN daily_valuations v ON v.participant=e.participant AND v.date=e.executed_on ORDER BY e.executed_on DESC,e.id"))).filter(x=>kindOf(x.participant)===kind);
 const out=await measured(env,[...mine,...ai],newest), show=x=>({...x,name:name.get(x.ticker)||null});
 return json({ok:true,kind,as_of:newest,trades:out.slice(0,mine.length).map(show),ai:out.slice(mine.length).map(({id,weight,...x})=>({...show(x),...dummyTag(x.participant),weight:weight==null?null:Math.round(weight*100)/100})),tickers:tickers.map(t=>[t.ticker,t.name,t.market])},200,env);
}
const read=async req=>{try{const b=await req.json();return b&&typeof b==="object"?b:null}catch{return null}};
export async function addTrade(req,env){
 const b=await read(req); if(!b) return bad(400,"JSON 형식 오류",env);
 const errs=[], ticker=typeof b.ticker==="string"?b.ticker.trim().toUpperCase():"", memo=typeof b.memo==="string"?b.memo.replace(/\s+/g," ").trim():"", today=kstDate(Date.now());
 if(!isDate(b.date)||b.date<"2020-01-01") errs.push("date 는 2027-01-18 꼴"); else if(b.date>today) errs.push("아직 오지 않은 날짜: "+b.date);
 if(!/^[0-9][0-9A-Z]{5}$/.test(ticker)) errs.push("ticker 는 6자리 종목 코드");
 if(b.side!=="buy"&&b.side!=="sell") errs.push("side 는 buy 또는 sell");
 if(!pos(b.price)) errs.push("price 는 0보다 큰 숫자");
 if(b.quantity!=null&&!pos(b.quantity)) errs.push("quantity 는 0보다 큰 숫자이거나 비우기");
 if(b.memo!=null&&typeof b.memo!=="string"||[...memo].length>MAX_MEMO) errs.push("memo 는 "+MAX_MEMO+"자까지");
 if(errs.length) return bad(422,errs,env);
 /* 쉬는 날에 적은 것은 날짜를 잘못 적은 것이다. 자료가 아직 안 들어온 날은 주말만 거른다. */
 const newest=await newestOf(env), off=[0,6].includes(new Date(b.date+"T00:00:00Z").getUTCDay())||newest&&b.date<=newest&&!await env.DB.prepare("SELECT 1 AS x FROM daily_candles_raw WHERE ticker=?1 AND source=?2 AND date=?3").bind(ANCHOR,KR_SOURCE,b.date).first();
 if(off) return bad(422,"주식시장이 쉰 날: "+b.date,env);
 const r=await env.DB.prepare("INSERT INTO my_trades (date,ticker,side,price,quantity,memo) VALUES (?,?,?,?,?,?)").bind(b.date,ticker,b.side,b.price,b.quantity??null,memo||null).run();
 return json({ok:true,id:r.meta.last_row_id},200,env);
}
export async function deleteTrade(req,env){
 const b=await read(req); if(!Number.isInteger(b?.id)) return bad(400,"id 는 숫자",env);
 const r=await env.DB.prepare("DELETE FROM my_trades WHERE id=?").bind(b.id).run();
 return r.meta.changes?json({ok:true,id:b.id},200,env):bad(404,"없는 기록",env);
}
