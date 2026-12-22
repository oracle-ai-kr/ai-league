import {json,corsHeaders} from "./http.js";
import {requireRole} from "./auth.js";
import {submit} from "./submit.js";
import {publicSummary} from "./public.js";
import {organizerView} from "./organizer.js";
import {declareStrategy} from "./strategy.js";
import {krDailyTest} from "./kr-daily-test.js"; /* 시험용 */
export async function route(req,env){
 try{
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:corsHeaders(env)});
  const u=new URL(req.url);
  if(u.pathname==="/api/public/summary") return await publicSummary(env);
  if(u.pathname==="/api/test/kr-daily"&&req.method==="GET") return await krDailyTest(env,u.searchParams.get("step")||"a"); /* 시험용 */
  if(u.pathname==="/api/submit"&&req.method==="POST"){
   const a=await requireRole(req,env,"participant");
   if(a.error) return a.error;
   return await submit(req,env,a);}
  if(u.pathname==="/api/strategy-declaration"&&req.method==="POST"){
   const a=await requireRole(req,env,"participant");
   if(a.error) return a.error;
   return await declareStrategy(req,env,a);}
  if(u.pathname==="/api/organizer"){
   const a=await requireRole(req,env,"organizer");
   if(a.error) return a.error;
   return await organizerView(env);}
  return json({error:"not_found"},404,env);
 }catch(e){
  console.error(e);
  return json({error:"internal_error"},500,env);
 }
}
