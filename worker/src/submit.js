import {json} from "./http.js";
import {validateSubmission,cleanBasis,isSkip,tooMuchCash} from "./rules.js";
import {START_CASH} from "./pipeline.js";
import {entryBlocks} from "./packet.js";
import {audit,sha256Hex} from "./db.js";
import {kindOf,openRound,ruleRound,zoned} from "./rounds.js";
import {accountOf} from "./organizer.js";
/* 검사에 쓰는 것: 명단, 막힌 종목, 보유, 직전 비중, 지금 현금. 더미 자동 제출(dummy.js)도 같은 것을 쓴다. */
export async function contextFor(env,id,round){
 /* 국내 리그만 연다. 미국 종목은 명단에 있어도 받지 않는다. */
 const uni=await env.DB.prepare("SELECT ticker, blocked FROM universe_tickers WHERE market IN ('KOSPI','KOSDAQ')").all();
 const universe=new Set(), blocked=await entryBlocks(env,round);
 for(const t of uni.results||[]){universe.add(t.ticker); if(t.blocked) blocked.set(t.ticker,"예고·정지 종목");}
 /* 신규인지는 실제 보유(holdings)로, 최소 변경은 직전 회차 최종 제출의 비중과 견줘 본다. 휴회는 비중이 없으니 건너뛴다. */
 const held=await env.DB.prepare("SELECT ticker FROM holdings WHERE participant = ? AND quantity > 0").bind(id).all();
 const prev=await env.DB.prepare(
  "SELECT si.ticker, si.weight FROM submission_items si JOIN submissions s ON s.id = si.submission_id WHERE s.participant = ? AND s.is_final = 1 AND s.round = (SELECT MAX(round) FROM submissions WHERE participant = ? AND is_final = 1 AND skip = 0 AND round < ?)")
  .bind(id,id,round).all();
 const now=await accountOf(env,id), nowWeights=new Map(now.holdings.map(h=>[h.ticker,h.weight||0]));
 const prevHoldings=new Set((held.results||[]).map(x=>x.ticker)), prevWeights=new Map((prev.results||[]).map(x=>[x.ticker,x.weight]));
 /* 지금 계좌. 한 번도 체결된 적이 없으면 전부 현금이다. */
 const acct=await env.DB.prepare("SELECT (SELECT cash FROM cash_balances WHERE participant=?1) AS cash,(SELECT SUM(quantity*avg_price) FROM holdings WHERE participant=?1 AND quantity>0) AS cost,(SELECT equity-cash FROM daily_valuations WHERE participant=?1 ORDER BY date DESC LIMIT 1) AS value").bind(id).first();
 return {cashHeavy:tooMuchCash(acct?.cash??START_CASH,acct?.cost||0,acct?.cost?acct.value||0:0),round:ruleRound(round,kindOf(id)),universe,blocked,halted:blocked.halted,frozen:blocked.frozen,prevHoldings,prevWeights,nowWeights};
}
export async function submit(req,env,who){
 let body; try{body=await req.json()}catch{
  await audit(env,who.id,"submission_rejected",{errs:["JSON 형식 오류"]});
  return json({ok:false,errs:["JSON 형식 오류"]},400,env);}
 const kind=kindOf(who.id), roundRow=await openRound(env,kind);
 if(!roundRow){
  await audit(env,who.id,"submission_rejected",{errs:["열린 회차 없음"]});
  return json({ok:false,errs:["열린 회차 없음"]},409,env);}
 /* 마감은 시간대 붙은 값만 받는다(UTC Z 또는 +09:00 꼴).
    시간대 없는 값은 워커(UTC)에서 한국 시각과 어긋나므로 거절한다. */
 const deadline=zoned(roundRow.submit_deadline);
 if(!Number.isFinite(deadline)){
  await audit(env,who.id,"submission_rejected",{round:roundRow.round,errs:["마감 시각 설정 오류"]});
  return json({ok:false,errs:["마감 시각 설정 오류"]},409,env);}
 if(Date.now()>deadline){
  await audit(env,who.id,"submission_rejected",{round:roundRow.round,errs:["마감 지남"]});
  return json({ok:false,errs:["마감 지남"]},409,env);}
 const ctx=await contextFor(env,who.id,roundRow.round);
 /* 자료가 고정되기 전에 내면 수집 실패와 관리종목 검사를 피하게 되므로 받지 않는다. 휴회도 같다. */
 if(!ctx.frozen){
  await audit(env,who.id,"submission_rejected",{round:roundRow.round,errs:["자료 고정 전"]});
  return json({ok:false,errs:["아직 회차 자료가 열리지 않아 제출할 수 없음. 자료가 열린 뒤에 내기"]},409,env);}
 const errs=validateSubmission(body,ctx);
 if(errs.length){
  await audit(env,who.id,"submission_rejected",{round:roundRow.round,errs});
  return json({ok:false,errs},422,env);}
 const skip=isSkip(body), items=skip?[]:body.items;
 const receipt=crypto.randomUUID();
 const hash=await sha256Hex(JSON.stringify(body));
 await env.DB.batch([
  env.DB.prepare("UPDATE submissions SET is_final = 0 WHERE participant = ? AND round = ? AND is_final = 1")
   .bind(who.id,roundRow.round),
  env.DB.prepare("INSERT INTO submissions (id, round, participant, cash, content_hash, basis, skip) VALUES (?, ?, ?, ?, ?, ?, ?)")
   .bind(receipt,roundRow.round,who.id,skip?0:body.cash,hash,cleanBasis(body.basis),skip?1:0),
  ...items.map(i=>env.DB.prepare(
   "INSERT INTO submission_items (submission_id, ticker, weight, entry_type, exit_plan, weight_reason) VALUES (?, ?, ?, ?, ?, ?)")
   .bind(receipt,i.ticker,i.weight,i.entry_type??null,i.exit_plan??null,i.weight_reason??null)),
  ...items.flatMap(i=>(i.orders||[]).map((o,k)=>env.DB.prepare(
   "INSERT INTO submission_orders (submission_id, ticker, seq, kind, price, weight, price_now) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5)")
   .bind(receipt,i.ticker,k+1,o.kind,o.price,o.weight))),
  env.DB.prepare("INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)")
   .bind(who.id,"submission_accepted",JSON.stringify({round:roundRow.round,receipt,...(skip?{skip}:{})})),
 ]);
 return json({ok:true,receipt,round:roundRow.round,participant:who.id,skip,at:new Date().toISOString()},200,env);
}
