/* 기준선 더미 넷. 진짜 회차에만 들어가고, 키가 없어 사람이 제출할 수 없다. 마감 1시간 전부터 5분마다 보아 아직 안 냈으면 고정 비중으로 낸다.
   비중 검사(현금 상한, 최소 투자, 최소 변경)는 하지 않는다. 신규 편입이 막힌 종목은 참가자와 똑같이 빼고 그 몫을 현금으로 둔다.
   체결과 평가는 참가자와 같은 정산(settle.js)을 쓴다. 공식 순위에는 들어가지 않는다(public.js). */
import {audit} from "./db.js";
import {entryBlocks} from "./packet.js";
import {zoned} from "./rounds.js";
export const DUMMY_BASIS="고정 전략 더미 기준선", LEAD=3600e3, GRACE=10*60e3;
export const DUMMIES=[
 {id:"dummy-a",name:"민준",items:[["005930",30]]},
 {id:"dummy-b",name:"서연",items:[["005930",50],["000660",50]]},
 {id:"dummy-c",name:"지훈",items:[]},
 {id:"dummy-d",name:"하은",items:[["005930",50]]}];
export const dummyOf=id=>DUMMIES.find(d=>d.id===id)||null;
/* 응답에 붙이는 표시. 참가자는 dummy:false 만 */
export const dummyTag=id=>{const d=dummyOf(id);return d?{dummy:true,name:d.name}:{dummy:false}};
const all=async q=>(await q.all()).results||[];
/* 목표 가운데 이번 회차에 못 담는 것: 보유하지 않았고 신규 편입이 막힌 종목 */
async function plan(env,d,blocked){
 const held=new Set((await all(env.DB.prepare("SELECT ticker FROM holdings WHERE participant=? AND quantity>0").bind(d.id))).map(x=>x.ticker)), items=[], out=[];
 for(const [ticker,weight] of d.items) if(held.has(ticker)||!blocked.has(ticker)) items.push({ticker,weight}); else out.push({ticker,weight,reason:blocked.get(ticker)});
 return {items,blocked:out,cash:100-items.reduce((a,i)=>a+i.weight,0)};
}
/* at 은 예약된 때(ms). 접수 번호를 회차와 이름으로 정해 두어 두 번 겹쳐 돌아도 한 번만 들어간다. */
export async function submitDummies(env,at=Date.now()){
 const rd=(await all(env.DB.prepare("SELECT round,submit_deadline FROM rounds WHERE status='open' AND kind='real' ORDER BY round"))).find(r=>{const e=zoned(r.submit_deadline);return at>=e-LEAD&&at<e});
 if(!rd) return [];
 const have=new Set((await all(env.DB.prepare("SELECT participant FROM submissions WHERE round=?").bind(rd.round))).map(x=>x.participant)), todo=DUMMIES.filter(d=>!have.has(d.id)), out=[];
 if(!todo.length) return out;
 for(const d of todo) try{
  const p=await plan(env,d,await entryBlocks(env,rd.round)), id="dummy-"+rd.round+"-"+d.id;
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
 const subs=await all(env.DB.prepare("SELECT s.round,s.participant,s.received_at,s.cash,(SELECT json_group_array(ticker) FROM submission_items i WHERE i.submission_id=s.id) AS tickers FROM submissions s WHERE s.is_final=1 AND s.participant LIKE 'dummy-%'"));
 const fails=await all(env.DB.prepare("SELECT actor,detail FROM audit_logs WHERE action='dummy_failed' ORDER BY id")), out=new Map();
 for(const r of rounds) if(r.kind==="real"){
  const due=now>=zoned(r.submit_deadline)-LEAD+GRACE, list=[]; let blocks=null;
  for(const d of DUMMIES){
   const s=subs.find(x=>x.round===r.round&&x.participant===d.id);
   if(!s){
    const f=fails.filter(x=>x.actor===d.id&&JSON.parse(x.detail).round===r.round).pop();
    list.push({participant:d.id,name:d.name,state:due||r.status!=="open"?"failed":"waiting",...(f?{error:JSON.parse(f.detail).err}:{})}); continue;
   }
   const got=new Set(JSON.parse(s.tickers)), miss=d.items.filter(([t])=>!got.has(t));
   if(miss.length) blocks??=await entryBlocks(env,r.round);
   list.push({participant:d.id,name:d.name,state:"submitted",received_at:s.received_at,cash:s.cash,blocked:miss.map(([ticker,weight])=>({ticker,weight,reason:blocks.get(ticker)||null}))});
  }
  out.set(r.round,list);
 }
 return out;
}
