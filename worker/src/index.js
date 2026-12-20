import {route} from "./router.js";
export default {async fetch(req,env){return route(req,env)}};
