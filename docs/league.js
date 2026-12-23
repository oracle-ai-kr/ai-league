const API="https://ai-league-api.cheaheechang.workers.dev";
const $=id=>document.getElementById(id);
function key(){return sessionStorage.getItem("league-key")||""}
function saveKey(){sessionStorage.setItem("league-key",$("key").value.trim())}
async function call(path,opt={}){const r=await fetch(API+path,{...opt,headers:{"x-league-key":key(),"content-type":"application/json",...(opt.headers||{})}});const t=await r.text();let b;try{b=JSON.parse(t)}catch{b=t}return{status:r.status,body:b,text:t}}
function show(id,v){$(id).textContent=typeof v==="string"?v:JSON.stringify(v,null,2)}

(function(){const saved=localStorage.getItem("league-theme");
 const dark=saved?saved==="dark":matchMedia("(prefers-color-scheme: dark)").matches;
 document.documentElement.dataset.theme=dark?"dark":"light";
 const b=document.createElement("button");b.id="theme-toggle";b.textContent=dark?"밝게":"어둡게";
 b.onclick=()=>{const now=document.documentElement.dataset.theme==="dark"?"light":"dark";
  document.documentElement.dataset.theme=now;localStorage.setItem("league-theme",now);
  b.textContent=now==="dark"?"밝게":"어둡게"};
 document.body.prepend(b)})();
