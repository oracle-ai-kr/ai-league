import {json} from "./http.js";
async function sha256(s){const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("")}
// 키는 crypto 난수 32바이트로 발급한다. 그 경우 SHA-256 해시만으로 충분하다.
// 사람이 정한 키를 쓸 경우에만 HMAC(서버 secret)으로 해시한다.
// env.KEY_HASHES = {"해시":{role:"participant",id:"muse"}} (secret으로만 등록)
// 쿠키 세션은 쓰지 않는다. 주최자 열람실도 x-league-key 머리, 키는 sessionStorage에만 둔다.
/* role 은 하나 또는 여러 개(배열) */
export async function requireRole(req,env,role){
 const key=req.headers.get("x-league-key")||"";
 if(!key) return {error:json({error:"key_required"},401,env)};
 let table={}; try{table=JSON.parse(env.KEY_HASHES||"{}")}catch{table={}}
 const who=table[await sha256(key)];
 if(!who||![].concat(role).includes(who.role)) return {error:json({error:"forbidden"},403,env)};
 return who;
}
