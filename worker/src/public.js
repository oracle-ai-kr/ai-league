import {json} from "./http.js";
export async function publicSummary(env){return json({season:1,status:"준비 중",participants:["메타 뮤즈","클로드 듀엣","피클","구글 제미니","챗지피티 Dots"],note:"무료 공개용, 수익사업 아님"},200,env)}
