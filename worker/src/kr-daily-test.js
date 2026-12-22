/* 시험용: 국내 일봉 A 수정주가 · C 영문 섞인 코드 · B 하루치 전 종목. ?step=a|c|b (없으면 a)
   확인이 끝나면 이 파일과 router.js 의 두 줄을 지운다.
   바깥에서 고를 수 있는 건 step 셋뿐이고, D1 은 읽기만 한다. 원본은 한 줄만 보여준다. */
import {json} from "./http.js";
import {fetchKrDaily,toCandle} from "./data/kr-public-api.js";
const memo={};
const kst=ms=>new Date(ms+9*3600e3).toISOString();
const ymd=ms=>kst(ms).slice(0,10).replace(/-/g,"");
const n=v=>Number(v);
const head=r=>({http:r.http,code:r.code,msg:r.msg,total:r.total,got:r.items.length});
const byDate=a=>[...a].sort((x,y)=>String(x.basDt).localeCompare(String(y.basDt)));
/* 에코프로 5:1 액면분할(재개 2024-04-25). 정지 전 마지막 거래일을 찾으려고 4/1 부터 받는다. */
async function stepA(env){
 const r=await fetchKrDaily(env,{ticker:"086520",begin:"20240401",end:"20240501",rows:50});
 const it=byDate(r.items), out={...head(r),ticker:"086520",range:"20240401~20240430"};
 if(!it.length) return out;
 const line=x=>[x.basDt,x.mkp,x.hipr,x.lopr,x.clpr,x.trqu,x.vs,x.lstgStCnt];
 out.cols=["basDt","mkp","hipr","lopr","clpr","trqu","vs","lstgStCnt"];
 out.rows=it.map(line);
 out.last_traded_before_halt=it.filter(x=>x.basDt<"20240425"&&n(x.trqu)>0).map(line).pop()||null;
 out.unmapped=it.filter(x=>!toCandle(x)).map(x=>x.basDt);
 /* 기준가 = 종가 - 전일 대비. 앞날 종가와 다르면 그날 분할 · 권리락 같은 일이 있었다는 뜻이다. */
 out.base_differs=it.slice(1).map((x,i)=>[x.basDt,n(it[i].clpr),n(x.clpr)-n(x.vs)]).filter(([,p,b])=>p!==b);
 return out;
}
async function stepC(env,now){
 const u=await env.DB.prepare("SELECT ticker, market, name FROM universe_tickers WHERE market IN ('KOSPI','KOSDAQ') AND ticker GLOB '*[^0-9]*' ORDER BY ticker").all();
 const list=(u.results||[]).slice(0,10), out={universe_letter_codes:(u.results||[]).length,codes:[]};
 for(const t of list){
  const r=await fetchKrDaily(env,{ticker:t.ticker,begin:ymd(now-14*864e5),rows:30});
  const x=byDate(r.items).pop(), o={ticker:t.ticker,name:t.name,market:t.market,...head(r)};
  if(x) Object.assign(o,{api_code:x.srtnCd,api_name:x.itmsNm,api_market:x.mrktCtg,row:toCandle(x)});
  else{const k=await fetchKrDaily(env,{like:t.ticker.slice(0,5),begin:ymd(now-14*864e5),rows:30});
   o.like={...head(k),codes:[...new Set(k.items.map(y=>y.srtnCd+" "+y.itmsNm))].slice(0,5)};}
  out.codes.push(o);
 }
 return out;
}
async function stepB(env,now){
 const l=await fetchKrDaily(env,{ticker:"005930",begin:ymd(now-14*864e5),rows:30});
 const date=byDate(l.items).pop()?.basDt;
 if(!date) return {latest:head(l)};
 const out={date,calls:[]}; let best=null;
 for(const rows of [1,1000,3000,5000,10000]){
  const t=Date.now(), r=await fetchKrDaily(env,{date,rows,timeout:40000});
  out.calls.push({rows,...head(r),ms:Date.now()-t});
  if(!best||r.items.length>best.items.length) best=r;
 }
 /* 한 번에 주는 줄 수에 한도가 있으면 그 크기로 나눠 끝까지 받는다. */
 const all=[...best.items], size=best.items.length;
 for(let page=2;size&&all.length<best.total&&page<=12;page++){
  const r=await fetchKrDaily(env,{date,rows:size,page,timeout:40000});
  out.calls.push({rows:size,page,...head(r)});
  if(!r.items.length) break;
  all.push(...r.items);
 }
 const it=all, cnt=f=>it.reduce((a,x)=>{const k=f(x);a[k]=(a[k]||0)+1;return a},{});
 const have=new Map(it.map(x=>[toCandle(x)?.ticker??String(x.srtnCd),x]));
 out.total=best.total; out.got=it.length; out.unique=have.size;
 out.markets=cnt(x=>x.mrktCtg); out.dates=cnt(x=>x.basDt);
 out.not_common=it.filter(x=>!/0$/.test(x.srtnCd)).length;
 out.letter_codes=it.filter(x=>/[A-Z]/.test(x.srtnCd)).length;
 out.volume_zero=it.filter(x=>n(x.trqu)===0).length;
 out.open_zero=it.filter(x=>n(x.mkp)===0).length;
 out.unmapped=it.filter(x=>!toCandle(x)).length;
 const u=await env.DB.prepare("SELECT ticker, market, name FROM universe_tickers WHERE market IN ('KOSPI','KOSDAQ')").all();
 const U=u.results||[];
 out.universe=U.length;
 out.universe_missing=U.filter(t=>!have.has(t.ticker)).map(t=>t.ticker+" "+t.name);
 out.universe_market_differs=U.filter(t=>have.has(t.ticker)&&have.get(t.ticker).mrktCtg!==t.market).map(t=>t.ticker+" "+have.get(t.ticker).mrktCtg);
 out.universe_volume_zero=U.filter(t=>have.has(t.ticker)&&n(have.get(t.ticker).trqu)===0).map(t=>{const x=have.get(t.ticker);return [t.ticker,x.itmsNm,x.mkp,x.hipr,x.lopr,x.clpr].join(" ")});
 out.sample_raw=have.get("005930")||it[0]||null;
 return out;
}
const STEPS={a:stepA,c:stepC,b:stepB};
export async function krDailyTest(env,step="a"){
 if(!Object.hasOwn(STEPS,step)) return json({error:"step 은 a, c, b"},400,env);
 const now=Date.now(), m=memo[step];
 if(m&&now<m.until) return json({...m.out,cached:true},200,env);
 const out={test:"kr-daily-"+step,called_at_kst:kst(now).slice(0,19)+"+09:00",...await STEPS[step](env,now)};
 memo[step]={out,until:now+60e3*(out.got?10:1)};
 return json(out,200,env);
}
