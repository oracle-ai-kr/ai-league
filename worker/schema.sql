/* ai-league D1 schema. Dashboard Console에 통째로 붙여 넣어 실행한다. 콘솔 입력칸이 한 줄이라 줄바꿈이 사라져도 이 주석이 뒤를 먹지 않게 블록 주석으로 씀. */
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS rounds (
  round INTEGER PRIMARY KEY,
  submit_deadline TEXT,
  execution_date TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS universe_tickers (
  ticker TEXT PRIMARY KEY,
  market TEXT NOT NULL,
  name TEXT,
  blocked INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  round INTEGER NOT NULL REFERENCES rounds(round),
  participant TEXT NOT NULL,
  cash REAL NOT NULL,
  content_hash TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  is_final INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_submissions_round_participant
  ON submissions(round, participant, received_at);

CREATE TABLE IF NOT EXISTS submission_items (
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  ticker TEXT NOT NULL,
  weight REAL NOT NULL,
  limit_buy REAL,
  stop REAL,
  target REAL,
  entry_type TEXT,
  exit_plan TEXT,
  weight_reason TEXT,
  PRIMARY KEY (submission_id, ticker)
);

CREATE TABLE IF NOT EXISTS strategy_declarations (
  participant TEXT PRIMARY KEY,
  entry TEXT NOT NULL,
  exit TEXT NOT NULL,
  weight TEXT NOT NULL,
  cash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS holdings (
  participant TEXT NOT NULL,
  ticker TEXT NOT NULL,
  quantity REAL NOT NULL,
  updated_round INTEGER,
  PRIMARY KEY (participant, ticker)
);

CREATE TABLE IF NOT EXISTS executions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round INTEGER,
  participant TEXT NOT NULL,
  ticker TEXT NOT NULL,
  side TEXT NOT NULL,
  kind TEXT NOT NULL,
  price REAL NOT NULL,
  quantity REAL,
  amount REAL,
  executed_on TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_executions_participant
  ON executions(participant, executed_on);

CREATE TABLE IF NOT EXISTS entry_positions (
  execution_id INTEGER PRIMARY KEY REFERENCES executions(id),
  ma20_dist REAL,
  ma60_dist REAL,
  ma200_dist REAL,
  from_52w_high REAL,
  rise_20d REAL,
  volume_multiple REAL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
