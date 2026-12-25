/* 8번: 휴회 표시 칸 하나와 회차별 신규 편입 금지 명단 표 하나. 있던 줄은 휴회 아님(0)으로 남는다. 한 번만 실행한다. */
ALTER TABLE submissions ADD COLUMN skip INTEGER NOT NULL DEFAULT 0;

/* round_flags: 회차 자료가 열리기 전에 받은 관리종목(managed)과 상장폐지 예고(delisting). 그 회차에만 쓴다. 줄이 없으면 막는 종목도 없다. */
CREATE TABLE IF NOT EXISTS round_flags (
  round INTEGER NOT NULL,
  ticker TEXT NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL,
  checked_on TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round, ticker)
);
