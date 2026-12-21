import {json} from "./http.js";
/* 체결가 확정(공개) 뒤에만 제출 내용 반환. 그 전에는 보이지 않는다. */
export async function organizerView(env){
 const roundRow=await env.DB.prepare(
  "SELECT round FROM rounds WHERE status = ? ORDER BY round DESC LIMIT 1").bind("revealed").first();
 if(!roundRow) return json({visible:false,reason:"체결가 확정 전"},200,env);
 const subs=await env.DB.prepare(
  "SELECT id, participant, cash, received_at FROM submissions WHERE round = ? AND is_final = 1")
  .bind(roundRow.round).all();
 const out=[];
 for(const s of subs.results||[]){
  const items=await env.DB.prepare(
   "SELECT ticker, weight, limit_buy, stop, target, entry_type, exit_plan, weight_reason FROM submission_items WHERE submission_id = ?")
   .bind(s.id).all();
  out.push({participant:s.participant,cash:s.cash,received_at:s.received_at,items:items.results||[]});
 }
 const strat=await env.DB.prepare(
  "SELECT participant, entry, exit, weight, cash FROM strategy_declarations").all();
 return json({visible:true,round:roundRow.round,submissions:out,strategies:strat.results||[]},200,env);
}
