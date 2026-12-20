const API=window.API_BASE||"";
async function main(){const el=document.getElementById("app");try{const r=await fetch(API+"/api/public/summary");const d=await r.json();el.textContent=JSON.stringify(d,null,2)}catch(e){el.textContent="API 연결 전입니다. worker 배포 후 API_BASE를 설정하세요."}}
main();
