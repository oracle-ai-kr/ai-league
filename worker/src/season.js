/* 주최자 대시보드의 탭들이 쓰는 한 번에 보기. 주최자 키로만. 발표 전 회차도 보인다.
   모든 값은 as_of(참가자 모두의 셈이 끝난 마지막 날)까지다. 아직 체결된 회차가 없으면 as_of 는 null, standings 는 빈 목록이고 제출 내용만 나온다.
   standings 는 공개 주소의 순위표와 같은 모양(비중은 소수). participants 안의 cash 와 weight 는 제출할 때와 같은 %(30 = 30%). */
import {json} from "./http.js";
import {kindOf} from "./rounds.js";
import {roundDays} from "./settle.js";
import {results} from "./public.js";
import {finalSubs} from "./organizer.js";
import {DUMMIES,dummyOf,dummyTag} from "./dummy.js";
import {START_CASH,units,qty} from "./pipeline.js";
import {KR_SOURCE} from "./data/kr-public-api.js";
const all=async q=>(await q.all()).results||[], pct=x=>Math.round(x*1e4)/100;
export const registered=env=>{try{return Object.values(JSON.parse(env.KEY_HASHES||"{}")).filter(x=>x.role==="participant").map(x=>x.id)}catch{return []}};
export async function seasonView(req,env){
 const kind=new URL(req.url).searchParams.get("kind")??"real"; if(kind!=="real"&&kind!=="test") return json({ok:false,errs:["kind 는 real 또는 test"]},400,env);
 const rounds=(await roundDays(env,"9999-12-31")).rounds.filter(r=>r.kind===kind), table=await results(env,kind,null,true), asOf=table.as_of||null, real=x=>kindOf(x)===kind;
 const subs=new Map(await Promise.all(rounds.map(async r=>[r.round,await finalSubs(env,r.round)])));
 const strat=await all(env.DB.prepare("SELECT participant,entry,exit,weight,cash FROM strategy_declarations"));
 const [vals,exs,adj]=asOf?[
  await all(env.DB.prepare("SELECT participant,date,equity,cash FROM daily_valuations WHERE date<=? ORDER BY date").bind(asOf)),
  await all(env.DB.prepare("SELECT e.id,e.round,e.participant,e.ticker,u.name,e.side,e.kind,e.price,e.quantity,e.amount,e.fee,e.executed_on AS date,p.execution_id AS pos,p.ma20_dist,p.ma60_dist,p.ma200_dist,p.from_52w_high,p.rise_20d,p.volume_multiple FROM executions e LEFT JOIN universe_tickers u ON u.ticker=e.ticker LEFT JOIN entry_positions p ON p.execution_id=e.id WHERE e.executed_on<=? ORDER BY e.id").bind(asOf)),
  await all(env.DB.prepare("SELECT id,participant,ticker,date,qty_after FROM holding_adjustments WHERE date<=? ORDER BY date,id").bind(asOf))]:[[],[],[]];
 const ids=[...new Set([...registered(env),...[...subs.values()].flat().map(s=>s.participant),...strat.map(s=>s.participant),...vals.map(v=>v.participant)])].filter(p=>real(p)&&!dummyOf(p)).sort();
 if(kind==="real") ids.push(...DUMMIES.map(d=>d.id));
 /* 회차마다 두 때의 보유: 체결일 종가 뒤, 그리고 다음 회차 체결 전 마지막 날(마지막 회차면 as_of) */
 const names=new Map(exs.map(e=>[e.ticker,e.name])), done=rounds.filter(r=>r.day&&asOf&&r.day<=asOf), snaps=new Map(), pairs=new Set();
 for(const p of ids){
  const v=vals.filter(x=>x.participant===p), log=[...adj.filter(a=>a.participant===p).map(a=>({...a,o:0})),...exs.filter(e=>e.participant===p).map(e=>({...e,o:1}))].sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:a.o-b.o||a.id-b.id);
  const hold=new Map(); let i=0;
  const at=x=>{ /* 날짜 순서대로만 부른다. 같은 날이면 분할 조정이 먼저 */
   for(;i<log.length&&log[i].date<=x.date;i++){const e=log[i], u=e.o?(hold.get(e.ticker)||0)+(e.side==="buy"?1:-1)*units(e.quantity):units(e.qty_after); if(u>0) hold.set(e.ticker,u); else hold.delete(e.ticker);}
   for(const t of hold.keys()) pairs.add(t+" "+x.date);
   return {date:x.date,equity:x.equity,cash:pct(x.cash/x.equity),hold:[...hold]};
  };
  done.forEach((r,n)=>{const first=v.find(x=>x.date===r.day); if(!first) return; const next=done[n+1]?.day||"9999", last=v.filter(x=>x.date<next).pop(); snaps.set(p+" "+r.round,[at(first),at(last)]);});
 }
 const close=new Map((pairs.size?await all(env.DB.prepare("SELECT j.value AS k,(SELECT close FROM daily_candles_raw d WHERE d.ticker=substr(j.value,1,instr(j.value,' ')-1) AND d.source=?2 AND d.date<=substr(j.value,instr(j.value,' ')+1) ORDER BY d.date DESC LIMIT 1) AS close FROM json_each(?1) j").bind(JSON.stringify([...pairs]),KR_SOURCE)):[]).map(x=>[x.k,x.close]));
 const show=s=>s?{date:s.date,equity:s.equity,cash:s.cash,holdings:s.hold.map(([t,u])=>{const c=close.get(t+" "+s.date);return {ticker:t,name:names.get(t)||null,quantity:qty(u),close:c,weight:pct(qty(u)*c/s.equity)}}).sort((a,b)=>b.weight-a.weight)}:null;
 const participants=ids.map(p=>{
  const {participant,...s}=strat.find(x=>x.participant===p)||{}, eq=new Map(vals.filter(x=>x.participant===p).map(x=>[x.date,x.equity]));
  return {participant:p,...dummyTag(p),strategy:participant?s:null,rounds:rounds.map(r=>{
   const {participant:_,...sub}=subs.get(r.round).find(x=>x.participant===p)||{}, [a,b]=snaps.get(p+" "+r.round)||[];
   return {round:r.round,submission:_?sub:null,at_execution:show(a),at_end:show(b),
    executions:exs.filter(e=>e.participant===p&&e.round===r.round).map(({id,round,participant,pos,ma20_dist,ma60_dist,ma200_dist,from_52w_high,rise_20d,volume_multiple,...e})=>({...e,weight:pct(e.amount/eq.get(e.date)),position:pos==null?null:{ma20_dist,ma60_dist,ma200_dist,from_52w_high,rise_20d,volume_multiple}}))};
  })};
 });
 return json({ok:true,kind,round:table.round??null,as_of:asOf,start_cash:START_CASH,
  rounds:rounds.map(r=>({round:r.round,status:r.status,submit_deadline:r.submit_deadline,execution_date:r.day&&asOf&&r.day<=asOf?r.day:r.execution_date_kr,executed:!!(r.day&&asOf&&r.day<=asOf)})),
  standings:table.standings||[],participants},200,env);
}
