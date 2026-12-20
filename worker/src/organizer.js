import {json} from "./http.js";
// 체결가 확정 뒤에만 제출 내용 반환. 그 전에는 자동 검사 결과만.
export async function organizerView(env){return json({visible:false,reason:"체결가 확정 전"},200,env)}
