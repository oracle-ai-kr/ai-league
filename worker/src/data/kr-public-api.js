/* 금융위원회 주식시세정보 V3 (공공데이터포털 15094808)
   이용 조건은 활용신청 화면의 저작자표시-동일조건변경허락에 맞춘다(출처표시, 가공 데이터도 같은 조건).
   하루 1번 갱신. 기준일 다음 영업일 13시 뒤 공개 → 패킷은 화~목 오후 생성
   인증키는 Cloudflare Secret DATA_GO_KR_KEY 로만 읽는다. 키가 든 주소는 응답·로그에 내보내지 않는다.
   endBasDt 는 '작은'이라 그날을 빼고 준다. beginBasDt 는 그날을 넣어 준다. */
const URL_V3="https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V3/getStockPriceInfo_V3";
export const KR_SOURCE="data.go.kr/15094808";
/* 포털이 주는 Encoding 키(% 있음)와 Decoding 키를 둘 다 받는다. */
const encKey=k=>/%[0-9A-Fa-f]{2}/.test(k)?k:encodeURIComponent(k);
const tag=(s,n)=>{const m=s.match(new RegExp("<"+n+">([^<]*)</"+n+">"));return m?m[1]:""};
/* 숫자가 아니거나 빈 값이면 null. 빈 값이 0이 되지 않게 한다. */
const num=v=>{const s=String(v??"").replace(/,/g,"").trim();const n=s===""?NaN:Number(s);return Number.isFinite(n)?n:null};
export function parseKr(text){
 let j=null; try{j=JSON.parse(text)}catch{}
 const gw=j?.OpenAPI_ServiceResponse?.cmmMsgHeader;
 if(gw) return {code:String(gw.returnReasonCode??""),msg:[gw.errMsg,gw.returnAuthMsg].filter(Boolean).join(" · "),total:null,items:[]};
 if(!j){
  const code=tag(text,"returnReasonCode")||tag(text,"resultCode");
  const msg=[tag(text,"errMsg"),tag(text,"returnAuthMsg"),tag(text,"resultMsg")].filter(Boolean).join(" · ");
  return {code:code||"PARSE",msg:msg||"JSON이 아닌 응답",total:null,items:[]};}
 const r=j.response||j, h=r.header||{}, b=r.body||{};
 const it=b.items?.item??[];
 return {code:String(h.resultCode??"PARSE"),msg:String(h.resultMsg??"header 없음"),
  total:num(b.totalCount),items:Array.isArray(it)?it:[it]};
}
/* daily_candles_raw 한 줄 꼴. 값이 하나라도 비면 null(넣지 않는다). */
export function toCandle(x){
 const d=String(x.basDt??""), c={ticker:String(x.srtnCd??"").replace(/^A(?=.{6}$)/,""),
  date:/^\d{8}$/.test(d)?d.slice(0,4)+"-"+d.slice(4,6)+"-"+d.slice(6):null,
  open:num(x.mkp),high:num(x.hipr),low:num(x.lopr),close:num(x.clpr),volume:num(x.trqu),source:KR_SOURCE};
 return c.ticker&&Object.values(c).every(v=>v!==null)?c:null;
}
/* begin·end·date 는 YYYYMMDD. end 를 주면 그 전날까지. ticker 를 빼면 전 종목, like 는 코드 일부로 찾기. */
export async function fetchKrDaily(env,{ticker,like,begin,end,date,rows=100,page=1,timeout=15000}){
 const key=String(env.DATA_GO_KR_KEY||"").trim();
 if(!key) return {http:0,code:"NO_SECRET",msg:"DATA_GO_KR_KEY 가 등록되지 않음",total:null,items:[]};
 const q=new URLSearchParams({resultType:"json",numOfRows:String(rows),pageNo:String(page)});
 if(ticker) q.set("srtnCd",ticker);
 if(like) q.set("likeSrtnCd",like);
 if(date) q.set("basDt",date);
 if(begin) q.set("beginBasDt",begin);
 if(end) q.set("endBasDt",end);
 const hide=s=>[key,encKey(key),encodeURIComponent(key)].reduce((a,k)=>a.split(k).join("(가림)"),String(s));
 for(let i=0;;i++){
  try{
   const res=await fetch(URL_V3+"?serviceKey="+encKey(key)+"&"+q,{signal:AbortSignal.timeout(timeout)});
   const p=parseKr(await res.text());
   return {http:res.status,...p,msg:hide(p.msg)};
  }catch(e){
   /* 연결이 끊기는 때가 있어 한 번만 더 부른다. 오류 글에는 주소가 들 수 있어 이름만 남긴다. */
   if(i>=1) return {http:0,code:"NETWORK",msg:String(e?.name||"Error"),total:null,items:[]};
   await new Promise(r=>setTimeout(r,800));
  }
 }
}
