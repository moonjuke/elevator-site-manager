// 임시 확인용(병합 전 지움): 자체점검 결과의 전산등록일자(registDt) 형식만 본다. 값·번호는 찍지 않는다.
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const cfg = (await db.doc("settings/app").get()).data() || {};
const KEY = cfg.key, NOS = [...new Set((cfg.nos || []).map(String))];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shape = v => v === undefined ? "(없음)" : v === null ? "(null)" : typeof v + ":" + String(v).replace(/\d/g, "9");
async function call(params) {
  const q = new URLSearchParams({ serviceKey: KEY, _type: "json", ...params });
  for (let i = 0; i < 4; i++) {
    try {
      await sleep(250);
      const t = await (await fetch(`https://apis.data.go.kr/B553664/ElevatorSelfCheckService/getSelfCheckList?${q}`)).text();
      const b = JSON.parse(t).response?.body || {}; const it = b.items?.item ?? b.item ?? [];
      return Array.isArray(it) ? it : [it];
    } catch (e) { await sleep(1500); }
  }
  return [];
}
const d8 = v => String(v ?? "").replace(/\D/g, "").slice(0, 8);
const toDay = s => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) / 864e5;
for (const ym of ["202611", "202612"]) {
  const shapes = {}, gaps = [], regDays = new Set(); let got = 0, rowsSame = 0, rowsDiff = 0;
  for (const no of NOS.slice(0, 40)) {
    const rows = await call({ pageNo: 1, numOfRows: 5, yyyymm: ym, elevator_no: no });
    const r = rows.find(x => x.selchkBeginDate); if (!r) continue; got++;
    for (const k of ["selchkBeginDate", "selChkStDt", "selChkEnDt", "registDt", "cnfirmDt"]) { const s = k + " " + shape(r[k]); shapes[s] = (shapes[s] || 0) + 1; }
    const set = new Set(rows.map(x => String(x.registDt))); set.size === 1 ? rowsSame++ : rowsDiff++;
    const a = d8(r.selchkBeginDate), g = d8(r.registDt);
    if (a.length === 8 && g.length === 8) { gaps.push(toDay(g) - toDay(a)); regDays.add(g); }
  }
  gaps.sort((x, y) => x - y);
  console.log(`== ${ym}: 점검 기록 ${got}대 (40대 중)`);
  Object.entries(shapes).sort().forEach(([s, n]) => console.log("  ", s, "x" + n));
  console.log("   같은 점검의 항목 줄마다 registDt 같음:", rowsSame, "다름:", rowsDiff);
  console.log("   registDt 서로 다른 날짜 수:", regDays.size, " 점검일→등록일 차이(일) 최소/중간/최대:", gaps[0], gaps[gaps.length >> 1], gaps[gaps.length - 1], " 음수:", gaps.filter(x => x < 0).length);
}
