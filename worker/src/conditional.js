/* 조건 주문 하루치 판정. 원주가 일봉의 시가·고가·저가로 본다.
   주문은 종목마다 지정가 매수 3개, 매도(손절+목표가) 3개까지. 가격 순서는 손절 < 지정가 < 목표가 라서 서로 엇갈리지 않는다. */

/* 거래정지일: 원자료의 시가·고가·저가·거래량이 0 이고 종가만 있다. 저가 0 으로 손절이 체결되지 않게 판정에서 통째로 뺀다. */
export const isHalted=bar=>!(bar.volume>0)&&!(bar.open>0);

const down=bar=>o=>bar.open<=o.price?{order:o,price:bar.open,open:true}:bar.low<=o.price?{order:o,price:o.price,open:false}:null;
const up=bar=>o=>bar.open>=o.price?{order:o,price:bar.open,open:true}:bar.high>=o.price?{order:o,price:o.price,open:false}:null;
/* 하루에는 한 종류만 판다. 시가부터 목표가 위면 그날은 목표가만(손절은 다음 날부터), 아니면 손절이 먼저이고 손절이 안 닿았을 때만 목표가.
   onlyStop 이면 목표가는 보지 않는다. */
function sells(stops,targets,bar,onlyStop){
 const s=stops.map(down(bar)).filter(Boolean), t=onlyStop?[]:targets.map(up(bar)).filter(Boolean);
 return t.some(x=>x.open)||!s.length?t:s;
}
/* orders: 살아 있는 주문 [{seq,kind,price}], held: 그날 시작할 때 가지고 있었는지. 체결되는 순서대로 [{order,price}] 를 준다.
   가지고 있던 종목: 매도와 추가 매수가 같은 날 겹치면 매도만.
   새로 사는 종목: 전부 시가에 샀으면 그날 매도 조건을 다 보고, 장중에 산 것이 있으면 그날은 손절만 본다. */
export function judgeDay(orders,bar,held){
 if(isHalted(bar)) return [];
 const by=(kind,dir)=>orders.filter(o=>o.kind===kind).sort((a,b)=>dir*(a.price-b.price)||a.seq-b.seq);
 const stops=by("stop",-1), targets=by("target",1), buys=by("limit_buy",-1).map(down(bar)).filter(Boolean);
 if(held){const s=sells(stops,targets,bar,false);return s.length?s:buys;}
 return buys.length?[...buys,...sells(stops,targets,bar,buys.some(x=>!x.open))]:[];
}

/* 산 위치. candles 는 체결 전날까지의 조정 봉(원주가면 52주 고점·이동평균이 틀어짐). 값은 소수(0.04 = 4%). */
export function entryPosition(candles,fill){
 if(!Array.isArray(candles)||candles.length===0) return null;
 const closes=candles.map(c=>c.close), n=closes.length;
 const ma=d=>n<d?null:closes.slice(-d).reduce((a,b)=>a+b,0)/d;
 const hi52=Math.max(...candles.slice(-252).map(c=>c.high)), vol=candles[n-1].volume;
 const prev=candles.slice(Math.max(0,n-21),n-1); // 거래량 20일 평균은 그날을 빼고
 const volAvg=prev.length?prev.reduce((a,c)=>a+c.volume,0)/prev.length:null;
 const rel=(a,b)=>b==null||!(b>0)?null:Math.round((a/b-1)*1e4)/1e4;
 return {ma20_dist:rel(fill,ma(20)),ma60_dist:rel(fill,ma(60)),ma200_dist:rel(fill,ma(200)),
  from_52w_high:rel(fill,hi52),rise_20d:n>20?rel(closes[n-1],closes[n-21]):null,
  volume_multiple:volAvg?Math.round(vol/volAvg*1e4)/1e4:null};
}
