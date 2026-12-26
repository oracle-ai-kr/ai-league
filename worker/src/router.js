import {json,corsHeaders} from "./http.js";
import {requireRole} from "./auth.js";
import {submit} from "./submit.js";
import {publicSummary,publicResults,previewResults,endSeason} from "./public.js";
import {organizerView,statusView,viewsView,reveal,putRound,decideEvent,myView} from "./organizer.js";
import {seasonView} from "./season.js";
import {publicSeason} from "./public-season.js";
import {tradesView,addTrade,deleteTrade} from "./my-trades.js";
import {declareStrategy} from "./strategy.js";
import {summaryView,barsView,freezeRound} from "./packet.js";
const ready=async(env,f)=>{try{return await f()}catch(e){if(/no such (table|column)|has no column/i.test(String(e?.message||e))) return json({ok:false,errs:["표가 아직 준비되지 않음"]},503,env);throw e}};
export async function route(req,env){
 try{
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:corsHeaders(env)});
  const u=new URL(req.url);
  if(u.pathname==="/api/public/summary") return await publicSummary(env);
  if(u.pathname==="/api/public/results"&&req.method==="GET") return await ready(env,()=>publicResults(req,env));
  if(u.pathname==="/api/public/season"&&req.method==="GET") return await ready(env,()=>publicSeason(req,env));
  if(u.pathname==="/api/submit"&&req.method==="POST"){
   const a=await requireRole(req,env,"participant");
   if(a.error) return a.error;
   return await ready(env,()=>submit(req,env,a));}
  if(u.pathname==="/api/strategy-declaration"&&req.method==="POST"){
   const a=await requireRole(req,env,"participant");
   if(a.error) return a.error;
   return await ready(env,()=>declareStrategy(req,env,a));}
  if(u.pathname==="/api/organizer"){
   const a=await requireRole(req,env,"organizer");
   if(a.error) return a.error;
   return await ready(env,()=>organizerView(req,env));}
  if(u.pathname==="/api/my"&&req.method==="GET"){
   const a=await requireRole(req,env,"participant");
   if(a.error) return a.error;
   return await ready(env,()=>myView(env,a));}
  /* 주최자 주소: 진행 상황, 시즌 한 번에 보기, 상세 봉 열람 기록, 공개 화면 미리보기, 내 매매 기록, 발표, 시즌 끝내기, 회차 만들기, 기준가 변경 정하기 */
  const org={"GET /api/organizer/status":statusView,"GET /api/organizer/season":seasonView,"GET /api/organizer/views":viewsView,"GET /api/organizer/results":previewResults,"GET /api/organizer/my-trades":tradesView,"POST /api/organizer/my-trades":addTrade,"POST /api/organizer/my-trades/delete":deleteTrade,"POST /api/organizer/season-end":endSeason,"POST /api/organizer/reveal":reveal,"POST /api/organizer/round":putRound,"POST /api/organizer/event":decideEvent}[req.method+" "+u.pathname];
  if(org){
   const a=await requireRole(req,env,"organizer");
   if(a.error) return a.error;
   return await ready(env,()=>org(req,env,a));}
  /* 참가 자료: 참가자와 주최자만. 표가 아직 없으면 503 */
  if((u.pathname==="/api/summary"||u.pathname==="/api/bars")&&req.method==="GET"){
   const a=await requireRole(req,env,["participant","organizer"]);
   if(a.error) return a.error;
   return await ready(env,()=>u.pathname==="/api/summary"?summaryView(req,env,a):barsView(req,env,a));}
  if(u.pathname==="/api/organizer/freeze"&&req.method==="POST"){
   const a=await requireRole(req,env,"organizer");
   if(a.error) return a.error;
   const round=Number(u.searchParams.get("round"));
   if(!Number.isInteger(round)) return json({ok:false,errs:["round 는 숫자"]},400,env);
   return await ready(env,async()=>{const f=await freezeRound(env,round);return json(f.ok?f:{ok:false,errs:[f.err]},f.ok?200:409,env)});}
  return json({error:"not_found"},404,env);
 }catch(e){
  console.error(e);
  return json({error:"internal_error"},500,env);
 }
}
