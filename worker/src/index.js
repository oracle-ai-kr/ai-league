import {route} from "./router.js";
import {runBackfill,runDaily} from "./collect.js";
import {autoFreeze} from "./packet.js";
import {settle} from "./settle.js";
import {collectIndex} from "./market-index.js";
import {submitDummies} from "./dummy.js";
export default {
 async fetch(req,env){return route(req,env)},
 /* 예약 둘(wrangler.toml): 5분마다 과거 수집, 평일 13:10~19:40(한국 시간) 30분마다 하루치 갱신 */
 async scheduled(c,env){
  /* 더미 제출은 마감이 있으니 다른 일보다 먼저, 따로 한다. */
  if(c.cron.startsWith("*/5")) try{const r=await submitDummies(env,c.scheduledTime);if(r.length) console.log("더미",JSON.stringify(r))}catch(e){console.error("더미 오류",String(e?.message||e).slice(0,300))}
  const out=c.cron.startsWith("*/5")?await runBackfill(env):await runDaily(env,c.scheduledTime);
  if(out.length) console.log(c.cron,JSON.stringify(out));
  /* 평일 오후 30분마다: 종목 다음에 지수. 못 받아도 다른 일은 그대로 간다. */
  if(!c.cron.startsWith("*/5")) try{const r=await collectIndex(env);if(r) console.log(r)}catch(e){console.error("지수 오류",String(e?.message||e).slice(0,300))}
  /* 5분마다: 회차 자료 고정(packet.js)과 하루치 정산(settle.js). 할 일이 없으면 조용히 끝난다. */
  if(!c.cron.startsWith("*/5")) return;
  for(const [name,f] of [["고정",()=>autoFreeze(env,c.scheduledTime)],["정산",()=>settle(env)]])
   try{const r=await f();if(r.length) console.log(name,JSON.stringify(r))}
   catch(e){const m=String(e?.message||e);if(!/no such (table|column)/i.test(m)) console.error(name+" 오류",m.slice(0,300))}
 }
};
