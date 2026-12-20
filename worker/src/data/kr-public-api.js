// 금융위원회 주식시세정보 공공 API (공공누리 제1유형, 출처표시)
// 하루 1번 갱신, 기준일 다음 영업일 13시 뒤 공개 → 패킷은 화~목 오후 생성
// TODO: 서비스키 secret, 종목별 시가·고가·저가·종가·거래량 수집, 스냅샷 동결
// 구축 초기 테스트: 최근 액면분할 종목으로 수정주가 여부 확인
export async function fetchKrDaily(env,date){throw new Error("not implemented")}
