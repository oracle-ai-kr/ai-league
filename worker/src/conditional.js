// 조건 주문 체결 셈 (원장 문서 2026-12-20, 규칙 2·3 고침 반영)
// 적용 기간: 회차 체결 다음 거래일 ~ 다음 회차 체결 전날. 일봉 시가·고가·저가로 셈.
// 국내는 금융위 일봉이 다음 영업일 13시 뒤에 들어오니 셈도 그 뒤에 하루씩 늦게 돈다(호출 쪽 일정).
// 다음 회차 체결 때 남은 조건 주문은 모두 지우고 새 제출로 바꾼다(호출 쪽).
// 현금 상한·종목 수 검사는 제출 때만. 주 중 손절로 현금이 70%를 넘는 건 허용.

function sellHit(stop,target,bar){
 const {open,high,low}=bar;
 if(stop!=null&&open<=stop) return {side:"sell",kind:"stop",price:open};
 if(target!=null&&open>=target) return {side:"sell",kind:"target",price:open};
 if(stop!=null&&low<=stop) return {side:"sell",kind:"stop",price:stop}; // 둘 다 장중이면 손절 우선
 if(target!=null&&high>=target) return {side:"sell",kind:"target",price:target};
 return null;
}

// 하루치 판정. order={limit_buy,stop,target,held} held=그날 시작 보유 수량(없으면 0)
// 반환: {buy,sell} 각각 {side,kind,price} 또는 null
export function judgeDay(order,bar){
 const {limit_buy,stop,target}=order, held=order.held||0;
 const {open,low}=bar;
 if(held>0){
  // 규칙 3: 보유 종목은 매도 조건이 살아 있고, 매도와 추가 매수가 겹치면 매도만
  const sell=sellHit(stop,target,bar);
  if(sell) return {buy:null,sell};
  if(limit_buy!=null){
   if(open<=limit_buy) return {buy:{side:"buy",kind:"limit_buy",price:open},sell:null};
   if(low<=limit_buy) return {buy:{side:"buy",kind:"limit_buy",price:limit_buy},sell:null};
  }
  return {buy:null,sell:null};
 }
 // 신규 종목: 규칙 3 해당 없음, 지정가 매수부터
 if(limit_buy==null) return {buy:null,sell:null};
 if(open<=limit_buy){
  // 규칙 2: 시가 매수면 그날 전체가 매수 뒤, 표와 규칙 1 그대로
  const buy={side:"buy",kind:"limit_buy",price:open};
  return {buy,sell:sellHit(stop,target,bar)};
 }
 if(low<=limit_buy){
  // 규칙 2: 장중 지정가 매수면 손절만 보고 목표가는 그날 보지 않음
  const buy={side:"buy",kind:"limit_buy",price:limit_buy};
  const sell=(stop!=null&&low<=stop)?{side:"sell",kind:"stop",price:stop}:null;
  return {buy,sell};
 }
 return {buy:null,sell:null};
}

// 매도 뒤에는 그 기간을 멈춘다(다시 사지 않음, 원장 문서 규칙).
// 기간 전체 셈. bars: 적용 기간 일봉(날짜순), heldQty: 시작 보유 수량
export function runConditional(order,bars,heldQty=0){
 let held=heldQty, o={...order};
 const events=[];
 for(const bar of bars){
  const {buy,sell}=judgeDay({...o,held},bar);
  if(buy){events.push({...buy,date:bar.date}); o={...o,limit_buy:null}; held=held||1;}
  if(sell){events.push({...sell,date:bar.date}); break;}
 }
 return events.length?events:null;
}

export function limitBuyAmount(weight,prevEquity,cash){ return Math.min(weight/100*prevEquity,cash) // 비중은 % 단위(합계 100); }
export function applySlippage(price,side,s){ return side==="buy"?price*(1+s):price*(1-s); }

export function entryPosition(candles,fill){
 // candles는 분할·병합을 고친 일봉이어야 한다(원주가면 52주 고점·이동평균이 틀어짐). 체결 전날까지의 봉.
 if(!Array.isArray(candles)||candles.length===0) return null;
 const closes=candles.map(c=>c.close), n=closes.length;
 const ma=d=>n<d?null:closes.slice(-d).reduce((a,b)=>a+b,0)/d;
 const hi52=Math.max(...candles.slice(-252).map(c=>c.high));
 const vol=candles[n-1].volume;
 const prev=candles.slice(Math.max(0,n-21),n-1); // 거래량 20일 평균은 그날을 빼고
 const volAvg=prev.length?prev.reduce((a,c)=>a+c.volume,0)/prev.length:null;
 const pct=(a,b)=>b==null?null:(a/b-1)*100;
 return {ma20_dist:pct(fill,ma(20)),ma60_dist:pct(fill,ma(60)),ma200_dist:pct(fill,ma(200)),
  from_52w_high:pct(fill,hi52),rise_20d:n>20?pct(closes[n-1],closes[n-21]):null,
  volume_multiple:volAvg?vol/volAvg:null};
}
