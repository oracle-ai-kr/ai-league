/* 7번: 제출 한 건에 한 줄 근거(무엇을 보고 정했는지, 200자까지). 있던 줄은 빈 값으로 남는다. 한 번만 실행한다. */
ALTER TABLE submissions ADD COLUMN basis TEXT;
