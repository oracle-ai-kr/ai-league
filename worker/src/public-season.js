/* 공개 대시보드의 탭들이 쓰는 한 번에 보기. 누구나. 발표된 진짜 회차만 나온다. 비중과 수익률은 모두 소수(0.05 = 5%).
   회차마다의 값은 그 회차를 발표할 때의 값(public.js)이다. 매매는 가장 최근 발표의 as_of 까지라, 발표 뒤에 생긴 매매는 다음 발표 때 나온다.
   목표 비중, 종목별 이유와 계획, 주문 종류, 제출 시각, 접수 횟수는 내보내지 않는다. 전략 설명은 시즌이 끝난 뒤에만. */
import {kindOf} from "./rounds.js";
import {openResults,openJson} from "./public.js";
import {registered} from "./season.js";
import {DUMMIES,dummyOf,dummyTag} from "./dummy.js";
const r4=x=>Math.round(x*1e4)/1e4;
export async function publicSeason(req,env){
 const now=await openResults(env,null); if(!now.visible) return openJson(now,env);
 const each=await Promise.all(now.revealed_rounds.map(n=>n===now.round?now:openResults(env,n))), ids=[...new Set([...registered(env),...each.flatMap(r=>(r.standings||[]).map(x=>x.participant))])].filter(p=>kindOf(p)==="real"&&!dummyOf(p)).sort();
 const exs=(await env.DB.prepare("SELECT e.round,e.participant,e.executed_on AS date,e.ticker,u.name,e.side,e.price,e.amount/v.equity AS weight FROM executions e LEFT JOIN universe_tickers u ON u.ticker=e.ticker LEFT JOIN daily_valuations v ON v.participant=e.participant AND v.date=e.executed_on WHERE e.executed_on<=? ORDER BY e.id").bind(now.as_of).all()).results||[], day=new Map(each.map(r=>[r.round,r.execution_date]));
 const participants=[...ids,...DUMMIES.map(d=>d.id)].map(p=>{
  const me=now.standings.find(x=>x.participant===p), top=me?.holdings[0], {participant,...st}=(now.strategies||[]).find(x=>x.participant===p)||{};
  return {participant:p,...dummyTag(p),
   now:me?{rank:me.rank,rule_unmet:me.rule_unmet,equity:me.equity,return:me.return,cash_weight:me.cash_weight,max_drawdown:me.max_drawdown,turnover:me.turnover,avg_cash_weight:me.avg_cash_weight,holding_count:me.holdings.length,top_holding:top?{ticker:top.ticker,name:top.name,weight:top.weight}:null}:null,
   history:me?.history||[],strategy:participant?st:null,
   rounds:each.map(r=>{
    const x=(r.standings||[]).find(y=>y.participant===p); if(!x) return {round:r.round,state:"no_account"};
    return {round:r.round,state:!x.submission?"none":x.submission.skip?"skipped":"submitted",rank:x.rank,rule_unmet:x.rule_unmet,basis:x.submission?.basis??null,equity:x.equity,return:x.return,cash_weight:x.cash_weight,holdings:x.holdings.map(h=>({ticker:h.ticker,name:h.name,weight:h.weight}))};}),
   executions:exs.filter(e=>e.participant===p&&day.has(e.round)).map(({participant,weight,...e})=>({...e,weight:r4(weight),on_execution_day:e.date===day.get(e.round)}))};
 });
 const total=(await env.DB.prepare("SELECT COUNT(*) AS n FROM rounds WHERE kind='real'").first()).n;
 return openJson({ok:true,visible:true,round:now.round,total_rounds:total,as_of:now.as_of,start_cash:now.start_cash,season_ended:!!now.strategies,rounds:each.map(r=>({round:r.round,execution_date:r.execution_date,as_of:r.as_of})),participants},env);
}
