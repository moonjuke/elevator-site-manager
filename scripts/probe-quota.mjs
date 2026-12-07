// 임시: 일일 한도 초과 때 포털이 주는 응답(상태 코드·머리·본문) 확인. PR 전에 지움
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const cfg = (await admin.firestore().doc("settings/app").get()).data() || {};
const KEY = cfg.key, no = String((cfg.nos || [])[0] || "");
console.log("KST now", new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16));
for (const [path, p] of [["ElevatorSelfCheckService/getSelfCheckList", { pageNo: 1, numOfRows: 1, yyyymm: "202612", elevator_no: no }],
                         ["ElevatorInformationService/getElevatorViewM", { elevator_no: no }],
                         ["ElevatorInformationService/getElvtrInspctInqireM", { pageNo: 1, numOfRows: 1, elevator_no: no }],
                         ["ElevatorRecptnService/getRecptnV1", { pageNo: 1, numOfRows: 1, elevator_no: no }],
                         ["ElevatorSafeMngrService/getSafeMngrList", { pageNo: 1, numOfRows: 1, elevator_no: no }]]) {
  const q = new URLSearchParams({ serviceKey: KEY, _type: "json", ...p });
  const res = await fetch(`https://apis.data.go.kr/B553664/${path}?${q}`, { headers: { Origin: "https://moonjuke.github.io" } });
  const text = await res.text();
  const h = k => res.headers.get(k);
  console.log("==", path, "status", res.status, "remaining", h("x-ratelimit-remaining"), "/", h("x-ratelimit-limit"),
    "| acao", h("access-control-allow-origin"), "| expose", h("access-control-expose-headers"));
  console.log("  body1", text.replace(/\s+/g, " ").slice(0, 160).split(KEY).join("K").replace(/[{}]/g, "|"));
}
