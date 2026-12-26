/* 9번: 주최자가 직접 한 매매 기록. 주최자 주소(/api/organizer/my-trades)에서만 읽고 쓴다. 대회의 순위, 체결, 공개 화면에는 쓰지 않는다. */
/* date 는 매매한 날(2027-01-18 꼴), side 는 buy 또는 sell, price 는 실제 산(판) 가격(원), quantity 와 memo 는 비워 둘 수 있다. */
CREATE TABLE IF NOT EXISTS my_trades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  ticker TEXT NOT NULL,
  side TEXT NOT NULL,
  price REAL NOT NULL,
  quantity REAL,
  memo TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
