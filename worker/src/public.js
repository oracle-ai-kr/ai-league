import {json,corsHeaders} from "./http.js";
import {kindOf} from "./rounds.js";
import {roundDays} from "./settle.js";
import {START_CASH,units,qty} from "./pipeline.js";
import {KR_SOURCE} from "./data/kr-public-api.js";
import {finalSubs,accountOf} from "./organizer.js";
const all=async q=>(await q.all()).results||[], r4=x=>Math.round(x*1e4)/1e4, SEASON_END="season_ended";
export async function publicSummary(env){return json({season:1,status:"준비 중",participants:["메타 뮤즈","클로드 듀엣","피클","구글 제미니","챗지피티 Dots"],note:"무료 공개용, 수익사업 아님"},200,env)}
const seasonEnded=async env=>!!(await env.DB.prepare("SELECT 1 AS x FROM audit_logs WHERE action=? LIMIT 1").bind(SEASON_END).first());

/* 발표된 회차의 공개 내용. 다음 회차가 이미 체결됐어도 발표 전이면 새지 않게, 그 체결일 앞날까지의 기록만으로 보유를 다시 쌓는다.
   순위는 참가자 모두의 셈이 끝난 마지막 날(as_of) 하나로 매긴다. */
export async function results(env,kind,want){
 const {rounds,days}=await roundDays(env,"9999-12-31"), mine=rounds.filter(r=>r.kind===kind), open=mine.filter(r=>r.status==="revealed"), rd=want==null?open[open.length-1]:open.find(r=>r.round===want);
 const base={ok:true,revealed_rounds:open.map(r=>r.round)};
 if(!rd) return {...base,visible:false,reason:want==null||mine.some(r=>r.round===want)?"발표 전":"없는 회차"};
 const cap=mine.filter(r=>r.round>rd.round&&r.day).map(r=>r.day).sort()[0]||"9999";
 const vals=(await all(env.DB.prepare("SELECT participant,date,equity,cash FROM daily_valuations WHERE date<? ORDER BY participant,date").bind(cap))).filter(v=>kindOf(v.participant)===kind);
 const by=new Map(); for(const v of vals){if(!by.has(v.participant)) by.set(v.participant,[]);by.get(v.participant).push(v);}
 const asOf=[...by.values()].map(a=>a[a.length-1].date).sort()[0]; if(!asOf) return {...base,visible:false,reason:"평가 기록 없음"};
 const [subs,items,orders,exs,adj]=[
  await all(env.DB.prepare("SELECT id,participant,cash,basis,received_at FROM submissions WHERE round=? AND is_final=1").bind(rd.round)),
  await all(env.DB.prepare("SELECT i.submission_id AS id,i.ticker,u.name,i.weight,i.entry_type,i.exit_plan,i.weight_reason FROM submission_items i LEFT JOIN universe_tickers u ON u.ticker=i.ticker WHERE i.submission_id IN (SELECT id FROM submissions WHERE round=? AND is_final=1) ORDER BY i.rowid").bind(rd.round)),
  await all(env.DB.prepare("SELECT submission_id AS id,ticker,seq,kind,price,price_now,weight,status,note FROM submission_orders WHERE submission_id IN (SELECT id FROM submissions WHERE round=? AND is_final=1) ORDER BY ticker,seq").bind(rd.round)),
  await all(env.DB.prepare("SELECT e.id,e.round,e.participant,e.ticker,u.name,e.side,e.kind,e.price,e.quantity,e.amount,e.fee,e.executed_on FROM executions e LEFT JOIN universe_tickers u ON u.ticker=e.ticker WHERE e.executed_on<=? ORDER BY e.id").bind(asOf)),
  await all(env.DB.prepare("SELECT participant,ticker,date,qty_after FROM holding_adjustments WHERE date<=? ORDER BY date,id").bind(asOf))];
 /* 보유 다시 쌓기: 같은 날이면 분할 조정이 먼저, 그다음 체결 순서대로 */
 const hold=new Map(), names=new Map(), log=[...adj.map(a=>({...a,d:a.date,o:0})),...exs.map(e=>({...e,d:e.executed_on,o:1}))].sort((a,b)=>a.d<b.d?-1:a.d>b.d?1:a.o-b.o||(a.id||0)-(b.id||0));
 for(const x of log){
  if(!by.has(x.participant)) continue;
  if(!hold.has(x.participant)) hold.set(x.participant,new Map());
  const h=hold.get(x.participant), u=x.o?(h.get(x.ticker)||0)+(x.side==="buy"?1:-1)*units(x.quantity):units(x.qty_after); if(x.name) names.set(x.ticker,x.name);
  if(u>0) h.set(x.ticker,u); else h.delete(x.ticker);
 }
 const need=[...new Set([...hold.values()].flatMap(h=>[...h.keys()]))];
 const close=new Map((need.length?await all(env.DB.prepare("SELECT j.value AS ticker,(SELECT close FROM daily_candles_raw d WHERE d.ticker=j.value AND d.source=?2 AND d.date<=?3 ORDER BY d.date DESC LIMIT 1) AS close FROM json_each(?1) j").bind(JSON.stringify(need),KR_SOURCE,asOf)):[]).map(x=>[x.ticker,x.close]));
 const table=[...by].map(([p,a])=>{
  const v=a.filter(x=>x.date<=asOf), n=v[v.length-1], s=subs.find(x=>x.participant===p), at=v.find(x=>x.date===rd.day); if(!n) return null;
  const inv=x=>x?r4(1-x.cash/x.equity):null;
  return {participant:p,equity:n.equity,return:r4(n.equity/START_CASH-1),cash_weight:r4(n.cash/n.equity),invested:inv(n),invested_at_execution:inv(at),
   holdings:[...(hold.get(p)||[])].map(([t,u])=>({ticker:t,name:names.get(t)||null,quantity:qty(u),close:close.get(t),weight:r4(qty(u)*close.get(t)/n.equity)})).sort((x,y)=>y.weight-x.weight),
   submission:s?{cash:s.cash,basis:s.basis,received_at:s.received_at,items:items.filter(i=>i.id===s.id).map(({id,...i})=>({...i,orders:orders.filter(o=>o.id===id&&o.ticker===i.ticker).map(({id,ticker,...o})=>o)}))}:null,
   executions:exs.filter(e=>e.participant===p&&e.round===rd.round).map(({id,participant,round,...e})=>e),
   history:v.map(x=>[x.date,x.equity])};
 }).filter(Boolean).sort((a,b)=>b.equity-a.equity||(a.participant<b.participant?-1:1));
 table.forEach((x,i)=>{x.rank=i&&table[i-1].equity===x.equity?table[i-1].rank:i+1;});
 const out={...base,visible:true,round:rd.round,execution_date:rd.day,as_of:asOf,start_cash:START_CASH,standings:table};
 /* 전략 선언문은 시즌이 끝난 뒤에만 */
 if(kind==="real"&&await seasonEnded(env)) out.strategies=(await all(env.DB.prepare("SELECT participant,entry,exit,weight,cash FROM strategy_declarations"))).filter(x=>kindOf(x.participant)===kind);
 return out;
}
const asked=req=>{const q=new URL(req.url).searchParams.get("round");return q===null?null:/^\d{1,3}$/.test(q)?Number(q):-1};
/* 누구나. 진짜 회차 중 발표된 것만 */
export async function publicResults(req,env){
 return new Response(JSON.stringify(await results(env,"real",asked(req))),{headers:{"content-type":"application/json","cache-control":"public, max-age=60",...corsHeaders(env)}});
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
  out.push({...(subs.find(x=>x.participant===id)||{participant:id,received_at:null,cash:null,basis:null,tries:0,items:[]}),strategy:participant?s:null,account:await accountOf(env,id)});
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
