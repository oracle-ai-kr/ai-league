/* 0002: 참가자별 현금 잔고, 날마다의 평가액, 받아온 일봉 원본. 기존 표는 건드리지 않는다. */
CREATE TABLE IF NOT EXISTS cash_balances (
  participant TEXT PRIMARY KEY,
  cash REAL NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS daily_valuations (
  participant TEXT NOT NULL,
  date TEXT NOT NULL,
  equity REAL NOT NULL,
  cash REAL,
  PRIMARY KEY (participant, date)
);
CREATE TABLE IF NOT EXISTS daily_candles_raw (
  ticker TEXT NOT NULL,
  date TEXT NOT NULL,
  open REAL,
  high REAL,
  low REAL,
  close REAL,
  volume REAL,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (ticker, date, source)
);
