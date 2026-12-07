// 임시: 일일 한도 초과 때 포털이 주는 응답(상태 코드·머리·본문) 확인. PR 전에 지움
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const cfg = (await admin.firestore().doc("settings/app").get()).data() || {};
const KEY = cfg.key, no = String((cfg.nos || [])[0] || "");
for (const [path, p] of [["ElevatorSelfCheckService/getSelfCheckList", { pageNo: 1, numOfRows: 1, yyyymm: "202612", elevator_no: no }],
                         ["ElevatorInformationService/getElevatorViewM", { elevator_no: no }]]) {
  const q = new URLSearchParams({ serviceKey: KEY, _type: "json", ...p });
  const res = await fetch(`https://apis.data.go.kr/B553664/${path}?${q}`);
  const text = await res.text();
  console.log("==", path, "status", res.status);
  for (const [k, v] of res.headers) if (!/cookie/i.test(k)) console.log("  hdr", k, v);
  console.log("  body", text.slice(0, 500).split(KEY).join("***"));
}
