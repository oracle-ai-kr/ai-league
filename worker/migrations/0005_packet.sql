/* 0005: 참가 자료용 새 표 둘. 기존 표는 건드리지 않는다. */
/* round_snapshots: 회차 자료 고정. summary 는 고정한 요약표, events 는 그때의 가격 조정 목록. sha256 은 회차, 시장, 기준 날짜, 종목 수, summary, events 로 셈한다. */
CREATE TABLE IF NOT EXISTS round_snapshots (
  round INTEGER NOT NULL,
  market TEXT NOT NULL,
  as_of TEXT NOT NULL,
  ticker_count INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  summary TEXT NOT NULL,
  events TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round, market)
);
/* bar_views: 참가자가 그 회차에 상세 봉을 본 새 종목. 회차마다 20종목까지. 보유 종목은 적지 않는다. */
CREATE TABLE IF NOT EXISTS bar_views (
  round INTEGER NOT NULL,
  participant TEXT NOT NULL,
  ticker TEXT NOT NULL,
  first_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (round, participant, ticker)
);
