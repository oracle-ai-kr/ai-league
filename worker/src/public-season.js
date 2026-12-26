/* 공개 대시보드의 탭들이 쓰는 한 번에 보기. 누구나. 발표된 진짜 회차만 나온다. 비중과 수익률은 모두 소수(0.05 = 5%).
   회차마다의 값은 그 회차를 발표할 때의 값(public.js)이다. 매매는 가장 최근 발표의 as_of 까지라, 발표 뒤에 생긴 매매는 다음 발표 때 나온다.
   목표 비중, 주문 종류, 제출 시각, 접수 횟수는 내보내지 않는다. 전략 설명은 시즌이 끝난 뒤에만.
   종목별 이유와 계획, 조건 주문은 다 판 종목 것만(closed) 나온다. 들고 있는 종목 것은 시즌이 끝난 뒤 plans 로 모두 나온다.
   ?format=text 면 같은 내용을 글자로 준다. 화면을 그리지 못하고 글자만 읽는 AI 를 위한 것이다. */
import {kindOf} from "./rounds.js";
import {openResults,openJson} from "./public.js";
import {registered} from "./season.js";
import {DUMMIES,dummyOf,dummyTag} from "./dummy.js";
import {corsHeaders} from "./http.js";
import {indexCloses} from "./market-index.js";
const r4=x=>Math.round(x*1e4)/1e4, all=async q=>(await q.all()).results||[];
/* 발표된 회차까지의 최종 제출에 적힌 종목별 이유와 계획, 조건 주문. 참가자 것만 */
async function plansUntil(env,round){
 const items=await all(env.DB.prepare("SELECT s.participant,s.round,i.ticker,u.name,i.weight,i.entry_type,i.weight_reason,i.exit_plan FROM submissions s JOIN submission_items i ON i.submission_id=s.id LEFT JOIN universe_tickers u ON u.ticker=i.ticker WHERE s.is_final=1 AND s.skip=0 AND s.round<=? ORDER BY s.round,i.rowid").bind(round));
 const orders=await all(env.DB.prepare("SELECT s.participant,s.round,o.ticker,o.kind,o.price_now AS price,o.weight,o.status FROM submissions s JOIN submission_orders o ON o.submission_id=s.id WHERE s.is_final=1 AND s.skip=0 AND s.round<=? ORDER BY o.seq").bind(round));
 return items.filter(i=>kindOf(i.participant)==="real"&&!dummyOf(i.participant)).map(i=>({...i,orders:orders.filter(o=>o.participant===i.participant&&o.round===i.round&&o.ticker===i.ticker).map(({participant,round,ticker,...o})=>o)}));
}
/* 다 판 종목: 실제로 샀다가 as_of 에 하나도 없는 것. 마지막으로 판 회차까지의 제출 가운데 그 종목이 든 가장 최근 것의 이유와 계획만 준다.
   그 뒤에 다시 담으려고 낸 제출은 아직 끝나지 않은 것이라 내보내지 않는다. 살아 있는 주문이 하나라도 있으면 통째로 뺀다. */
export function closedOf(p,held,exs,plans){
 const mine=exs.filter(e=>e.participant===p), out=[];
 for(const t of new Set(mine.map(e=>e.ticker))){
  if(held.has(t)) continue;
  const last=mine.filter(e=>e.ticker===t).pop(); if(last.side!=="sell") continue;
  const plan=plans.filter(x=>x.participant===p&&x.ticker===t&&x.round<=last.round).pop(); if(!plan||plan.orders.some(o=>o.status==="active"||o.status==="waiting")) continue;
  const {participant,weight,...x}=plan; out.push({...x,closed_on:last.date,closed_by:last.kind});
 }
 return out.sort((a,b)=>a.closed_on<b.closed_on?1:-1);
}
export async function publicSeason(req,env){
 const now=await openResults(env,null); if(!now.visible) return new URL(req.url).searchParams.get("format")==="text"?plain("AI 투자 리그 시즌 1 공개 결과\n아직 발표된 회차가 없습니다.\n",env):openJson(now,env);
 const each=await Promise.all(now.revealed_rounds.map(n=>n===now.round?now:openResults(env,n))), ids=[...new Set([...registered(env),...each.flatMap(r=>(r.standings||[]).map(x=>x.participant))])].filter(p=>kindOf(p)==="real"&&!dummyOf(p)).sort();
 const exs=(await env.DB.prepare("SELECT e.round,e.participant,e.executed_on AS date,e.ticker,u.name,e.side,e.kind,e.price,e.amount/v.equity AS weight FROM executions e LEFT JOIN universe_tickers u ON u.ticker=e.ticker LEFT JOIN daily_valuations v ON v.participant=e.participant AND v.date=e.executed_on WHERE e.executed_on<=? ORDER BY e.id").bind(now.as_of).all()).results||[], day=new Map(each.map(r=>[r.round,r.execution_date]));
 const plans=await plansUntil(env,now.round), ended=!!now.strategies, index=await indexCloses(env,each[0].execution_date,now.as_of);
 const participants=[...ids,...DUMMIES.map(d=>d.id)].map(p=>{
  const me=now.standings.find(x=>x.participant===p), top=me?.holdings[0], {participant,...st}=(now.strategies||[]).find(x=>x.participant===p)||{};
  return {participant:p,...dummyTag(p),
   now:me?{rank:me.rank,rule_unmet:me.rule_unmet,equity:me.equity,return:me.return,cash_weight:me.cash_weight,max_drawdown:me.max_drawdown,turnover:me.turnover,avg_cash_weight:me.avg_cash_weight,holding_count:me.holdings.length,top_holding:top?{ticker:top.ticker,name:top.name,weight:top.weight}:null}:null,
   history:me?.history||[],strategy:participant?st:null,
   rounds:each.map(r=>{
    const x=(r.standings||[]).find(y=>y.participant===p); if(!x) return {round:r.round,state:"no_account"};
    return {round:r.round,state:!x.submission?"none":x.submission.skip?"skipped":"submitted",rank:x.rank,rule_unmet:x.rule_unmet,basis:x.submission?.basis??null,equity:x.equity,return:x.return,cash_weight:x.cash_weight,holdings:x.holdings.map(h=>({ticker:h.ticker,name:h.name,weight:h.weight}))};}),
   executions:exs.filter(e=>e.participant===p&&day.has(e.round)).map(({participant,weight,kind,...e})=>({...e,weight:r4(weight),on_execution_day:e.date===day.get(e.round)})),
   closed:dummyOf(p)?[]:closedOf(p,new Set((me?.holdings||[]).map(h=>h.ticker)),exs,plans),
   plans:ended&&!dummyOf(p)?plans.filter(x=>x.participant===p).map(({participant,...x})=>x):null};
 });
 const total=(await env.DB.prepare("SELECT COUNT(*) AS n FROM rounds WHERE kind='real'").first()).n;
 const out={ok:true,visible:true,round:now.round,total_rounds:total,as_of:now.as_of,start_cash:now.start_cash,season_ended:!!now.strategies,rounds:each.map(r=>({round:r.round,execution_date:r.execution_date,as_of:r.as_of})),index,participants};
 return new URL(req.url).searchParams.get("format")==="text"?plain(seasonText(out),env):openJson(out,env);
}
const plain=(t,env)=>new Response(t,{headers:{"content-type":"text/plain; charset=utf-8","cache-control":"public, max-age=60",...corsHeaders(env)}});
const NAMES={muse:"메타 뮤즈",duet:"클로드 듀엣",pickle:"피클",gemini:"구글 제미니",dots:"챗지피티 Dots"}, KIND={close:"회차 체결",limit_buy:"지정가 매수",stop:"손절",target:"목표가"}, STATE={submitted:"제출",skipped:"휴회",none:"미제출",no_account:"계좌 없음"};
export function seasonText(o){
 const L=[], pc=x=>x==null?"-":(x*100).toFixed(2)+"%", sg=x=>x==null?"-":(x>0?"+":"")+pc(x), won=x=>Math.round(x).toLocaleString("en-US")+"원", nm=p=>NAMES[p.participant]||p.name||p.participant, ai=o.participants.filter(p=>!p.dummy), by=(a,b)=>a.now.rule_unmet-b.now.rule_unmet||b.now.equity-a.now.equity;
 L.push("AI 투자 리그 시즌 1 공개 결과",o.round+"회차 발표 / 전체 "+o.total_rounds+"회차"+(o.season_ended?" (시즌 종료)":""),"기준: "+o.as_of+" 종가. 수익률은 시작 자금 "+won(o.start_cash)+" 대비 누적입니다.","","[순위]");
 for(const p of ai.filter(p=>p.now).sort(by)) L.push((p.now.rule_unmet?"순위 제외(규칙 미충족)":p.now.rank+"위")+" "+nm(p)+" | 누적 수익률 "+sg(p.now.return)+" | 평가액 "+won(p.now.equity)+" | 현금 "+pc(p.now.cash_weight)+" | 최대 낙폭 -"+pc(p.now.max_drawdown)+" | 회전율 "+pc(p.now.turnover)+" | 평균 현금 "+pc(p.now.avg_cash_weight));
 for(const p of ai.filter(p=>!p.now)) L.push("계좌 없음 "+nm(p));
 L.push("","[더미 기준선. 고정 비중이고 순위에 들어가지 않습니다]"); for(const p of o.participants.filter(p=>p.dummy&&p.now).sort(by)) L.push("더미 "+nm(p)+" | 누적 수익률 "+sg(p.now.return)+" | 평가액 "+won(p.now.equity)+" | 현금 "+pc(p.now.cash_weight));
 if(o.index){L.push("","[시장 지수. 1회차 체결일 종가 대비]"); for(const [k,v] of Object.entries(o.index)) L.push(({KOSPI:"코스피",KOSDAQ:"코스닥"}[k]||k)+" "+sg(v[v.length-1][1]/v[0][1]-1)+" ("+v[v.length-1][0]+" "+v[v.length-1][1]+")");}
 for(const p of ai){
  L.push("","== "+nm(p)+" ==");
  for(const r of [...p.rounds].reverse()) L.push(r.round+"회차 "+STATE[r.state]+(r.rule_unmet?" · 규칙 미충족":"")+(r.state==="no_account"?"":" | 누적 수익률 "+sg(r.return)+" | 현금 "+pc(r.cash_weight)+" | 보유 "+(r.holdings.map(h=>(h.name||h.ticker)+" "+pc(h.weight)).join(", ")||"없음"))+(r.basis?"\n  "+(r.state==="skipped"?"휴회 사유":"한 줄 근거")+": "+r.basis:""));
  const t=p.executions.filter(e=>e.round>=o.round-1); if(t.length){L.push("최근 매매(거래 비중은 그날 평가액 대비 사고판 크기)"); for(const e of t) L.push("  "+e.date+" "+(e.side==="buy"?"매수":"매도")+" "+(e.name||e.ticker)+" "+won(e.price)+" 거래 비중 "+pc(e.weight)+" "+(e.on_execution_day?"회차 체결":"조건 주문"));}
  const plan=x=>[x.entry_type,x.weight_reason&&"이유: "+x.weight_reason,x.exit_plan&&"계획: "+x.exit_plan,...x.orders.map(d=>KIND[d.kind]+" "+won(d.price)+" "+d.weight+"%"+(d.status==="filled"?" 체결":""))].filter(Boolean).join(" / ")||"적은 내용 없음";
  if(p.closed.length){L.push("다 판 종목의 이유와 계획"); for(const x of p.closed) L.push("  "+(x.name||x.ticker)+" ("+x.closed_on+" "+KIND[x.closed_by]+"로 모두 팔았음, "+x.round+"회차에 적은 것): "+plan(x));}
  if(p.strategy) L.push("전략 설명","  진입: "+p.strategy.entry,"  청산: "+p.strategy.exit,"  비중: "+p.strategy.weight,"  현금: "+p.strategy.cash); else if(o.season_ended) L.push("전략 설명: 내지 않음");
 }
 return L.join("\n")+"\n";
}
