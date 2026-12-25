/* 하루치 정산: 분할 조정 → 조건 주문(또는 회차 체결) → 평가액. 참가자마다 거래일 순서대로 하루씩, 자료가 들어온 날까지만 간다.
   한 참가자의 하루는 D1 batch 하나로 쓴다. 평가액 줄(참가자·날짜)이 이미 있으면 전체가 취소되어 두 번 체결되지 않는다.
   기준가가 바뀌었는데 분할·병합으로 확인되지 않은 종목(review)이 걸리면 그 참가자는 그 날 앞에서 멈추고, 사람이 정하면 이어서 간다. */
import {audit} from "./db.js";
import {adjustDaily} from "./bars.js";
import {entryPosition,isHalted} from "./conditional.js";
import {START_CASH,executeRound,conditionalDay,applyRatio,cleanRatio,equity,units,qty,r4} from "./pipeline.js";
import {kindOf,zoned,kstDate,fridayOf} from "./rounds.js";
import {KR_SOURCE} from "./data/kr-public-api.js";
const ANCHOR="005930", all=async q=>(await q.all()).results||[];

/* 회차마다 실제 체결일(정한 날 또는 그 뒤 첫 거래일). 자료가 아직 없으면 null
   last: 시즌 마지막 평가일. 지금 있는 진짜 회차 중 마지막 회차가 체결되는 주의 금요일 */
export async function roundDays(env,newest){
 const rounds=await all(env.DB.prepare("SELECT round,submit_deadline,execution_date_kr,status,kind FROM rounds ORDER BY round"));
 const first=rounds.map(r=>r.execution_date_kr||"9999").sort()[0]||"9999";
 const days=(await all(env.DB.prepare("SELECT date FROM daily_candles_raw WHERE ticker=?1 AND source=?2 AND date>=?3 AND date<=?4 ORDER BY date").bind(ANCHOR,KR_SOURCE,first,newest))).map(x=>x.date);
 for(const r of rounds){r.end=zoned(r.submit_deadline);r.last=Number.isFinite(r.end)?kstDate(r.end):null;r.day=r.execution_date_kr&&r.last?days.find(d=>d>=r.execution_date_kr&&d>r.last)||null:null;}
 const last=rounds.filter(r=>r.kind==="real"&&r.execution_date_kr).map(r=>[r.day||"",fridayOf(r.execution_date_kr)].sort()[1]).sort().pop()||null;
 return {rounds,days,last};
}
/* limit: 한 번 예약에 처리할 참가자·날짜 수 */
export async function settle(env,limit=40){
 const newest=(await env.DB.prepare("SELECT newest FROM collect_jobs WHERE ticker='*daily'").first())?.newest; if(!newest) return [];
 const subs=await all(env.DB.prepare("SELECT id,round,participant,skip FROM submissions WHERE is_final=1 ORDER BY round")); 
 const {rounds,days,last}=await roundDays(env,newest), out=[];
 if(!rounds.some(r=>r.day)) return out;
 if((await env.DB.prepare("SELECT COUNT(*) AS n FROM collect_jobs WHERE ticker<>'*daily' AND status IN ('pending','running')").first()).n) return out;
 const done=new Map((await all(env.DB.prepare("SELECT participant,MAX(date) AS d FROM daily_valuations GROUP BY participant"))).map(x=>[x.participant,x.d]));
 for(const p of [...new Set(subs.map(s=>s.participant))]){
  const mine=subs.filter(s=>s.participant===p), rs=rounds.filter(r=>r.kind===kindOf(p)), start=rs.filter(r=>r.day&&mine.some(s=>s.round===r.round)).map(r=>r.day).sort()[0];
  if(!start) continue;
  /* 휴회는 안 낸 것과 똑같이 셈한다: 보유는 그대로, 조건 주문은 그 회차 마감에서 끝. 첫 회차부터 휴회면 현금만 든 채로 평가한다. */
  const traded=mine.filter(s=>!s.skip);
  /* 진짜 참가자는 시즌 마지막 평가일까지만 셈한다. 다음 회차를 만들면 멈춘 날 다음부터 이어서 간다. 연습 참가자는 계속 간다. */
  for(const d of days.filter(d=>kindOf(p)!=="real"||d<=last).filter(d=>done.has(p)?d>done.get(p):d>=start)){
   if(limit--<=0) return out;
   const r=await oneDay(env,p,d,traded,rs);
   if(r.wait){out.push(p+" "+d+" 확인 필요 "+r.wait.join(" "));break;}
   done.set(p,d); if(r.fills) out.push(p+" "+d+" 체결 "+r.fills);
  }
 }
 /* 그 회차에 제출한 참가자가 모두 체결일을 지나면 체결 완료 */
 for(const r of rounds.filter(r=>r.status==="open"&&r.day)){
  if(subs.some(s=>s.round===r.round&&!((done.get(s.participant)||"")>=r.day))) continue;
  await env.DB.prepare("UPDATE rounds SET status='executed' WHERE round=? AND status='open'").bind(r.round).run();
  await audit(env,"system","round_executed",{round:r.round,date:r.day}); out.push(r.round+"회차 체결 완료 "+r.day);
 }
 return out;
}
async function oneDay(env,p,d,mine,rs){
 const DB=env.DB, enter=rs.find(r=>r.day===d&&mine.some(s=>s.round===r.round)), cur=[...rs].reverse().find(r=>r.day&&r.day<d&&mine.some(s=>s.round===r.round));
 const next=cur&&rs.find(r=>r.round>cur.round&&r.last), over=!!cur&&!!(enter||next&&d>next.last);
 const subOf=r=>r&&mine.find(s=>s.round===r.round).id, load=async id=>!id?[]:all(DB.prepare("SELECT submission_id,ticker,seq,kind,weight,price_now AS price,budget,status,note FROM submission_orders WHERE submission_id=? ORDER BY ticker,seq").bind(id));
 const [hold,cash,items,oldOrders,newOrders]=[
  await all(DB.prepare("SELECT ticker,quantity,avg_price FROM holdings WHERE participant=? AND quantity>0").bind(p)),
  await DB.prepare("SELECT cash FROM cash_balances WHERE participant=?").bind(p).first(),
  await all(DB.prepare("SELECT ticker,weight FROM submission_items WHERE submission_id=? ORDER BY rowid").bind(subOf(enter||cur)||"")),
  await load(subOf(cur)), await load(subOf(enter))];
 const state={cash:cash?cash.cash:START_CASH,hold:new Map(hold.map(h=>[h.ticker,{u:units(h.quantity),avg:h.avg_price}]))};
 const orders=[...oldOrders,...newOrders], was=orders.map(o=>JSON.stringify(o)), live=o=>o.status==="active"||o.status==="waiting";
 if(over) for(const o of oldOrders) if(o.status==="active") Object.assign(o,{status:"expired",note:"다음 제출 마감까지 체결 안 됨"});
 const need=[...new Set([...state.hold.keys(),...orders.filter(live).map(o=>o.ticker),...(enter?items.map(i=>i.ticker):[])])], js=JSON.stringify(need);

 /* 분할·병합. 보유 수량은 그날 것만, 새 제출의 주문 가격은 참가 자료 기준 날짜 뒤의 것부터 맞춘다. */
 const asOf=enter?(await DB.prepare("SELECT as_of FROM round_snapshots WHERE round=? AND market='KR'").bind(enter.round).first())?.as_of||enter.last:d;
 const events=need.length?await all(DB.prepare("SELECT ticker,date,ratio,status,note FROM price_events WHERE source=?1 AND date>?2 AND date<=?3 AND status<>'ignored' AND ticker IN (SELECT value FROM json_each(?4)) ORDER BY date,ticker").bind(KR_SOURCE,asOf<d?asOf:new Date(Date.parse(d+"T00:00:00Z")-864e5).toISOString().slice(0,10),d,js)):[];
 const wait=events.filter(e=>e.status==="review").map(e=>e.ticker+"("+e.date+")"); if(wait.length) return {wait:[...new Set(wait)]};
 const sql=[], add=(q,...b)=>sql.push(DB.prepare(q).bind(...b));
 for(const e of events){
  if(!(e.ratio>0)||e.ratio===1) continue;
  e.ratio=cleanRatio(e.ratio);
  if(e.date<d){applyRatio({hold:new Map()},newOrders,e.ticker,e.ratio);continue;}
  const a=applyRatio(state,orders,e.ticker,e.ratio);
  if(a) add("INSERT INTO holding_adjustments (participant,ticker,date,kind,ratio,qty_before,qty_after,price_before,price_after,reason) VALUES (?,?,?,?,?,?,?,?,?,?)",p,e.ticker,d,e.ratio>1?"split":"merge",e.ratio,a.qty_before,a.qty_after,a.price_before,a.price_after,e.note||"상장주식수와 기준가 비율이 맞음");
 }
 /* 그날 봉. 없으면 마지막 종가로 평가만 한다. */
 const bars=new Map((need.length?await all(DB.prepare("SELECT ticker,open,high,low,close,volume FROM daily_candles_raw WHERE source=?1 AND date=?2 AND ticker IN (SELECT value FROM json_each(?3))").bind(KR_SOURCE,d,js)):[]).map(b=>[b.ticker,b]));
 for(const t of need) if(!bars.has(t)){
  const b=await DB.prepare("SELECT close FROM daily_candles_raw WHERE ticker=?1 AND source=?2 AND date<?3 ORDER BY date DESC LIMIT 1").bind(t,KR_SOURCE,d).first();
  bars.set(t,{ticker:t,close:b?b.close:0,open:0,high:0,low:0,volume:0,missing:true});
 }
 const fills=enter?executeRound(state,items,newOrders,bars).fills:over||!cur?[]:conditionalDay(state,oldOrders,new Map(items.map(i=>[i.ticker,i.weight])),bars);
 const round=(enter||cur)?.round;

 const head=DB.prepare("INSERT INTO daily_valuations (participant,date,equity,cash) VALUES (?,?,?,?)").bind(p,d,equity(state,bars),state.cash);
 for(const f of fills){
  add("INSERT INTO executions (round,participant,ticker,side,kind,price,quantity,amount,fee,executed_on) VALUES (?,?,?,?,?,?,?,?,?,?)",round,p,f.ticker,f.side,f.kind,f.price,f.quantity,f.amount,f.fee,d);
  if(f.side!=="buy") continue;
  const e=entryPosition(await before(env,f.ticker,d),f.price);
  if(e) add("INSERT INTO entry_positions (execution_id,ma20_dist,ma60_dist,ma200_dist,from_52w_high,rise_20d,volume_multiple) SELECT MAX(id),?4,?5,?6,?7,?8,?9 FROM executions WHERE participant=?1 AND ticker=?2 AND executed_on=?3",p,f.ticker,d,e.ma20_dist,e.ma60_dist,e.ma200_dist,e.from_52w_high,e.rise_20d,e.volume_multiple);
 }
 orders.forEach((o,i)=>{if(JSON.stringify(o)!==was[i]) add("UPDATE submission_orders SET price_now=?4,budget=?5,status=?6,note=?7,updated_at=datetime('now') WHERE submission_id=?1 AND ticker=?2 AND seq=?3",o.submission_id,o.ticker,o.seq,o.price,o.budget??null,o.status,o.note??null)});
 add("DELETE FROM holdings WHERE participant=?",p);
 for(const [t,h] of state.hold) add("INSERT INTO holdings (participant,ticker,quantity,avg_price,updated_round) VALUES (?,?,?,?,?)",p,t,qty(h.u),r4(h.avg),round);
 add("INSERT INTO cash_balances (participant,cash) VALUES (?1,?2) ON CONFLICT(participant) DO UPDATE SET cash=excluded.cash,updated_at=datetime('now')",p,state.cash);
 await DB.batch([head,...sql]);
 return {fills:fills.length};
}
/* 체결 전날까지의 조정 봉(52주 고점용 260개). 그날 분할이면 그날 가격 기준으로 맞춘다. */
async function before(env,t,d){
 const rows=await all(env.DB.prepare("SELECT date,open,high,low,close,volume FROM daily_candles_raw WHERE ticker=?1 AND source=?2 AND date<?3 ORDER BY date DESC LIMIT 260").bind(t,KR_SOURCE,d));
 const ev=await all(env.DB.prepare("SELECT date,prev_close,base_price FROM price_events WHERE ticker=?1 AND source=?2 AND date<=?3 AND status<>'ignored' ORDER BY date").bind(t,KR_SOURCE,d));
 return adjustDaily(rows.reverse(),ev);
}
