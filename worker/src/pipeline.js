/* 체결과 평가의 셈만 모은 파일. D1 은 settle.js 가 다룬다.
   수량은 만분의 1주 정수(u)로 들고 다닌다. 부동소수 오차로 넷째 자리가 어긋나지 않게 한다. */
import {judgeDay,isHalted} from "./conditional.js";
export const START_CASH=10000000, FEE=0.001; /* 국내 왕복 0.2% 를 매수·매도에 반씩 */
export const units=x=>Math.floor(x*10000+1e-6), qty=u=>u/10000, r4=x=>Math.round(x*1e4)/1e4;
const amount=(u,price)=>r4(qty(u)*price), sum=(a,f)=>a.reduce((s,x)=>s+f(x),0);
/* state: {cash, hold:Map(ticker → {u,avg})}. 아래 함수들은 state 를 바꾸고 체결 줄을 준다. */
function trade(state,ticker,side,kind,price,u){
 const a=amount(u,price), fee=r4(a*FEE), h=state.hold.get(ticker)||{u:0,avg:0};
 if(side==="buy"){h.avg=(h.avg*h.u+price*u)/(h.u+u);h.u+=u;state.cash=r4(state.cash-a-fee);}
 else{h.u-=u;state.cash=r4(state.cash+a-fee);}
 if(h.u>0) state.hold.set(ticker,h); else state.hold.delete(ticker);
 return {ticker,side,kind,price,quantity:qty(u),amount:a,fee};
}
export const equity=(state,bars)=>r4(state.cash+sum([...state.hold],([t,h])=>qty(h.u)*bars.get(t).close));

/* 목표 포트폴리오 체결. 체결일 종가로 평가액을 구하고 먼저 팔고 나중에 산다.
   종가에 사는 비중 = 목표 - 지정가 비중 합. 이미 가진 종목은 지금 비중이 목표보다 클 때만 줄인다.
   체결일에 거래정지인 종목은 사지도 팔지도 않고 그 종목의 조건 주문도 이번 회차에는 쓰지 않는다.
   팔 수 없는 정지 종목을 들고 있는데 제출에서 뺐으면 그 몫을 뺀 나머지(운용 가능분)를 100%로 보고 비중을 셈한다.
   지정가로 살 돈(budget)은 여기서 정해 묶어 둔다. 비용 때문에 돈이 모자랄 때만 모든 매수를 같은 비율로 줄인다. */
export function executeRound(state,items,orders,bars){
 const all=equity(state,bars), fills=[], buys=[], want=new Map(items.map(i=>[i.ticker,i.weight/100])), stop=t=>{const b=bars.get(t);return !b||b.missing||isHalted(b)};
 const E=r4(all-sum([...state.hold].filter(([t])=>stop(t)&&!want.has(t)),([t,h])=>qty(h.u)*bars.get(t).close));
 for(const [t,h] of [...state.hold]){
  if(stop(t)) continue;
  const p=bars.get(t).close, keep=want.has(t)?units(want.get(t)*E/p):0;
  if(h.u>keep) {fills.push(trade(state,t,"sell","close",p,h.u-keep));if(want.has(t)) h.cut=true;}
 }
 for(const i of items){
  const mine=orders.filter(o=>o.ticker===i.ticker), lim=mine.filter(o=>o.kind==="limit_buy").sort((a,b)=>b.price-a.price||a.seq-b.seq);
  if(stop(i.ticker)){for(const o of mine) Object.assign(o,{status:"cancelled",note:"체결일 거래정지",budget:0});continue;}
  const p=bars.get(i.ticker).close, h=state.hold.get(i.ticker), cur=qty(h?.u||0)*p, T=i.weight/100*E, now=(i.weight-sum(lim,o=>o.weight))/100*E;
  const u=now>0&&cur<now?units(now/p)-(h?.u||0):0;
  if(u>0) buys.push({ticker:i.ticker,p,u});
  let room=h?.cut?0:Math.max(0,T-Math.max(cur,now));
  for(const o of mine){o.status="active";o.budget=null;}
  for(const o of lim){o.budget=r4(Math.min(o.weight/100*E,room));room-=o.budget;}
 }
 const live=orders.filter(o=>o.status==="active"&&o.kind==="limit_buy");
 const need=(sum(buys,b=>amount(b.u,b.p))+sum(live,o=>o.budget))*(1+FEE), k=need>state.cash?Math.max(0,state.cash/need):1;
 for(const b of buys){const u=k<1?Math.floor(b.u*k):b.u;if(u>0) fills.push(trade(state,b.ticker,"buy","close",b.p,u));}
 for(const o of live){
  if(k<1) o.budget=Math.floor(o.budget*k*1e4)/1e4;
  if(units(o.budget/o.price)<1) Object.assign(o,{status:"cancelled",note:"이미 목표 비중만큼 보유"});
 }
 return {equity:all,base:E,shrink:k,fills};
}

/* 조건 주문 하루치. weights: ticker → 목표 비중. 파는 수량은 보유 수량 × 주문 비중 ÷ (목표 비중 - 이미 체결된 매도 비중 합계). 손절과 목표가를 합쳐 센다. */
export function conditionalDay(state,orders,weights,bars){
 const fills=[];
 for(const t of [...new Set(orders.map(o=>o.ticker))].sort()){
  const mine=orders.filter(o=>o.ticker===t), live=mine.filter(o=>o.status==="active"), bar=bars.get(t);
  if(!live.length||!bar||bar.missing) continue;
  let sold=false;
  for(const {order:o,price} of judgeDay(live,bar,(state.hold.get(t)?.u||0)>0)){
   if(o.kind==="limit_buy"){
    const u=Math.min(units(o.budget/price),units(state.cash/(1+FEE)/price));
    o.status="filled"; if(u>0) fills.push({...trade(state,t,"buy","limit_buy",price,u),seq:o.seq}); else o.note="묶인 돈이 1주의 만분의 1보다 적음";
    continue;
   }
   const h=state.hold.get(t); if(!h) break;
   const left=weights.get(t)-sum(mine.filter(x=>x!==o&&x.kind!=="limit_buy"&&x.status==="filled"),x=>x.weight), part=o.weight/left;
   const u=part>=1-1e-9?h.u:Math.floor(h.u*part+1e-6);
   o.status="filled"; sold=true; if(u>0) fills.push({...trade(state,t,"sell",o.kind,price,u),seq:o.seq});
  }
  if(sold){
   const none=!state.hold.has(t);
   for(const o of live) if(o.status==="active"&&(none||o.kind==="limit_buy")) Object.assign(o,{status:"cancelled",note:none?"모두 팔림":"일부가 팔려 남은 지정가 매수 취소"});
  }
 }
 return fills;
}

/* 상장주식수로 나눈 비율은 단주 때문에 0.1 대신 0.0999999993 처럼 온다. 가까운 분수(분모 100까지)로 맞춘다. */
export function cleanRatio(r){
 for(let q=1;q<=100;q++){const p=Math.round(r*q);if(p>0&&Math.abs(p/q-r)<=1e-6*r) return p/q;}
 return r;
}
/* 분할·병합. ratio 는 주식 수가 몇 배가 됐는지(5대1 분할이면 5). 수량 × ratio, 평균단가와 주문 가격 ÷ ratio. */
export function applyRatio(state,orders,ticker,ratio){
 const h=state.hold.get(ticker);
 for(const o of orders) if(o.ticker===ticker&&(o.status==="active"||o.status==="waiting")) o.price=Math.round(o.price/ratio*100)/100;
 if(!h) return null;
 const before={u:h.u,avg:h.avg}; h.u=Math.floor(h.u*ratio+1e-6); h.avg/=ratio; if(h.u<1) state.hold.delete(ticker);
 return {qty_before:qty(before.u),qty_after:qty(h.u),price_before:r4(before.avg),price_after:r4(h.avg)};
}
