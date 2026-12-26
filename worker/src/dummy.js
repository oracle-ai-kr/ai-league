/* 기준선 더미 넷. 진짜 회차에만 들어가고, 키가 없어 사람이 제출할 수 없다. 마감 1시간 전부터 5분마다 보아 아직 안 냈으면 고정 비중으로 낸다.
   참가자와 같은 검사(rules.js)를 거친다. 다만 고정 비중을 그대로 내야 하므로, 가진 종목이 거래정지일 때 비중을 늘리지 못하게 하는 검사는 보지 않는다(체결일에도 정지면 어차피 사고팔지 않는다). 신규 편입이 막힌 종목은 빼고 그 몫을 현금으로 둔다. 그 때문에 현금이 70%를 넘거나 종목이 없어질 때만 현금 상한을 보지 않는다.
   체결과 평가는 참가자와 같은 정산(settle.js)을 쓴다. 공식 순위에는 들어가지 않는다(public.js). */
import {audit} from "./db.js";
import {contextFor} from "./submit.js";
import {validateSubmission} from "./rules.js";
import {zoned} from "./rounds.js";
export const DUMMY_BASIS="고정 전략 더미 기준선", LEAD=3600e3, GRACE=10*60e3;
export const DUMMIES=[
 {id:"dummy-a",name:"민준",items:[["000660",30]]},
 {id:"dummy-b",name:"서연",items:[["000660",50],["034020",50]]},
 {id:"dummy-c",name:"지훈",items:[["005930",15],["005380",15]]},
 {id:"dummy-d",name:"하은",items:[["005930",50]]}];
export const dummyOf=id=>DUMMIES.find(d=>d.id===id)||null;
/* 응답에 붙이는 표시. 참가자는 dummy:false 만 */
export const dummyTag=id=>{const d=dummyOf(id);return d?{dummy:true,name:d.name}:{dummy:false}};
const all=async q=>(await q.all()).results||[];
/* 목표 가운데 이번 회차에 못 담는 것: 보유하지 않았고 신규 편입이 막힌 종목 */
async function plan(env,d,round){
 const ctx={...await contextFor(env,d.id,round),halted:new Set()}, held=ctx.prevHoldings, blocked=ctx.blocked, items=[], out=[];
 for(const [ticker,weight] of d.items) if(held.has(ticker)||!blocked.has(ticker)) items.push({ticker,weight}); else out.push({ticker,weight,reason:blocked.get(ticker)});
 const cash=100-items.reduce((a,i)=>a+i.weight,0), errs=validateSubmission({cash,items,basis:DUMMY_BASIS},out.length?{...ctx,round:1}:ctx);
 if(errs.length) throw Error("규칙에 걸림: "+errs.join(" / "));
 return {items,blocked:out,cash};
}
/* at 은 예약된 때(ms). 접수 번호를 회차와 이름으로 정해 두어 두 번 겹쳐 돌아도 한 번만 들어간다. */
export async function submitDummies(env,at=Date.now()){
 const rd=(await all(env.DB.prepare("SELECT round,submit_deadline FROM rounds WHERE status='open' AND kind='real' ORDER BY round"))).find(r=>{const e=zoned(r.submit_deadline);return at>=e-LEAD&&at<e});
 if(!rd) return [];
 const have=new Set((await all(env.DB.prepare("SELECT participant FROM submissions WHERE round=?").bind(rd.round))).map(x=>x.participant)), todo=DUMMIES.filter(d=>!have.has(d.id)), out=[];
 if(!todo.length) return out;
 for(const d of todo) try{
  const p=await plan(env,d,rd.round), id="dummy-"+rd.round+"-"+d.id;
  await env.DB.batch([
   env.DB.prepare("INSERT INTO submissions (id,round,participant,cash,content_hash,basis,skip) VALUES (?,?,?,?,?,?,0)").bind(id,rd.round,d.id,p.cash,"dummy",DUMMY_BASIS),
   ...p.items.map(i=>env.DB.prepare("INSERT INTO submission_items (submission_id,ticker,weight) VALUES (?,?,?)").bind(id,i.ticker,i.weight)),
   env.DB.prepare("INSERT INTO audit_logs (actor,action,detail) VALUES (?,?,?)").bind(d.id,"dummy_submitted",JSON.stringify({round:rd.round,receipt:id,cash:p.cash,blocked:p.blocked}))]);
  out.push(d.id+" 제출"+(p.blocked.length?" · 막힘 "+p.blocked.map(b=>b.ticker).join(" "):""));
 }catch(e){
  const err=String(e?.message||e).slice(0,200); out.push(d.id+" 실패 "+err);
  await audit(env,d.id,"dummy_failed",{round:rd.round,err}).catch(()=>{});
 }
 return out;
}
/* 진행 상황용. 회차마다 넷의 상태: waiting(아직 때가 아님) · submitted · failed(낼 때가 10분 넘게 지났는데 없음) */
export async function dummyStatus(env,rounds,now=Date.now()){
 const subs=await all(env.DB.prepare("SELECT round,participant,received_at,cash FROM submissions WHERE is_final=1 AND participant LIKE 'dummy-%'"));
 const logs=(await all(env.DB.prepare("SELECT actor,action,detail FROM audit_logs WHERE action IN ('dummy_failed','dummy_submitted') ORDER BY id"))).map(x=>({...x,...JSON.parse(x.detail)})), out=new Map();
 for(const r of rounds) if(r.kind==="real"){
  const due=now>=zoned(r.submit_deadline)-LEAD+GRACE, list=[];
  for(const d of DUMMIES){
   const s=subs.find(x=>x.round===r.round&&x.participant===d.id), log=a=>logs.filter(x=>x.actor===d.id&&x.action===a&&x.round===r.round).pop();
   if(!s){
    const f=log("dummy_failed");
    list.push({participant:d.id,name:d.name,state:due||r.status!=="open"?"failed":"waiting",...(f?{error:f.err}:{})}); continue;
   }
   list.push({participant:d.id,name:d.name,state:"submitted",received_at:s.received_at,cash:s.cash,blocked:log("dummy_submitted")?.blocked||[]});
  }
  out.set(r.round,list);
 }
 return out;
}
