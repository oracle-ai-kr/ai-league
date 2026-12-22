import {route} from "./router.js";
import {runBackfill,runDaily} from "./collect.js";
export default {
 async fetch(req,env){return route(req,env)},
 /* 예약 둘(wrangler.toml): 5분마다 과거 수집, 평일 13:10~19:40(한국 시간) 30분마다 하루치 갱신 */
 async scheduled(c,env){
  const out=c.cron.startsWith("*/5")?await runBackfill(env):await runDaily(env,c.scheduledTime);
  if(out.length) console.log(c.cron,JSON.stringify(out));
 }
};
