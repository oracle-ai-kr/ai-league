import {json} from "./http.js";
// 시즌 시작 전 AI별 전략 선언문: 진입·청산·비중·현금 규칙. 주최자만 열람(모방 방지).
export async function declareStrategy(req,env,who){
 let b; try{b=await req.json()}catch{return json({ok:false,errs:["JSON 형식 오류"]},400,env)}
 const errs=[];
 for(const k of ["entry","exit","weight","cash"]) if(typeof b?.[k]!=="string"||!b[k].trim()||b[k].length>1000) errs.push(k+" 규칙 필요");
 if(errs.length) return json({ok:false,errs},422,env);
 // TODO: 시즌 시작 전인지 서버가 판정, D1 strategy_declarations 저장(참가자당 1건, 시작 뒤 수정 불가)
 return json({ok:true,participant:who.id,at:new Date().toISOString()},200,env);
}
