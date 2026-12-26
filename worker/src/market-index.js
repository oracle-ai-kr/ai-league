/* 코스피와 코스닥 지수의 일봉. 금융위원회 지수시세정보 V3 (공공데이터포털 15094807). 종목 시세와 같은 키를 쓰고, 활용신청은 따로 한다.
   새 표를 만들지 않고 daily_candles_raw 에 ticker 를 KOSPI, KOSDAQ 로, source 를 다르게 넣는다. 종목을 고르는 곳은 모두 universe_tickers 나 source 로 걸러서 섞이지 않는다.
   진행 상황은 collect_jobs 의 *index 줄에 적는다(status 는 언제나 on 이라 종목 수집과 고정, 정산이 기다리지 않는다). */
import {parseKr} from "./data/kr-public-api.js";
import {buildBars} from "./bars.js";
export const INDEXES={KOSPI:"코스피",KOSDAQ:"코스닥"}, IDX_SOURCE="data.go.kr/15094807", FIRST="2023-01-02";
const URL_IDX="https://apis.data.go.kr/1160100/GetMarketIndexInfoService_V3/getStockMarketIndex_V3", SCALE=100;
const num=v=>{const s=String(v??"").replace(/,/g,"").trim(), n=s===""?NaN:Number(s);return Number.isFinite(n)?n:null}, iso=d=>d.slice(0,4)+"-"+d.slice(4,6)+"-"+d.slice(6);
const encKey=k=>/%[0-9A-Fa-f]{2}/.test(k)?k:encodeURIComponent(k), next=d=>new Date(Date.parse(d+"T00:00:00Z")+864e5).toISOString().slice(0,10).replace(/-/g,"");
/* 응답 한 줄을 봉으로. 이름이 다르거나 값이 비면 버린다 */
export function toIndexCandle(code,x){
 const d=String(x.basDt??""), c={date:/^\d{8}$/.test(d)?iso(d):null,open:num(x.mkp),high:num(x.hipr),low:num(x.lopr),close:num(x.clpr),volume:num(x.trqu)};
 return String(x.idxNm??"").trim()===INDEXES[code]&&Object.values(c).every(v=>v!==null)&&c.close>0?{ticker:code,...c}:null;
}
const note=(env,msg,newest)=>env.DB.prepare("INSERT INTO collect_jobs (ticker,status,msg,newest) VALUES ('*index','on',?1,?2) ON CONFLICT(ticker) DO UPDATE SET msg=excluded.msg,newest=COALESCE(excluded.newest,newest),updated_at=datetime('now')").bind(String(msg).slice(0,300),newest||null).run();
/* 종목 일봉이 들어온 날까지 따라간다. 활용신청이 안 됐거나 응답이 이상하면 까닭만 적고 끝낸다. 다른 일은 막지 않는다. */
export async function collectIndex(env){
 const until=(await env.DB.prepare("SELECT newest FROM collect_jobs WHERE ticker='*daily'").first())?.newest, key=String(env.DATA_GO_KR_KEY||"").trim(); if(!until||!key) return "";
 const have=new Map(((await env.DB.prepare("SELECT ticker,MAX(date) AS d FROM daily_candles_raw WHERE source=? GROUP BY ticker").bind(IDX_SOURCE).all()).results||[]).map(x=>[x.ticker,x.d])), out=[];
 if(Object.keys(INDEXES).every(c=>(have.get(c)||"")>=until)) return "";
 for(const [code,name] of Object.entries(INDEXES)){
  if((have.get(code)||"")>=until) continue;
  let p; try{const q=new URLSearchParams({resultType:"json",numOfRows:"2000",pageNo:"1",idxNm:name,beginBasDt:have.has(code)?next(have.get(code)):FIRST.replace(/-/g,"")});p=parseKr(await (await fetch(URL_IDX+"?serviceKey="+encKey(key)+"&"+q,{signal:AbortSignal.timeout(30000)})).text())}catch(e){p={code:"NETWORK",msg:String(e?.name||"Error"),items:[]}}
  if(p.code!=="00"){await note(env,"지수 API "+p.code+" "+String(p.msg).split(key).join("(가림)").split(encKey(key)).join("(가림)"));return "지수 못 받음 "+p.code;}
  const rows=p.items.map(x=>toIndexCandle(code,x)).filter(c=>c&&c.date<=until);
  if(rows.length) await env.DB.prepare("INSERT INTO daily_candles_raw (ticker,date,open,high,low,close,volume,source) SELECT ?1,json_extract(value,'$.date'),json_extract(value,'$.open'),json_extract(value,'$.high'),json_extract(value,'$.low'),json_extract(value,'$.close'),json_extract(value,'$.volume'),?2 FROM json_each(?3) WHERE true ON CONFLICT(ticker,date,source) DO NOTHING").bind(code,IDX_SOURCE,JSON.stringify(rows)).run();
  out.push(code+" "+rows.length);
 }
 const newest=(await env.DB.prepare("SELECT MIN(d) AS d FROM (SELECT MAX(date) AS d FROM daily_candles_raw WHERE source=? GROUP BY ticker HAVING ticker IN ('KOSPI','KOSDAQ'))").bind(IDX_SOURCE).first())?.d;
 await note(env,out.join(" · "),newest); return "지수 "+out.join(" · ");
}
/* 종목과 같은 모양의 봉과 이동평균선. 지수는 소수 둘째 자리까지라 100을 곱해 셈하고 되돌린다. 자료가 없으면 null */
export async function indexBars(env,code,asOf){
 const rows=(await env.DB.prepare("SELECT date,open,high,low,close,volume FROM daily_candles_raw WHERE ticker=? AND source=? AND date<=? ORDER BY date").bind(code,IDX_SOURCE,asOf).all()).results||[]; if(!rows.length) return null;
 const b=buildBars(rows.map(r=>({...r,open:r.open*SCALE,high:r.high*SCALE,low:r.low*SCALE,close:r.close*SCALE})),[],asOf), back=r=>r&&r.map((v,i)=>i===0||i===5||v==null?v:Math.round(v)/SCALE);
 return {...b,d:b.d.map(back),w:b.w.map(back),m:b.m.map(back),week_in_progress:back(b.week_in_progress),month_in_progress:back(b.month_in_progress)};
}
/* 그 날짜까지 자료가 있는 지수의 이름들. 참가자 화면이 지수 단추를 보여 줄지 정할 때 쓴다 */
export const indexReady=async(env,asOf)=>((await env.DB.prepare("SELECT DISTINCT ticker FROM daily_candles_raw WHERE source=? AND date<=? ORDER BY ticker").bind(IDX_SOURCE,asOf).all()).results||[]).map(x=>x.ticker).filter(t=>INDEXES[t]);
/* 공개 그래프용: 첫 체결일 종가를 0으로 놓고 견줄 수 있게 그날부터의 종가. 없으면 null */
export async function indexCloses(env,from,to){
 const r=(await env.DB.prepare("SELECT ticker,date,close FROM daily_candles_raw WHERE source=? AND date>=? AND date<=? ORDER BY date").bind(IDX_SOURCE,from,to).all()).results||[], out={};
 for(const x of r) (out[x.ticker]??=[]).push([x.date,x.close]);
 return Object.keys(out).length?out:null;
}
