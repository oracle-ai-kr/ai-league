// 액면분할·병합: 수량×비율, 평균단가÷비율, 과거 캔들도 같은 비율로 조정
export function applySplit(holding,ratio){return {...holding,quantity:holding.quantity*ratio,avgPrice:holding.avgPrice/ratio}}
export function adjustCandles(candles,ratio){return candles.map(c=>({...c,open:c.open/ratio,high:c.high/ratio,low:c.low/ratio,close:c.close/ratio,volume:c.volume*ratio}))}
