// 회차·마감·신규 여부는 서버가 정한다. 클라이언트 body 값을 믿지 않는다.
// ctx: {round, universe:Set(국내 명단), blocked:Set, prevHoldings:Set, prevWeights:Map}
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
export function validateSubmission(s,ctx){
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
  if(!isNew&&prevW!==undefined&&num(i.weight)){
   const diff=Math.abs(i.weight-prevW);
   if(diff>0.0001&&diff<1) errs.push("최소 변경 1%p: "+i.ticker);
  }
  if(isNew&&num(i.weight)&&i.weight<3) errs.push("신규 편입 최소 3%: "+i.ticker);
  if(isNew&&ctx.blocked.has(i.ticker)) errs.push("예고·정지 종목 신규 편입 금지: "+i.ticker);
  errs.push(...orderErrors(i));
  if(i.entry_type!==undefined&&!["돌파","눌림","역추세","기타"].includes(i.entry_type)) errs.push("entry_type 값 오류: "+i.ticker);
  for(const k of ["exit_plan","weight_reason"]) if(i[k]!==undefined&&(typeof i[k]!=="string"||i[k].length>200)) errs.push(k+"는 한 줄 문자열: "+i.ticker);
 }
 if(items.length>10) errs.push("보유 최대 10개 초과");
 const total=items.reduce((a,i)=>a+(num(i?.weight)?i.weight:0),0)+(num(s.cash)?s.cash:0);
 if(!errs.length&&Math.abs(total-100)>0.001) errs.push("비중 합계 100% 아님");
 // 현금 상한·종목 수 검사는 제출 때만. 주 중 손절로 현금이 늘어나는 건 허용.
 // 현금 상한 확정값: 0~70%, 현금 100%는 2회차까지만, 3회차 이후 최소 30% 투자·최소 1종목
 if(ctx.round>=3&&(s.cash>70||items.length<1)) errs.push("3회차 이후 현금 70% 이하, 최소 1종목");
 if(ctx.round>2&&s.cash>=100) errs.push("현금 100%는 2회차까지");
 // 한 줄 근거는 필수. 현금 100%여도 받는다.
 const basis=[...cleanBasis(s.basis)].length;
 if(!basis) errs.push("basis 필요: 무엇을 보고 정했는지 한 줄 (200자까지)");
 else if(basis>MAX_BASIS) errs.push("basis는 200자까지 (지금 "+basis+"자)");
 return errs;
}
