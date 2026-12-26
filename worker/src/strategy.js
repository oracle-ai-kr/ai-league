import {json} from "./http.js";
import {audit} from "./db.js";
import {kindOf,zoned} from "./rounds.js";
/* AI별 전략 설명. 첫 회차 제출 마감까지 내고 고칠 수 있다. 시즌이 끝날 때까지 주최자만 본다. */
export async function declareStrategy(req,env,who){
 let b; try{b=await req.json()}catch{return json({ok:false,errs:["JSON 형식 오류"]},400,env)}
 const errs=[];
 for(const k of ["entry","exit","weight","cash"])
  if(typeof b?.[k]!=="string"||!b[k].trim()||b[k].length>1000) errs.push(k+" 규칙 필요");
 if(errs.length){
  await audit(env,who.id,"strategy_rejected",{errs});
  return json({ok:false,errs},422,env);}
 const first=await env.DB.prepare("SELECT round,submit_deadline,status FROM rounds WHERE kind = ? ORDER BY round LIMIT 1").bind(kindOf(who.id)).first();
 if(first&&(first.status!=="open"||Date.now()>zoned(first.submit_deadline))){
  await audit(env,who.id,"strategy_rejected",{errs:["첫 회차 마감 뒤"]});
  return json({ok:false,errs:["1회차 제출 마감 뒤에는 전략 설명을 내거나 고칠 수 없음"]},409,env);}
 await env.DB.batch([
  env.DB.prepare("INSERT INTO strategy_declarations (participant, entry, exit, weight, cash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(participant) DO UPDATE SET entry = excluded.entry, exit = excluded.exit, weight = excluded.weight, cash = excluded.cash")
   .bind(who.id,b.entry,b.exit,b.weight,b.cash),
  env.DB.prepare("INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)")
   .bind(who.id,"strategy_declared",null),
 ]);
 return json({ok:true,participant:who.id,at:new Date().toISOString()},200,env);
}
