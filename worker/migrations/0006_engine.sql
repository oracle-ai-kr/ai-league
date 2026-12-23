/* 0006: 조건 주문, 체결, 연습 회차용. 새 표 둘과 기존 표에 칸 셋. 한 번만 실행한다. */
ALTER TABLE rounds ADD COLUMN kind TEXT NOT NULL DEFAULT 'real';
ALTER TABLE holdings ADD COLUMN avg_price REAL;
ALTER TABLE executions ADD COLUMN fee REAL;
/* submission_orders: 조건 주문 한 줄에 하나. price 는 제출한 가격, price_now 는 분할 조정 뒤 지금 주문 가격, budget 은 지정가 매수에 묶어 둔 돈. status 는 waiting(체결일 전), active(살아 있음), filled(체결), cancelled(취소), expired(기간 끝) */
CREATE TABLE IF NOT EXISTS submission_orders (
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  ticker TEXT NOT NULL,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  price REAL NOT NULL,
  weight REAL NOT NULL,
  price_now REAL NOT NULL,
  budget REAL,
  status TEXT NOT NULL DEFAULT 'waiting',
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (submission_id, ticker, seq)
);
/* holding_adjustments: 분할과 병합으로 보유 수량이 바뀐 기록. price_before 와 price_after 는 평균단가 */
CREATE TABLE IF NOT EXISTS holding_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  participant TEXT NOT NULL,
  ticker TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  ratio REAL NOT NULL,
  qty_before REAL NOT NULL,
  qty_after REAL NOT NULL,
  price_before REAL,
  price_after REAL,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (participant, ticker, date)
);
