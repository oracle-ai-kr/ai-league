import {json} from "./http.js"; import {validateSubmission} from "./rules.js";
export async function submit(req,env,who){
 let body; try{body=await req.json()}catch{return json({ok:false,errs:["JSON 형식 오류"]},400,env)}
 // TODO: D1에서 현재 회차·마감·명단(451개)·차단 종목·직전 보유를 서버가 조회
 const ctx={round:1,universe:new Set(),blocked:new Set(),prevHoldings:new Set()};
 const errs=validateSubmission(body,ctx);
 if(errs.length) return json({ok:false,errs},422,env);
 const receipt=crypto.randomUUID();
 // TODO: D1 submissions 저장, content_hash, 마감 시각 서버 판정, 마지막 유효 제출만 체결 대상
 return json({ok:true,receipt,participant:who.id,at:new Date().toISOString()},200,env);
}
