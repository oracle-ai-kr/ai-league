const API="https://ai-league-api.cheaheechang.workers.dev";
const $=id=>document.getElementById(id);
function key(){return sessionStorage.getItem("league-key")||""}
function saveKey(){const v=$("key").value.trim();if(v)sessionStorage.setItem("league-key",v)}
async function call(path,opt={}){show("out","부르는 중…");try{const r=await fetch(API+path,{...opt,headers:{"x-league-key":key(),"content-type":"application/json",...(opt.headers||{})}});const t=await r.text();let b;try{b=JSON.parse(t)}catch{b=t}return{status:r.status,body:b,text:t}}catch(e){return{status:0,body:"연결 실패. 인터넷을 확인하고 다시 눌러 주세요.",text:""}}}
function show(id,v){$(id).textContent=typeof v==="string"?v:JSON.stringify(v,null,2)}

$("key").value=key();
