// 회차·마감·신규 여부는 서버가 정한다. 클라이언트 body 값을 믿지 않는다.
// ctx: {round, universe:Set(국내 명단), blocked:Map(종목 → 신규 편입을 막는 까닭), halted:Set(거래정지), prevHoldings:Set, prevWeights:Map(지난 제출의 목표), nowWeights:Map(지금 보유 비중 %)}
export const ORDER_KINDS=["limit_buy","stop","target"], MAX_SIDE=3, MAX_BASIS=200;
/* 한 줄 근거: 줄바꿈과 겹친 빈칸은 한 칸으로 */
export const cleanBasis=v=>typeof v==="string"?v.replace(/\s+/g," ").trim():"";
const num=v=>typeof v==="number"&&Number.isFinite(v), sum=a=>a.reduce((s,o)=>s+o.weight,0);
/* 조건 주문: 지정가 매수 3개까지, 손절과 목표가를 합쳐 3개까지. 비중은 목표 비중과 같은 단위(%). */
function orderErrors(i){
 const t=i.ticker, errs=[];
 for(const k of ORDER_KINDS) if(i[k]!==undefined&&i[k]!==null) errs.push(k+" 칸은 없어짐. orders 에 {kind,price,weight} 로 적기: "+t);
 if(i.orders===undefined||i.orders===null) return errs;
 if(!Array.isArray(i.orders)) return [...errs,"orders 는 목록: "+t];
 for(const o of i.orders){
  if(!o||!ORDER_KINDS.includes(o.kind)) errs.push("주문 kind 는 limit_buy, stop, target: "+t);
  else if(!num(o.price)||o.price<=0) errs.push("주문 price 는 양수: "+t);
  else if(!num(o.weight)||o.weight<=0) errs.push("주문 weight 는 양수: "+t);
 }
 if(errs.length) return errs;
 const of=k=>i.orders.filter(o=>o.kind===k), b=of("limit_buy"), s=of("stop"), g=of("target"), P=a=>a.map(o=>o.price);
 if(b.length>MAX_SIDE) errs.push("지정가 매수는 3개까지: "+t);
 if(s.length+g.length>MAX_SIDE) errs.push("손절과 목표가는 합쳐서 3개까지: "+t);
 if(num(i.weight)) for(const [name,a] of [["지정가 매수",b],["손절",s],["목표가",g]])
  if(sum(a)>i.weight+1e-9) errs.push(name+" 비중 합계 "+Math.round(sum(a)*1e4)/1e4+"%가 목표 비중 "+i.weight+"% 초과: "+t);
 /* 가격 순서: 가장 높은 손절가 < 가장 낮은 지정가, 가장 높은 지정가 < 가장 낮은 목표가 (없는 칸은 빼고) */
 const seq=[["손절",s],["지정가",b],["목표가",g]].filter(([,a])=>a.length);
 for(let j=1;j<seq.length;j++) if(!(Math.max(...P(seq[j-1][1]))<Math.min(...P(seq[j][1])))) errs.push("가격 순서 오류("+seq[j-1][0]+"<"+seq[j][0]+"): "+t);
 return errs;
}
/* 한 줄 근거는 필수. 현금 100%와 휴회도 받는다. */
function basisErrors(s){
 const n=[...cleanBasis(s?.basis)].length;
 return !n?["basis 필요: 무엇을 보고 정했는지 한 줄 (200자까지)"]:n>MAX_BASIS?["basis는 200자까지 (지금 "+n+"자)"]:[];
}
/* 2회차부터 지금 계좌의 현금이 70%를 넘으면 휴회할 수 없고, 아무것도 안 내면 순위에서 빠진다(public.js).
   현금 비중은 현금 ÷ (현금 + 보유)로 보고, 보유는 산 값과 지금 값 가운데 큰 쪽을 쓴다. 산 값을 함께 보아 주가가 내려서 70%를 넘은 것은 어긴 것으로 보지 않는다.
   지금 값을 함께 보아, 오른 종목을 목표 비중까지 줄여 산 값이 작아진 계좌를 어긴 것으로 보지 않는다. 비용과 수량 내림 때문에 0.1%p 는 봐준다. */
export const MIN_ROUND=2, tooMuchCash=(cash,cost,value=0)=>cash/(cash+Math.max(cost,value))>0.701;
/* 거래정지 종목에 적을 수 있는 가장 큰 비중: 지금 비중을 화면에 보이는 소수 둘째 자리에서 올린 값 */
export const haltTop=w=>Math.ceil((w||0)*100-1e-6)/100;
/* 최소 투자: 체결일에 실제로 들고 있을 몫만 센다. 종목마다 (목표 - 지정가로 기다리는 비중)과 이미 가진 몫(목표까지) 가운데 큰 쪽 */
export const firmWeight=(items,now)=>items.reduce((a,i)=>a+Math.max(i.weight-sum((i.orders||[]).filter(o=>o.kind==="limit_buy")),Math.min(now?.get(i.ticker)||0,i.weight)),0);
/* 휴회: {"skip":true,"basis":"휴회 사유"}. 포트폴리오를 그대로 두므로 비중 검사는 하지 않는다. ctx.cashHeavy: 지금 계좌의 현금이 70%를 넘는지 */
export const isSkip=s=>s?.skip===true;
export function validateSubmission(s,ctx){
 if(isSkip(s)) return [...(s.items!==undefined||s.cash!==undefined?["휴회 제출에는 cash 와 items 를 넣지 않기"]:[]),...(ctx.round>=MIN_ROUND&&ctx.cashHeavy?[MIN_ROUND+"회차부터는 현금이 70%를 넘으면 휴회할 수 없음. 30% 이상 투자하는 제출이 필요"]:[]),...basisErrors(s)];
 if(s?.skip!==undefined&&s.skip!==false) return ["skip 은 true 또는 false"];
 const errs=[]; const items=Array.isArray(s?.items)?s.items:null;
 if(!items) return ["items 필요"];
 if(!num(s.cash)||s.cash<0||s.cash>100) errs.push("cash는 0~100 숫자");
 const seen=new Set();
 for(const i of items){
  if(!i||typeof i.ticker!=="string") {errs.push("종목 코드 필요"); continue}
  if(seen.has(i.ticker)) errs.push("같은 종목 중복: "+i.ticker);
  seen.add(i.ticker);
  if(!ctx.universe.has(i.ticker)) errs.push("명단 밖 종목: "+i.ticker);
  if(!num(i.weight)||i.weight<=0) errs.push("weight는 0보다 큰 숫자: "+i.ticker);
  else if(i.weight>50) errs.push("종목당 50% 초과: "+i.ticker);
  const isNew=!ctx.prevHoldings.has(i.ticker);
  const prevW=ctx.prevWeights?.get(i.ticker);
  /* 거래정지 종목은 체결일에 사고팔 수 없다. 가진 것은 지금 비중까지만 적을 수 있고, 지금 비중 그대로 적을 수 있게 최소 변경 1%p 는 보지 않는다. */
  const stop=!isNew&&!!ctx.halted?.has(i.ticker), top=stop?haltTop(ctx.nowWeights?.get(i.ticker)):0;
  if(!isNew&&!stop&&prevW!==undefined&&num(i.weight)){
   const diff=Math.abs(i.weight-prevW);
   if(diff>0.0001&&diff<1) errs.push("최소 변경 1%p: "+i.ticker);
  }
  if(isNew&&num(i.weight)&&i.weight<3) errs.push("신규 편입 최소 3%: "+i.ticker);
  if(isNew&&ctx.blocked.has(i.ticker)) errs.push("신규 편입 금지("+ctx.blocked.get(i.ticker)+"): "+i.ticker);
  if(stop&&num(i.weight)&&i.weight>top+1e-9) errs.push("거래정지 종목은 비중을 늘릴 수 없음(지금 "+top+"%까지): "+i.ticker);
  errs.push(...orderErrors(i));
  if(i.entry_type!==undefined&&!["돌파","눌림","역추세","기타"].includes(i.entry_type)) errs.push("entry_type 값 오류: "+i.ticker);
  for(const k of ["exit_plan","weight_reason"]) if(i[k]!==undefined&&(typeof i[k]!=="string"||i[k].length>200)) errs.push(k+"는 한 줄 문자열: "+i.ticker);
 }
 if(items.length>10) errs.push("보유 최대 10개 초과");
 const total=items.reduce((a,i)=>a+(num(i?.weight)?i.weight:0),0)+(num(s.cash)?s.cash:0);
 if(!errs.length&&Math.abs(total-100)>0.001) errs.push("비중 합계 100% 아님");
 // 현금 상한·종목 수 검사는 제출 때만. 주 중 손절로 현금이 늘어나는 건 허용.
 // 현금 상한: 1회차 0~100%, 2회차부터 0~70%(최소 30% 투자, 최소 1종목)
 if(ctx.round>=MIN_ROUND&&(s.cash>70||items.length<1)) errs.push(MIN_ROUND+"회차부터 현금 70% 이하, 최소 1종목");
 /* 닿지 않을 지정가만 걸어 최소 투자를 피하지 못하게 */
 if(!errs.length&&ctx.round>=MIN_ROUND){const f=Math.round(firmWeight(items,ctx.nowWeights)*100)/100;if(f<30) errs.push(MIN_ROUND+"회차부터 지정가로 기다리는 비중을 빼고 30% 이상 투자 필요 (지금 "+f+"%)");}
 return [...errs,...basisErrors(s)];
}
