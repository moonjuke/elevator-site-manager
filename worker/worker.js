// Cloudflare Worker: 공공데이터포털 승강기 API 중계 서버
// - 인증키는 Worker 비밀값(SERVICE_KEY)에 보관하고 앱에는 내보내지 않는다.
// - 브라우저 CORS 제한을 피하기 위해 응답에 CORS 헤더를 붙인다.
// - 승강기 API 경로만 허용한다.
const ALLOWED = new Set([
  "/B553664/ElevatorInformationService/getElevatorViewM",
  "/B553664/ElevatorInformationService/getElevatorListM",
  "/B553664/ElevatorInformationService/getElvtrInspctInqireM",
  "/B553664/ElevatorSelfCheckService/getSelfCheckList",
]);

export default {
  async fetch(request, env) {
    const origin = env.ALLOWED_ORIGIN || "*";
    const cors = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    if (request.method !== "GET") return new Response("Method not allowed", { status: 405, headers: cors });

    const url = new URL(request.url);
    if (!ALLOWED.has(url.pathname)) return new Response("Not found", { status: 404, headers: cors });

    const target = new URL("https://apis.data.go.kr" + url.pathname);
    url.searchParams.forEach((v, k) => { if (k !== "serviceKey") target.searchParams.set(k, v); });
    target.searchParams.set("serviceKey", env.SERVICE_KEY);

    let res;
    for (let i = 0; i < 3; i++) {                        // 포털이 가끔 연결을 끊어서 재시도
      try { res = await fetch(target, { cf: { cacheTtl: 600 } }); break; }
      catch (e) { if (i === 2) return new Response("Upstream error", { status: 502, headers: cors }); }
    }
    const body = await res.text();
    return new Response(body, {
      status: res.status,
      headers: { ...cors, "Content-Type": res.headers.get("Content-Type") || "application/json; charset=utf-8" },
    });
  },
};
