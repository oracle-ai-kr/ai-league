/* 차트용 봉과 이동평균선. daily_candles_raw(원주가)와 price_events 로 그때그때 셈하고 D1 에는 쓰지 않는다.
   조정: 기준가가 바뀐 날마다 비율 = 기준가 ÷ 전날 종가. 그날보다 앞선 봉의 가격에 곱하고 거래량은 나눈다. 최근 봉은 실제 가격 그대로다.
   이동평균은 단순평균(SMA), 종가 기준. 봉이 모자라면 null. 주봉·월봉은 완성된 봉으로만 셈하고 진행 중인 봉은 따로 준다. */
import {KR_SOURCE} from "./data/kr-public-api.js";
export const MA={d:[5,10,20,60,200],w:[5,10,20,60],m:[5,10,20]};
export const KEEP={d:600,w:260,m:84};
const DAY=864e5, ms=d=>Date.parse(d+"T00:00:00Z"), iso=t=>new Date(t).toISOString().slice(0,10);
/* 1970-01-01 은 목요일. 3일을 더하면 월요일마다 번호가 바뀐다. */
const weekOf=d=>Math.floor((ms(d)/DAY+3)/7), monthOf=d=>d.slice(0,7);
const nextWeekday=d=>{let t=ms(d)+DAY;while([0,6].includes(new Date(t).getUTCDay())) t+=DAY;return iso(t)};
const r1=x=>Math.round(x*10)/10;

/* rows: 날짜순 원주가 [{date,open,high,low,close,volume}], events: [{date,prev_close,base_price}] */
export function adjustDaily(rows,events=[]){
 const ev=events.filter(e=>e.prev_close>0&&e.base_price>0).sort((a,b)=>a.date<b.date?-1:1);
 const out=new Array(rows.length); let f=1, k=ev.length-1;
 for(let i=rows.length-1;i>=0;i--){
  const x=rows[i];
  while(k>=0&&ev[k].date>x.date){f*=ev[k].base_price/ev[k].prev_close;k--;}
  /* 거래정지일은 원자료의 시가·고가·저가가 0 이다. 차트에는 종가로 채우고 거래량 0 으로 정지를 알린다. */
  const halt=x.volume===0&&x.open===0, p=v=>Math.round(v*f);
  out[i]={date:x.date,open:p(halt?x.close:x.open),high:p(halt?x.close:x.high),low:p(halt?x.close:x.low),close:p(x.close),volume:Math.round(x.volume/f)};
 }
 return out;
}
/* 묶음의 날짜는 그 주·달의 마지막 거래일. 정지일의 채운 값은 거래가 있던 날이 있으면 고가·저가에 넣지 않는다. */
export function group(daily,keyOf){
 const out=[]; let g=null, key=null;
 for(const x of daily){
  const k=keyOf(x.date);
  if(k!==key){key=k;g={...x,traded:x.volume>0};out.push(g);continue;}
  if(x.volume>0){
   if(!g.traded) Object.assign(g,{open:x.open,high:x.high,low:x.low,traded:true});
   else{g.high=Math.max(g.high,x.high);g.low=Math.min(g.low,x.low);}
  }
  g.close=x.close;g.volume+=x.volume;g.date=x.date;
 }
 return out.map(({traded,...x})=>x);
}
export function sma(bars,n){
 let s=0; return bars.map((x,i)=>{s+=x.close;if(i>=n) s-=bars[i-n].close;return i>=n-1?r1(s/n):null;});
}
const pack=(bars,ns,keep)=>{
 const m=ns.map(n=>sma(bars,n));
 return bars.map((x,i)=>[x.date,x.open,x.high,x.low,x.close,x.volume,...m.map(a=>a[i])]).slice(-keep);
};
/* asOf: 시장 전체의 가장 최근 자료 날짜. 그 주·달이 끝났는지는 다음 평일이 다음 주·달인지로 본다.
   금요일이 휴장인 주는 다음 주 자료가 들어올 때까지 진행 중으로 둔다(덜 온 것인지 휴장인지 모르기 때문). */
export function buildBars(rows,events,asOf){
 const d=adjustDaily(rows,events), next=nextWeekday(asOf);
 const split=(bars,keyOf)=>{
  const last=bars[bars.length-1], open=last&&keyOf(last.date)===keyOf(asOf)&&keyOf(next)===keyOf(asOf);
  return open?[bars.slice(0,-1),last]:[bars,null];
 };
 const [w,wl]=split(group(d,weekOf),weekOf), [m,ml]=split(group(d,monthOf),monthOf), live=x=>x&&[x.date,x.open,x.high,x.low,x.close,x.volume];
 const D=pack(d,MA.d,KEEP.d), W=pack(w,MA.w,KEEP.w), M=pack(m,MA.m,KEEP.m);
 return {as_of:asOf,count:{d:D.length,w:W.length,m:M.length},
  cols:{d:["date","open","high","low","close","volume",...MA.d.map(n=>"ma"+n)],w:["date","open","high","low","close","volume",...MA.w.map(n=>"ma"+n)],m:["date","open","high","low","close","volume",...MA.m.map(n=>"ma"+n)]},
  d:D,w:W,m:M,week_in_progress:live(wl),month_in_progress:live(ml),
  adjusted:events.filter(e=>D.length&&e.date>D[0][0]).map(e=>[e.date,Math.round(e.base_price/e.prev_close*1e4)/1e4]).sort()};
}
/* events 를 주면 그 조정 목록을 쓴다(고정된 회차 자료). 안 주면 지금 표에서 읽는다. */
export async function tickerBars(env,ticker,asOf,events=null){
 const [a,b]=await env.DB.batch([
  env.DB.prepare("SELECT date,open,high,low,close,volume FROM daily_candles_raw WHERE ticker=?1 AND source=?2 AND date<=?3 ORDER BY date").bind(ticker,KR_SOURCE,asOf),
  env.DB.prepare("SELECT date,prev_close,base_price FROM price_events WHERE ticker=?1 AND source=?2 AND date<=?3 AND status<>'ignored' ORDER BY date").bind(ticker,KR_SOURCE,asOf)]);
 return a.results.length?{ticker,...buildBars(a.results,events||b.results,asOf)}:null;
}
