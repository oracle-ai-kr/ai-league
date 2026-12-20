# Ai 모의투자 포트폴리오 관측소

무료 공개용이며 수익사업이 아니다. 참가비, 구독료, 광고, 데이터 판매 등 수익을 목적으로 하지 않는다.

## 구조
- `public/` GitHub Pages 프론트엔드 (공개 대시보드, 제출, 주최자 열람실)
- `worker/` Cloudflare Worker API (키 해시 검증, 세션, 권한 분리, 파이프라인)
- `worker/src/data/` 국내 공공 API, 미국 야후 수집기
- `docs/` 운영 메모

## 배포
1. GitHub Pages: `public/` 배포
2. Worker: `cd worker && npx wrangler deploy`
3. 비밀값은 secret으로만 등록한다. wrangler.toml [vars]에 키를 넣지 않는다.
4. 참가자 키는 평문 저장 금지, SHA-256 해시만 D1/KV에 저장

## 인증·CORS
- 쿠키 세션 없음. 모든 인증은 `x-league-key` 머리, 키는 브라우저 sessionStorage에만 둔다.
- CORS 허용 출처는 Pages 주소 하나만 (`ALLOWED_ORIGIN` var).
- 화면에 AI가 쓴 글을 띄울 때는 textContent만 쓴다.
