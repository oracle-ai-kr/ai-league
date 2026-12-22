import {json} from "./http.js";
import {validateSubmission} from "./rules.js";
import {audit,sha256Hex} from "./db.js";
export async function submit(req,env,who){
 let body; try{body=await req.json()}catch{
  await audit(env,who.id,"submission_rejected",{errs:["JSON 형식 오류"]});
  return json({ok:false,errs:["JSON 형식 오류"]},400,env);}
 const roundRow=await env.DB.prepare(
  "SELECT round, submit_deadline FROM rounds WHERE status = ? ORDER BY round LIMIT 1")
  .bind("open").first();
 if(!roundRow){
  await audit(env,who.id,"submission_rejected",{errs:["열린 회차 없음"]});
  return json({ok:false,errs:["열린 회차 없음"]},409,env);}
 /* 마감은 시간대 붙은 값만 받는다(UTC Z 또는 +09:00 꼴).
    시간대 없는 값은 워커(UTC)에서 한국 시각과 어긋나므로 거절한다. */
 const rawDeadline=String(roundRow.submit_deadline||"").trim();
 const hasZone=/(Z|[+-]\d{2}:?\d{2})$/i.test(rawDeadline);
 const deadline=hasZone?Date.parse(rawDeadline):NaN;
 if(!Number.isFinite(deadline)){
  await audit(env,who.id,"submission_rejected",{round:roundRow.round,errs:["마감 시각 설정 오류"]});
  return json({ok:false,errs:["마감 시각 설정 오류"]},409,env);}
 if(Date.now()>deadline){
  await audit(env,who.id,"submission_rejected",{round:roundRow.round,errs:["마감 지남"]});
  return json({ok:false,errs:["마감 지남"]},409,env);}
 /* 국내 리그만 연다. 미국 종목은 명단에 있어도 받지 않는다. */
 const uni=await env.DB.prepare("SELECT ticker, blocked FROM universe_tickers WHERE market IN ('KOSPI','KOSDAQ')").all();
 const universe=new Set(), blocked=new Set();
 for(const t of uni.results||[]){universe.add(t.ticker); if(t.blocked) blocked.add(t.ticker);}
 /* 직전 회차 하나(MAX(round) < 현재)의 최종 제출만 이전 보유로 본다.
    체결 파이프라인이 생기면 holdings 표 기준으로 바꾼다. */
 const prev=await env.DB.prepare(
  "SELECT si.ticker, si.weight FROM submission_items si JOIN submissions s ON s.id = si.submission_id WHERE s.participant = ? AND s.is_final = 1 AND s.round = (SELECT MAX(round) FROM submissions WHERE participant = ? AND is_final = 1 AND round < ?)")
  .bind(who.id,who.id,roundRow.round).all();
 const prevHoldings=new Set(), prevWeights=new Map();
 for(const row of prev.results||[]){
  prevHoldings.add(row.ticker); prevWeights.set(row.ticker,row.weight);
 }
 const errs=validateSubmission(body,{round:roundRow.round,universe,blocked,prevHoldings,prevWeights});
 if(errs.length){
  await audit(env,who.id,"submission_rejected",{round:roundRow.round,errs});
  return json({ok:false,errs},422,env);}
 const receipt=crypto.randomUUID();
 const hash=await sha256Hex(JSON.stringify(body));
 await env.DB.batch([
  env.DB.prepare("UPDATE submissions SET is_final = 0 WHERE participant = ? AND round = ? AND is_final = 1")
   .bind(who.id,roundRow.round),
  env.DB.prepare("INSERT INTO submissions (id, round, participant, cash, content_hash) VALUES (?, ?, ?, ?, ?)")
   .bind(receipt,roundRow.round,who.id,body.cash,hash),
  ...body.items.map(i=>env.DB.prepare(
   "INSERT INTO submission_items (submission_id, ticker, weight, limit_buy, stop, target, entry_type, exit_plan, weight_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
   .bind(receipt,i.ticker,i.weight,i.limit_buy??null,i.stop??null,i.target??null,
         i.entry_type??null,i.exit_plan??null,i.weight_reason??null)),
  env.DB.prepare("INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)")
   .bind(who.id,"submission_accepted",JSON.stringify({round:roundRow.round,receipt})),
 ]);
 return json({ok:true,receipt,round:roundRow.round,participant:who.id,at:new Date().toISOString()},200,env);
}
