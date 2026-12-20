export function corsHeaders(env){
 return {"access-control-allow-origin":env.ALLOWED_ORIGIN||"",
 "access-control-allow-methods":"GET,POST,OPTIONS",
 "access-control-allow-headers":"content-type,x-league-key",
 "vary":"Origin"};
}
export const json=(o,s=200,env)=>new Response(JSON.stringify(o),{status:s,headers:{"content-type":"application/json",...(env?corsHeaders(env):{})}});
