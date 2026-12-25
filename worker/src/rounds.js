/* 진짜 회차와 연습 회차 가르기. 연습 회차는 901번부터, 연습 참가자는 이름이 test- 로 시작한다.
   서로의 회차에는 들어갈 수 없고, 901은 1회차와 같은 규칙으로 본다. */
export const kindOf=id=>String(id).startsWith("test-")?"test":"real";
export const kindOfRound=n=>n>=901?"test":"real";
export const ruleRound=(round,kind)=>kind==="test"?round-900:round;
export const openRound=(env,kind)=>env.DB.prepare("SELECT round,submit_deadline FROM rounds WHERE status='open' AND kind=? ORDER BY round LIMIT 1").bind(kind).first();
/* 시각에 시간대가 붙은 값만 읽는다(UTC Z 또는 +09:00 꼴). 없으면 NaN */
export const zoned=s=>/(Z|[+-]\d{2}:?\d{2})$/i.test(String(s||"").trim())?Date.parse(String(s).trim()):NaN;
export const kstDate=ms=>new Date(ms+9*3600e3).toISOString().slice(0,10);
/* 그 날이 든 주의 금요일(금요일이면 그날) */
export const fridayOf=d=>{const t=Date.parse(d+"T00:00:00Z");return new Date(t+(12-new Date(t).getUTCDay())%7*864e5).toISOString().slice(0,10)};
