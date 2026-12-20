1. 공공 API 키 발급, 분할 종목 수정주가 테스트
2. D1 스키마: participants, rounds, submissions, portfolios, holdings, trades, prices, audit_logs
   - prices는 (날짜, 종목)마다 한 번만 저장, 스냅샷은 날짜 범위+해시
3. 키 발급(crypto 난수 32바이트, 해시만 secret 등록)과 제출 테스트(5명)
4. 패킷 생성과 스냅샷 동결
5. 체결·평가·발표 자동화
6. 최종검토 후 공유, 후보 한 명씩 초청
