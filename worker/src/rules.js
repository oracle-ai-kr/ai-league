// 회차·마감·신규 여부는 서버가 정한다. 클라이언트 body 값을 믿지 않는다.
// ctx: {round, universe:Set(451개 명단), blocked:Set, prevHoldings:Set, prevWeights:Map}
export function validateSubmission(s,ctx){
 const errs=[]; const items=Array.isArray(s?.items)?s.items:null;
 if(!items) return ["items 필요"];
 if(!Number.isFinite(s.cash)||s.cash<0||s.cash>100) errs.push("cash는 0~100 숫자");
 const seen=new Set();
 for(const i of items){
  if(!i||typeof i.ticker!=="string") {errs.push("종목 코드 필요"); continue}
  if(seen.has(i.ticker)) errs.push("같은 종목 중복: "+i.ticker);
  seen.add(i.ticker);
  if(!ctx.universe.has(i.ticker)) errs.push("명단 밖 종목: "+i.ticker);
  if(!Number.isFinite(i.weight)||i.weight<=0) errs.push("weight는 0보다 큰 숫자: "+i.ticker);
  else if(i.weight>50) errs.push("종목당 50% 초과: "+i.ticker);
  const isNew=!ctx.prevHoldings.has(i.ticker);
  const prevW=ctx.prevWeights?.get(i.ticker);
  if(!isNew&&prevW!==undefined&&Number.isFinite(i.weight)){
   const diff=Math.abs(i.weight-prevW);
   if(diff>0.0001&&diff<1) errs.push("최소 변경 1%p: "+i.ticker);
  }
  if(isNew&&Number.isFinite(i.weight)&&i.weight<3) errs.push("신규 편입 최소 3%: "+i.ticker);
  if(isNew&&ctx.blocked.has(i.ticker)) errs.push("예고·정지 종목 신규 편입 금지: "+i.ticker);
  for(const k of ["limit_buy","stop","target"]){
   const v=i[k]; if(v!==undefined&&v!==null&&(!Number.isFinite(v)||v<=0)) errs.push(k+"는 양수 또는 null: "+i.ticker);
  }
  // 가격 순서: 0 < 손절가 < 지정가 < 목표가 (없는 칸은 빼고)
  const seq=[["stop",i.stop],["limit_buy",i.limit_buy],["target",i.target]].filter(([,v])=>v!==undefined&&v!==null&&Number.isFinite(v));
  for(let j=1;j<seq.length;j++) if(!(seq[j-1][1]<seq[j][1])) errs.push("가격 순서 오류("+seq[j-1][0]+"<"+seq[j][0]+"): "+i.ticker);
  if(i.entry_type!==undefined&&!["돌파","눌림","역추세","기타"].includes(i.entry_type)) errs.push("entry_type 값 오류: "+i.ticker);
  for(const k of ["exit_plan","weight_reason"]) if(i[k]!==undefined&&(typeof i[k]!=="string"||i[k].length>200)) errs.push(k+"는 한 줄 문자열: "+i.ticker);
 }
 if(items.length>10) errs.push("보유 최대 10개 초과");
 const total=items.reduce((a,i)=>a+(Number.isFinite(i?.weight)?i.weight:0),0)+(Number.isFinite(s.cash)?s.cash:0);
 if(!errs.length&&Math.abs(total-100)>0.001) errs.push("비중 합계 100% 아님");
 // 현금 상한·종목 수 검사는 제출 때만. 주 중 손절로 현금이 늘어나는 건 허용.
 // 현금 상한 확정값: 0~70%, 현금 100%는 2회차까지만, 3회차 이후 최소 30% 투자·최소 1종목
 if(ctx.round>=3&&(s.cash>70||items.length<1)) errs.push("3회차 이후 현금 70% 이하, 최소 1종목");
 if(ctx.round>2&&s.cash>=100) errs.push("현금 100%는 2회차까지");
 return errs;
}
