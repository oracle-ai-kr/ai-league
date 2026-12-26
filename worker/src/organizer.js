/* 주최자 화면용 주소. 발표(revealed) 전 제출 내용은 /api/organizer/results(public.js 의 previewResults)에서 주최자 키로만 보인다. */
import {json} from "./http.js";
import {audit} from "./db.js";
import {kindOf,kindOfRound,zoned,kstDate} from "./rounds.js";
import {KR_SOURCE} from "./data/kr-public-api.js";
import {dummyTag,dummyOf,dummyStatus} from "./dummy.js";
import {results} from "./public.js";
export const VERSION="8판";
const all=async q=>(await q.all()).results||[], bad=(s,e,env)=>json({ok:false,errs:[e]},s,env), r4=x=>Math.round(x*1e4)/1e4;
const isDate=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"));
const group=(rows,k)=>{const m=new Map();for(const x of rows){const {[k]:id,...y}=x;if(!m.has(id)) m.set(id,[]);m.get(id).push(y);}return m};

/* 발표된 회차 내용. round 를 안 적으면 발표된 진짜 회차 중 가장 최근 */
export async function organizerView(req,env){
 const q=new URL(req.url).searchParams.get("round"), n=Number(q);
 const rd=q===null?await env.DB.prepare("SELECT round,status,kind FROM rounds WHERE status='revealed' AND kind='real' ORDER BY round DESC LIMIT 1").first()
  :await env.DB.prepare("SELECT round,status,kind FROM rounds WHERE round=?").bind(Number.isInteger(n)?n:-1).first();
 if(!rd||rd.status!=="revealed") return json({visible:false,reason:q!==null&&!rd?"없는 회차":"발표 전"},200,env);
 const subs=await all(env.DB.prepare("SELECT id,participant,cash,basis,skip,received_at FROM submissions WHERE round=? AND is_final=1 ORDER BY participant").bind(rd.round));
 const inRound="submission_id IN (SELECT id FROM submissions WHERE round=?1 AND is_final=1)";
 const items=group(await all(env.DB.prepare("SELECT submission_id,ticker,weight,entry_type,exit_plan,weight_reason FROM submission_items WHERE "+inRound).bind(rd.round)),"submission_id");
 const orders=group(await all(env.DB.prepare("SELECT submission_id,ticker,seq,kind,price,weight,price_now,status,note FROM submission_orders WHERE "+inRound+" ORDER BY ticker,seq").bind(rd.round)),"submission_id");
 const ex=group(await all(env.DB.prepare("SELECT e.participant,e.ticker,e.side,e.kind,e.price,e.quantity,e.amount,e.fee,e.executed_on,p.ma20_dist,p.ma60_dist,p.ma200_dist,p.from_52w_high,p.rise_20d,p.volume_multiple FROM executions e LEFT JOIN entry_positions p ON p.execution_id=e.id WHERE e.round=? ORDER BY e.id").bind(rd.round)),"participant");
 const out=[];
 for(const s of subs){
  const mine=ex.get(s.participant)||[], day=mine.filter(x=>x.kind==="close")[0]?.executed_on;
  /* 실제 투자 비중: 체결일 종가 뒤와 가장 최근 */
  const v=await all(env.DB.prepare("SELECT date,equity,cash FROM daily_valuations WHERE participant=? ORDER BY date").bind(s.participant));
  const inv=x=>x&&{date:x.date,equity:x.equity,cash:x.cash,invested:x.equity>0?r4(1-x.cash/x.equity):null};
  out.push({participant:s.participant,...dummyTag(s.participant),skip:!!s.skip,cash:s.skip?null:s.cash,basis:s.basis,received_at:s.received_at,items:(items.get(s.id)||[]).map(i=>({...i,orders:(orders.get(s.id)||[]).filter(o=>o.ticker===i.ticker).map(({ticker,...o})=>o)})),
   executions:mine,at_execution:inv(v.find(x=>x.date===day))||null,latest:inv(v[v.length-1])||null});
 }
 const strat=(await all(env.DB.prepare("SELECT participant,entry,exit,weight,cash FROM strategy_declarations"))).filter(x=>kindOf(x.participant)===rd.kind);
 return json({visible:true,round:rd.round,kind:rd.kind,submissions:out,strategies:strat},200,env);
}

/* 진행 상황. 더미는 submitted 가 아니라 dummies 에 따로 나온다. 누가 냈는지, 셈이 어디까지 갔는지, 사람이 정해야 할 기준가 변경이 있는지 */
export async function statusView(req,env){
 const rounds=await all(env.DB.prepare("SELECT r.round,r.kind,r.status,r.submit_deadline,r.execution_date_kr,s.as_of,s.sha256 FROM rounds r LEFT JOIN round_snapshots s ON s.round=r.round AND s.market='KR' ORDER BY r.round"));
 const subs=group(await all(env.DB.prepare("SELECT round,participant,MAX(received_at) AS received_at,COUNT(*) AS tries,MAX(is_final*skip) AS skip FROM submissions GROUP BY round,participant ORDER BY participant")),"round");
 const settled=await all(env.DB.prepare("SELECT participant,MAX(date) AS date FROM daily_valuations GROUP BY participant"));
 const daily=await env.DB.prepare("SELECT newest,msg,updated_at FROM collect_jobs WHERE ticker='*daily'").first();
 const review=await all(env.DB.prepare(`SELECT e.ticker,u.name,e.date,e.prev_close,e.base_price,e.prev_shares,e.shares,e.note FROM price_events e LEFT JOIN universe_tickers u ON u.ticker=e.ticker
  WHERE e.status='review' AND e.source=?1 AND e.date>=(SELECT MIN(execution_date_kr) FROM rounds) AND (e.ticker IN (SELECT ticker FROM holdings) OR e.ticker IN (SELECT ticker FROM submission_items i JOIN submissions s ON s.id=i.submission_id WHERE s.is_final=1)) ORDER BY e.date`).bind(KR_SOURCE));
 const index=await env.DB.prepare("SELECT newest,msg FROM collect_jobs WHERE ticker='*index'").first();
 const dummies=await dummyStatus(env,rounds);
 return json({ok:true,worker_version:VERSION,data_until:daily?.newest||null,data_msg:daily?.msg||null,index_until:index?.newest||null,index_msg:index?.msg||null,rounds:rounds.map(r=>({...r,submitted:(subs.get(r.round)||[]).filter(x=>!dummyOf(x.participant)).map(x=>({...x,skip:!!x.skip})),dummies:dummies.get(r.round)||[]})),settled,review},200,env);
}
/* 상세 봉을 누가 무엇을 봤는지. 주최자만 */
export async function viewsView(req,env){
 const n=Number(new URL(req.url).searchParams.get("round")); if(!Number.isInteger(n)||n<1) return bad(400,"round 는 숫자",env);
 const g=group(await all(env.DB.prepare("SELECT v.participant,v.ticker,u.name,v.first_at FROM bar_views v LEFT JOIN universe_tickers u ON u.ticker=v.ticker WHERE v.round=? ORDER BY v.participant,v.first_at,v.ticker").bind(n)),"participant");
 return json({ok:true,round:n,participants:[...g].map(([participant,views])=>({participant,count:views.length,views}))},200,env);
}
const body=async req=>{try{const b=await req.json();return b&&typeof b==="object"?b:null}catch{return null}};
/* 발표. 체결 완료된 회차만. 이때 보이던 마지막 날(as_of)을 함께 적어 두고, 공개 수치는 거기서 멈춘다(public.js) */
export async function reveal(req,env,who){
 const n=Number(new URL(req.url).searchParams.get("round")), rd=await env.DB.prepare("SELECT status FROM rounds WHERE round=?").bind(Number.isInteger(n)?n:-1).first();
 if(!rd) return bad(404,"없는 회차",env);
 if(rd.status==="revealed") return json({ok:true,already:true,round:n},200,env);
 if(rd.status!=="executed") return bad(409,"아직 체결 전. 체결일 종가가 들어온 뒤에 발표할 수 있음",env);
 const as_of=(await results(env,kindOfRound(n),n,true)).as_of||null;
 await env.DB.batch([env.DB.prepare("UPDATE rounds SET status='revealed' WHERE round=? AND status='executed'").bind(n),env.DB.prepare("INSERT INTO audit_logs (actor,action,detail) VALUES (?,?,?)").bind(who.id,"round_revealed",JSON.stringify({round:n,as_of}))]);
 return json({ok:true,round:n,as_of},200,env);
}
/* 회차 만들기와 날짜 고치기. 제출이 하나라도 있거나 자료가 고정된 회차는 고칠 수 없다. 901번부터는 연습 회차. */
export async function putRound(req,env,who){
 const b=await body(req), n=b?.round, end=zoned(b?.submit_deadline);
 if(!Number.isInteger(n)||n<1||n>999) return bad(400,"round 는 1~999",env);
 if(!Number.isFinite(end)||end<=Date.now()) return bad(400,"submit_deadline 은 시간대가 붙은 앞으로의 시각 (예: 2027-01-24T18:00:00+09:00)",env);
 if(!isDate(b.execution_date)||b.execution_date<=kstDate(end)) return bad(400,"execution_date 는 마감 다음 날부터 (예: 2027-01-25)",env);
 const kind=kindOfRound(n), have=await env.DB.prepare("SELECT status FROM rounds WHERE round=?").bind(n).first();
 if(have&&(have.status!=="open"||await env.DB.prepare("SELECT 1 AS x FROM submissions WHERE round=?").bind(n).first()||await env.DB.prepare("SELECT 1 AS x FROM round_snapshots WHERE round=?").bind(n).first())) return bad(409,"제출이 있거나 자료가 고정된 회차는 고칠 수 없음",env);
 const near=await all(env.DB.prepare("SELECT round,submit_deadline FROM rounds WHERE kind=? AND round<>?").bind(kind,n));
 if(near.some(r=>r.round<n?zoned(r.submit_deadline)>=end:zoned(r.submit_deadline)<=end)) return bad(409,"마감 순서가 다른 회차와 어긋남",env);
 await env.DB.prepare("INSERT INTO rounds (round,submit_deadline,execution_date,execution_date_kr,status,kind) VALUES (?1,?2,?3,?3,'open',?4) ON CONFLICT(round) DO UPDATE SET submit_deadline=excluded.submit_deadline,execution_date=excluded.execution_date,execution_date_kr=excluded.execution_date_kr").bind(n,b.submit_deadline.trim(),b.execution_date,kind).run();
 await audit(env,who.id,have?"round_changed":"round_created",{round:n,submit_deadline:b.submit_deadline,execution_date:b.execution_date}); return json({ok:true,round:n,kind},200,env);
}
/* 기준가 변경을 사람이 정하기. split: 주식 수가 ratio 배(무상증자 100% 면 2, 10대1 병합이면 0.1), keep: 수량 그대로(유상증자 등) */
export async function decideEvent(req,env,who){
 const b=await body(req); if(!b||typeof b.ticker!=="string"||!isDate(b.date)) return bad(400,"ticker 와 date 필요",env);
 if(!["split","keep"].includes(b.decision)) return bad(400,"decision 은 split 또는 keep",env);
 if(b.decision==="split"&&!(typeof b.ratio==="number"&&b.ratio>0&&b.ratio!==1&&Number.isFinite(b.ratio))) return bad(400,"split 이면 ratio 필요 (주식 수가 몇 배가 됐는지)",env);
 if(typeof b.reason!=="string"||!b.reason.trim()||b.reason.length>200) return bad(400,"reason 한 줄 필요 (공시 이름 등)",env);
 const r=await env.DB.prepare("UPDATE price_events SET status='confirmed',ratio=?3,note=?4 WHERE ticker=?1 AND date=?2 AND source=?5 AND status='review'").bind(b.ticker,b.date,b.decision==="split"?b.ratio:null,b.reason.trim(),KR_SOURCE).run();
 if(!r.meta.changes) return bad(404,"확인을 기다리는 줄이 없음",env);
 await audit(env,who.id,"event_decided",{ticker:b.ticker,date:b.date,decision:b.decision,ratio:b.decision==="split"?b.ratio:null,reason:b.reason.trim()}); return json({ok:true},200,env);
}

/* 그 회차의 최종 제출 내용. who 를 주면 그 사람 것만. cash 와 weight 는 %, 주문은 종목 안에 넣는다. */
export async function finalSubs(env,round,who=null){
 const q=(cols,from,order)=>all(env.DB.prepare("SELECT "+cols+" FROM submissions s "+from+" WHERE s.round=?1 AND s.is_final=1 AND (?2 IS NULL OR s.participant=?2) ORDER BY "+order).bind(round,who));
 const subs=await q("s.id,s.participant,s.received_at,s.cash,s.basis,s.skip,(SELECT COUNT(*) FROM submissions t WHERE t.round=s.round AND t.participant=s.participant) AS tries","","s.participant");
 const items=group(await q("i.submission_id,i.ticker,u.name,i.weight,i.entry_type,i.exit_plan,i.weight_reason","JOIN submission_items i ON i.submission_id=s.id LEFT JOIN universe_tickers u ON u.ticker=i.ticker","i.rowid"),"submission_id");
 const orders=group(await q("o.submission_id,o.ticker,o.seq,o.kind,o.price,o.price_now,o.weight,o.status,o.note","JOIN submission_orders o ON o.submission_id=s.id","o.ticker,o.seq"),"submission_id");
 return subs.map(({id,...s})=>({...s,skip:!!s.skip,cash:s.skip?null:s.cash,items:(items.get(id)||[]).map(i=>({...i,orders:(orders.get(id)||[]).filter(o=>o.ticker===i.ticker).map(({ticker,...o})=>o)}))}));
}
/* 지금 계좌: 마지막 평가일의 평가액과 현금(원), 실제 보유. weight 는 % */
export async function accountOf(env,id){
 const v=await env.DB.prepare("SELECT date,equity,cash FROM daily_valuations WHERE participant=? ORDER BY date DESC LIMIT 1").bind(id).first();
 const hold=await all(env.DB.prepare("SELECT h.ticker,u.name,h.quantity,h.avg_price,(SELECT close FROM daily_candles_raw d WHERE d.ticker=h.ticker AND d.source=?2 AND d.date<=?3 ORDER BY d.date DESC LIMIT 1) AS close FROM holdings h LEFT JOIN universe_tickers u ON u.ticker=h.ticker WHERE h.participant=?1 AND h.quantity>0 ORDER BY h.ticker").bind(id,KR_SOURCE,v?.date||""));
 return {as_of:v?.date||null,equity:v?.equity??null,cash:v?.cash??null,holdings:hold.map(h=>({...h,weight:v?.equity>0?r4(h.quantity*h.close/v.equity*100):null}))};
}
/* 참가자 본인 것: 열린 회차에 낸 내용, 현금, 보유 종목, 살아 있는 주문, 자기가 낸 전략 설명(없으면 null)
   prev_targets: 최소 변경 1%p 를 견주는 지난 제출의 목표 비중. reserved: 지정가 매수에 묶인 돈(원). fees: 지금까지 낸 비용(원). viewed: 이번 회차에 연 새 종목. history: 지난 회차에 낸 것과 체결된 것 */
export async function myView(env,who){
 const open=await env.DB.prepare("SELECT round,submit_deadline FROM rounds WHERE status='open' AND kind=? ORDER BY round LIMIT 1").bind(kindOf(who.id)).first();
 const submission=open?(await finalSubs(env,open.round,who.id)).map(({participant,...s})=>({round:open.round,...s}))[0]||null:null;
 /* 지금 살아 있는 주문만. 새 회차에 낸 주문은 체결 전이라 submission 안에 있다. price_now 는 분할까지 반영한 값 */
 const orders=await all(env.DB.prepare("SELECT s.round,o.ticker,u.name,o.seq,o.kind,o.price,o.price_now,o.weight,o.status,o.note FROM submission_orders o JOIN submissions s ON s.id=o.submission_id LEFT JOIN universe_tickers u ON u.ticker=o.ticker WHERE s.participant=? AND s.is_final=1 AND o.status='active' ORDER BY o.ticker,o.seq").bind(who.id));
 const last=await env.DB.prepare("SELECT id,round,received_at,cash FROM submissions WHERE participant=? AND is_final=1 ORDER BY round DESC LIMIT 1").bind(who.id).first();
 const plan=await env.DB.prepare("SELECT entry,exit,weight,cash FROM strategy_declarations WHERE participant=?").bind(who.id).first();
 const viewed=open?await all(env.DB.prepare("SELECT v.ticker,u.name FROM bar_views v LEFT JOIN universe_tickers u ON u.ticker=v.ticker WHERE v.round=? AND v.participant=? ORDER BY v.first_at,v.ticker").bind(open.round,who.id)):[], used=viewed.length;
 const past=await all(env.DB.prepare("SELECT round FROM submissions WHERE participant=?1 AND is_final=1 AND (?2 IS NULL OR round<?2) ORDER BY round DESC").bind(who.id,open?.round??null));
 const exs=await all(env.DB.prepare("SELECT e.round,e.executed_on AS date,e.ticker,u.name,e.side,e.kind,e.price,e.quantity,e.amount,e.fee FROM executions e LEFT JOIN universe_tickers u ON u.ticker=e.ticker WHERE e.participant=? ORDER BY e.id").bind(who.id));
 const mine=await Promise.all(past.map(async r=>{const {participant,...s}=(await finalSubs(env,r.round,who.id))[0];return {round:r.round,...s}})), rounds=[...new Set([...mine.map(m=>m.round),...exs.map(e=>e.round)])].sort((a,b)=>b-a);
 const history=rounds.map(n=>({round:n,submission:mine.find(m=>m.round===n)||null,executions:exs.filter(e=>e.round===n).map(({round,...e})=>e)})), prev=mine.find(m=>!m.skip);
 const reserved=await env.DB.prepare("SELECT SUM(o.budget) AS b FROM submission_orders o JOIN submissions s ON s.id=o.submission_id WHERE s.participant=? AND s.is_final=1 AND o.status='active' AND o.kind='limit_buy'").bind(who.id).first();
 return json({ok:true,participant:who.id,open_round:open||null,last_submission:last?{receipt:last.id,round:last.round,received_at:last.received_at}:null,submission,
  ...await accountOf(env,who.id),orders,new_used:used,new_limit:20,viewed,strategy:plan||null,prev_targets:prev?Object.fromEntries(prev.items.map(i=>[i.ticker,i.weight])):null,reserved:reserved?.b||0,fees:exs.reduce((a,e)=>a+(e.fee||0),0),history},200,env);
}
