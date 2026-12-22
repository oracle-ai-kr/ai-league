/* 0004: 국내 일봉 수집용 새 표 둘. 기존 표는 건드리지 않는다. */
/* collect_jobs: 종목마다 수집 상태. status 는 pending(기다림), running(받는 중), done(끝), error(사람 확인). ticker 가 *daily 인 줄은 날마다 갱신 스위치로 status 가 on 일 때만 돈다. */
CREATE TABLE IF NOT EXISTS collect_jobs (
  ticker TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending',
  tries INTEGER NOT NULL DEFAULT 0,
  total INTEGER,
  saved INTEGER,
  oldest TEXT,
  newest TEXT,
  last_close REAL,
  last_shares REAL,
  msg TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
/* price_events: 기준가가 전날 종가와 다른 날. status 는 auto(상장주식수 비율도 맞음, ratio 로 자동 조정), review(사람 확인), confirmed, ignored(사람이 정함). ratio 는 주식 수가 몇 배가 됐는지. 5대1 분할이면 5 */
CREATE TABLE IF NOT EXISTS price_events (
  ticker TEXT NOT NULL,
  date TEXT NOT NULL,
  prev_close REAL NOT NULL,
  base_price REAL NOT NULL,
  prev_shares REAL,
  shares REAL,
  ratio REAL,
  status TEXT NOT NULL,
  note TEXT,
  source TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (ticker, date, source)
);
