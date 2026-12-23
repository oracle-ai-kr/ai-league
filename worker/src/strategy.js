import {json} from "./http.js";
import {audit} from "./db.js";
import {kindOf} from "./rounds.js";
/* 시즌 시작 전 AI별 전략 선언문. 주최자만 열람(모방 방지). */
export async function declareStrategy(req,env,who){
 let b; try{b=await req.json()}catch{return json({ok:false,errs:["JSON 형식 오류"]},400,env)}
 const errs=[];
 for(const k of ["entry","exit","weight","cash"])
  if(typeof b?.[k]!=="string"||!b[k].trim()||b[k].length>1000) errs.push(k+" 규칙 필요");
 if(errs.length){
  await audit(env,who.id,"strategy_rejected",{errs});
  return json({ok:false,errs},422,env);}
 const started=await env.DB.prepare(
  "SELECT round FROM rounds WHERE status IN (?, ?) AND kind = ? LIMIT 1").bind("executed","revealed",kindOf(who.id)).first();
 if(started){
  await audit(env,who.id,"strategy_rejected",{errs:["시즌 시작 뒤 수정 불가"]});
  return json({ok:false,errs:["시즌 시작 뒤 수정 불가"]},409,env);}
 await env.DB.batch([
  env.DB.prepare("INSERT INTO strategy_declarations (participant, entry, exit, weight, cash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(participant) DO UPDATE SET entry = excluded.entry, exit = excluded.exit, weight = excluded.weight, cash = excluded.cash")
   .bind(who.id,b.entry,b.exit,b.weight,b.cash),
  env.DB.prepare("INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)")
   .bind(who.id,"strategy_declared",null),
 ]);
 return json({ok:true,participant:who.id,at:new Date().toISOString()},200,env);
}
