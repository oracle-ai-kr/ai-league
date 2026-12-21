export async function audit(env,actor,action,detail){
 try{await env.DB.prepare("INSERT INTO audit_logs (actor, action, detail) VALUES (?, ?, ?)")
  .bind(actor||null,action,detail?JSON.stringify(detail):null).run();}
 catch(e){console.error("audit failed",e);}
}
export async function sha256Hex(s){
 const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));
 return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
