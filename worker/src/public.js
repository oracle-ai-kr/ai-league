import {json,corsHeaders} from "./http.js";
import {kindOf,ruleRound} from "./rounds.js";
import {MIN_ROUND,tooMuchCash} from "./rules.js";
import {roundDays} from "./settle.js";
import {START_CASH,units,qty} from "./pipeline.js";
import {KR_SOURCE} from "./data/kr-public-api.js";
import {finalSubs,accountOf} from "./organizer.js";
import {dummyTag} from "./dummy.js";
const all=async q=>(await q.all()).results||[], r4=x=>Math.round(x*1e4)/1e4, SEASON_END="season_ended";
export async function publicSummary(env){return json({season:1,status:"준비 중",participants:["메타 뮤즈","클로드 듀엣","피클","구글 제미니","챗지피티 Dots"],note:"무료 공개용, 수익사업 아님"},200,env)}
const seasonEnded=async env=>!!(await env.DB.prepare("SELECT 1 AS x FROM audit_logs WHERE action=? LIMIT 1").bind(SEASON_END).first());

/* 그 회차를 발표할 때 보이던 마지막 날. 기록이 없으면 null(멈추지 않음) */
const frozenAt=async(env,n)=>(await env.DB.prepare("SELECT json_extract(detail,'$.as_of') AS d FROM audit_logs WHERE action='round_revealed' AND json_extract(detail,'$.round')=? ORDER BY id LIMIT 1").bind(n).first())?.d||null;
/* 누구나 보는 줄. 목표 현금 비중, 제출 시각, 주문 종류는 뺀다. 체결일 매매인지만 남긴다 */
const openRow=(x,day)=>({...x,submission:x.submission&&{skip:x.submission.skip,basis:x.submission.basis},executions:x.executions.map(({kind,...e})=>({...e,on_execution_day:e.executed_on===day}))});
export async function openResults(env,want){const r=await results(env,"real",want);return r.standings?{...r,standings:r.standings.map(x=>openRow(x,r.execution_date))}:r}
export const openJson=(o,env)=>new Response(JSON.stringify(o),{headers:{"content-type":"application/json","cache-control":"public, max-age=60",...corsHeaders(env)}});
/* 발표된 회차의 공개 내용. 다음 회차가 이미 체결됐어도 발표 전이면 새지 않게, 그 체결일 앞날까지의 기록만으로 보유를 다시 쌓는다.
   순위는 참가자 모두의 셈이 끝난 마지막 날(as_of) 하나로 매긴다. 발표한 뒤에는 발표를 누른 때의 as_of 에서 멈춘다(발표 기록 round_revealed 의 as_of).
   그 뒤에 생긴 매매와 평가액은 다음 발표 때 나온다. 마지막 회차만은 시즌을 끝내면 마지막 평가일까지 다시 나아간다.
   2회차부터 그 회차에 아무것도 내지 않았고 체결일에 현금이 70%를 넘던 참가자는 rule_unmet 이 true 이고 순위(rank)가 null 이며 맨 뒤에 온다.
   더미(dummy: true)는 수익률 순서대로 같은 표에 섞이지만 순위는 null 이고, 참가자 순위도 밀리지 않는다.
   peek 는 주최자 화면(season.js)에서만 켠다. 체결됐지만 발표하지 않은 회차까지 본다. 공개 주소에서는 절대 켜지 않는다.
   종목별 이유와 계획, 조건 주문은 공개하지 않는다. 공개 주소로 나갈 때는 openRow 로 목표 현금, 제출 시각, 주문 종류도 뺀다. */
export async function results(env,kind,want,peek=false){
 const {rounds,days}=await roundDays(env,"9999-12-31"), mine=rounds.filter(r=>r.kind===kind), open=mine.filter(r=>r.status==="revealed"||peek&&r.status==="executed"), rd=want==null?open[open.length-1]:open.find(r=>r.round===want);
 const base={ok:true,revealed_rounds:open.map(r=>r.round)};
 if(!rd) return {...base,visible:false,reason:want==null||mine.some(r=>r.round===want)?"발표 전":"없는 회차"};
 const cap=mine.filter(r=>r.round>rd.round&&r.day).map(r=>r.day).sort()[0]||"9999";
 const ended=kind==="real"&&await seasonEnded(env), stop=peek||ended&&rd===open[open.length-1]?null:await frozenAt(env,rd.round);
 const vals=(await all(env.DB.prepare("SELECT participant,date,equity,cash FROM daily_valuations WHERE date<?1 AND date<=?2 ORDER BY participant,date").bind(cap,stop||"9999"))).filter(v=>kindOf(v.participant)===kind);
 const by=new Map(); for(const v of vals){if(!by.has(v.participant)) by.set(v.participant,[]);by.get(v.participant).push(v);}
 const asOf=[...by.values()].map(a=>a[a.length-1].date).sort()[0]; if(!asOf) return {...base,visible:false,reason:"평가 기록 없음"};
 const [subs,exs,adj]=[
  await all(env.DB.prepare("SELECT participant,cash,basis,skip,received_at FROM submissions WHERE round=? AND is_final=1").bind(rd.round)),
  await all(env.DB.prepare("SELECT e.id,e.round,e.participant,e.ticker,u.name,e.side,e.kind,e.price,e.quantity,e.amount,e.fee,e.executed_on FROM executions e LEFT JOIN universe_tickers u ON u.ticker=e.ticker WHERE e.executed_on<=? ORDER BY e.id").bind(asOf)),
  await all(env.DB.prepare("SELECT participant,ticker,date,qty_after FROM holding_adjustments WHERE date<=? ORDER BY date,id").bind(asOf))];
 /* 보유 다시 쌓기: 같은 날이면 분할 조정이 먼저, 그다음 체결 순서대로 */
 const hold=new Map(), cost=new Map(), names=new Map(), log=[...adj.map(a=>({...a,d:a.date,o:0})),...exs.map(e=>({...e,d:e.executed_on,o:1}))].sort((a,b)=>a.d<b.d?-1:a.d>b.d?1:a.o-b.o||(a.id||0)-(b.id||0));
 for(const x of log){
  if(!by.has(x.participant)) continue;
  if(!hold.has(x.participant)) hold.set(x.participant,new Map());
  /* 체결일까지 산 값(평균단가 × 수량). 팔면 판 비율만큼 줄고, 분할로는 안 바뀐다. */
  if(x.o&&x.d<=rd.day){
   const k=x.participant+" "+x.ticker, v=cost.get(k)||0, had=hold.get(x.participant).get(x.ticker)||0;
   cost.set(k,x.side==="buy"?v+x.amount:had>0?v*(1-units(x.quantity)/had):0);
  }
  const h=hold.get(x.participant), u=x.o?(h.get(x.ticker)||0)+(x.side==="buy"?1:-1)*units(x.quantity):units(x.qty_after); if(x.name) names.set(x.ticker,x.name);
  if(u>0) h.set(x.ticker,u); else h.delete(x.ticker);
 }
 const need=[...new Set([...hold.values()].flatMap(h=>[...h.keys()]))];
 const close=new Map((need.length?await all(env.DB.prepare("SELECT j.value AS ticker,(SELECT close FROM daily_candles_raw d WHERE d.ticker=j.value AND d.source=?2 AND d.date<=?3 ORDER BY d.date DESC LIMIT 1) AS close FROM json_each(?1) j").bind(JSON.stringify(need),KR_SOURCE,asOf)):[]).map(x=>[x.ticker,x.close]));
 const table=[...by].map(([p,a])=>{
  const v=a.filter(x=>x.date<=asOf), n=v[v.length-1], s=subs.find(x=>x.participant===p), at=v.find(x=>x.date===rd.day); if(!n) return null;
  const inv=x=>x?r4(1-x.cash/x.equity):null;
  const paid=[...cost].reduce((a,[k,v])=>a+(k.startsWith(p+" ")?v:0),0), unmet=!s&&ruleRound(rd.round,kind)>=MIN_ROUND&&!!at&&tooMuchCash(at.cash,paid,at.equity-at.cash);
  return {participant:p,...dummyTag(p),rule_unmet:unmet,equity:n.equity,return:r4(n.equity/START_CASH-1),cash_weight:r4(n.cash/n.equity),invested:inv(n),invested_at_execution:inv(at),
   holdings:[...(hold.get(p)||[])].map(([t,u])=>({ticker:t,name:names.get(t)||null,quantity:qty(u),close:close.get(t),weight:r4(qty(u)*close.get(t)/n.equity)})).sort((x,y)=>y.weight-x.weight),
   submission:s?{skip:!!s.skip,cash:s.skip?null:s.cash,basis:s.basis,received_at:s.received_at}:null,
   ...stats(v,exs.filter(e=>e.participant===p)),
   executions:exs.filter(e=>e.participant===p&&e.round===rd.round).map(({id,participant,round,...e})=>e),
   history:v.map(x=>[x.date,x.equity])};
 }).filter(Boolean).sort((a,b)=>a.rule_unmet-b.rule_unmet||b.equity-a.equity||(a.participant<b.participant?-1:1));
 let n=0, prev=null;
 for(const x of table){if(x.rule_unmet||x.dummy){x.rank=null;continue;} n++; x.rank=prev?.equity===x.equity?prev.rank:n; prev=x;}
 const out={...base,visible:true,round:rd.round,execution_date:rd.day,as_of:asOf,start_cash:START_CASH,standings:table};
 /* 전략 선언문은 시즌이 끝난 뒤에만 */
 if(ended) out.strategies=(await all(env.DB.prepare("SELECT participant,entry,exit,weight,cash FROM strategy_declarations"))).filter(x=>kindOf(x.participant)===kind);
 return out;
}
/* 순위와 함께 보이는 셋(모두 소수, 0.05 = 5%). v: 날짜순 평가 기록, ex: 그날까지의 모든 체결
   max_drawdown: 평가액이 그때까지의 최고점(시작 자산 포함)에서 가장 크게 떨어진 비율. turnover: (매수액+매도액) ÷ 2 ÷ 평균 평가액, 시즌 누적. avg_cash_weight: 날마다 현금 ÷ 평가액의 평균 */
export function stats(v,ex){
 let top=START_CASH, dd=0; for(const x of v){top=Math.max(top,x.equity);dd=Math.max(dd,1-x.equity/top);}
 const mean=f=>v.reduce((s,x)=>s+f(x),0)/v.length;
 return {max_drawdown:r4(dd),turnover:r4(ex.reduce((s,e)=>s+e.amount,0)/2/mean(x=>x.equity)),avg_cash_weight:r4(mean(x=>x.cash/x.equity))};
}
const asked=req=>{const q=new URL(req.url).searchParams.get("round");return q===null?null:/^\d{1,3}$/.test(q)?Number(q):-1};
/* 누구나. 진짜 회차 중 발표된 것만 */
export async function publicResults(req,env){
 return openJson(await openResults(env,asked(req)),env);
}
/* 주최자만. 공개 주소와 같은 내용에 participants(제출 내용 · 지금 계좌 · 전략 선언문)를 더한다. 발표 전 회차도 보이고, 그때는 revealed 가 false 이며 순위(standings)는 없다.
   내지 않았어도 전략을 선언한 참가자는 tries 0 으로 나온다. */
export async function previewResults(req,env){
 const n=asked(req), kind=n>=901?"test":"real", {visible,reason,...r}=await results(env,kind,n);
 const rd=await env.DB.prepare("SELECT round,status FROM rounds WHERE round=?").bind(n??r.round??-1).first();
 if(!rd) return json({...r,visible,reason},200,env);
 const strat=(await all(env.DB.prepare("SELECT participant,entry,exit,weight,cash FROM strategy_declarations"))).filter(x=>kindOf(x.participant)===kind);
 const subs=await finalSubs(env,rd.round), out=[];
 for(const id of [...new Set([...subs,...strat].map(x=>x.participant))].sort()){
  const {participant,...s}=strat.find(x=>x.participant===id)||{};
  out.push({...dummyTag(id),...(subs.find(x=>x.participant===id)||{participant:id,received_at:null,cash:null,basis:null,skip:false,tries:0,items:[]}),strategy:participant?s:null,account:await accountOf(env,id)});
 }
 return json({...r,visible:true,round:rd.round,status:rd.status,revealed:rd.status==="revealed",participants:out},200,env);
}
/* 시즌 끝내기. 진짜 회차가 모두 발표되고 마지막 평가일까지 셈이 끝난 뒤 한 번만. 이때부터 전략 선언문이 공개된다.
   순위는 정산이 마지막 평가일에서 멈춰서 정해진다(settle.js). 그래서 언제 눌러도 결과가 같다. */
export async function endSeason(req,env,who){
 let b=null; try{b=await req.json()}catch{}
 if(b?.confirm!=="시즌 종료") return json({ok:false,errs:['confirm 에 "시즌 종료" 라고 적기']},400,env);
 if(await seasonEnded(env)) return json({ok:true,already:true},200,env);
 const c=await env.DB.prepare("SELECT COUNT(*) AS n,SUM(status='revealed') AS r FROM rounds WHERE kind='real'").first();
 if(!c.n||c.n!==c.r) return json({ok:false,errs:["아직 발표하지 않은 회차가 있음"]},409,env);
 const newest=(await env.DB.prepare("SELECT newest FROM collect_jobs WHERE ticker='*daily'").first())?.newest||"", {days,last}=await roundDays(env,newest), day=days.filter(d=>d<=last).pop();
 if(newest<last) return json({ok:false,errs:["마지막 평가일("+last+") 자료가 아직 없음. 다음 영업일 13시 뒤에 다시 누르기"]},409,env);
 const done=await all(env.DB.prepare("SELECT s.participant,(SELECT MAX(date) FROM daily_valuations v WHERE v.participant=s.participant) AS d FROM submissions s WHERE s.is_final=1 GROUP BY s.participant ORDER BY s.participant")), late=done.filter(x=>kindOf(x.participant)==="real"&&!((x.d||"")>=day)).map(x=>x.participant);
 if(late.length) return json({ok:false,errs:["마지막 평가일("+day+")까지 셈이 안 끝난 참가자: "+late.join(", ")]},409,env);
 await env.DB.prepare("INSERT INTO audit_logs (actor,action,detail) VALUES (?,?,?)").bind(who.id,SEASON_END,JSON.stringify({rounds:c.n,last_day:day})).run();
 return json({ok:true,last_day:day},200,env);
}
