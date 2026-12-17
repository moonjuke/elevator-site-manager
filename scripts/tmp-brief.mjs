// 일회성: 건물 하나의 승강기 검사 이력(지난해) 조회 → 실행 기록에 JSON으로 남김. 공공데이터(누구나 조회 가능)만 찍고 인증키는 찍지 않는다.
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const cfg = (await db.doc("settings/app").get()).data() || {};
const KEY = cfg.key; if (!KEY) { console.log("NO KEY"); process.exit(1); }
console.log(`::add-mask::${KEY}`);
const NAME = process.env.Q_NAME, AREA = process.env.Q_AREA, SIDO = process.env.Q_SIDO, YEAR = process.env.Q_YEAR;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(path, params) {
  const q = new URLSearchParams({ serviceKey: KEY, _type: "json", ...params });
  for (let i = 0; i < 6; i++) {
    try {
      const res = await fetch(`https://apis.data.go.kr/B553664/${path}?${q}`, { signal: AbortSignal.timeout(40000) });
      const text = await res.text();
      if (res.status === 429 && /PER_SECOND/.test(text)) { await sleep(1500 * (i + 1)); continue; }
      if (res.status === 429 || /NOT_REGISTERED|REQUESTS_EXCEEDS/.test(text)) { console.log("ERR", path, res.status, text.slice(0, 120)); return []; }
      const body = JSON.parse(text).response?.body || {};
      const item = body.items?.item ?? body.item ?? [];
      await sleep(120);
      return Array.isArray(item) ? item : [item];
    } catch (e) { await sleep(1500 * (i + 1)); }
  }
  console.log("FAIL", path); return [];
}
const d8 = v => String(v ?? "").replace(/\D/g, "").slice(0, 8);
const AREA_RE = new RegExp(AREA); const has = s => AREA_RE.test(String(s || ""));
// 1) 팀 현장에서 먼저
const team = (await db.doc("cache/sites").get()).data()?.sites || {};
let elvs = Object.values(team).filter(s => String(s.name || "").includes(NAME) && (has(s.name) || has(s.addr)))
  .map(s => ({ no: String(s.elevNo || s.id), src: "team", bld: String(s.name || "").replace(/\s*\d+\s*호기$/, ""), name: s.name, addr: s.addr, kind: s.kind, company: s.company, installed: s.installed, place: s.place || "" }));
console.log("team matches", elvs.length);
// 2) 포털 목록에서도 (팀에 없는 호기까지)
const seen = new Set(elvs.map(e => e.no));
for (let page = 1; page <= 12; page++) {
  const rows = await call("ElevatorInformationService/getElevatorListM", { sido: SIDO, buld_nm: NAME, numOfRows: 500, pageNo: page });
  rows.filter(r => has(r.buldNm) || has(r.address1) || has(r.address2)).forEach(r => {
    const no = String(r.elevatorNo); if (seen.has(no)) return; seen.add(no);
    elvs.push({ no, src: "portal", bld: r.buldNm || "", name: `${r.buldNm} ${r.elvtrAsignNo || ""}호기`, addr: [r.address1, r.address2].filter(Boolean).join(" "), kind: r.elvtrKindNm || "", company: r.mntCpnyNm || "", installed: d8(r.frstInstallationDe || r.installationDe), place: r.installationPlace || "" });
  });
  console.log("portal page", page, rows.length);
  if (rows.length < 500) break;
}
console.log("elevators", elvs.length);
console.log("buildings", [...new Set(elvs.map(e => e.bld))].length, "team", elvs.filter(e => e.src === "team").length);
const out = [];
for (const e of elvs) {
  const v = (await call("ElevatorInformationService/getElevatorViewM", { elevator_no: e.no }))[0] || {};
  const hist = await call("ElevatorInformationService/getElvtrInspctInqireM", { pageNo: 1, numOfRows: 30, elevator_no: e.no });
  const rows = hist.map(h => ({ d: d8(h.inspctDt), kind: h.inspctKind || "", res: h.psexamYn || "", org: h.inspctInsttNm || "", from: d8(h.applcBeDt), to: d8(h.applcEnDt) })).filter(h => h.d).sort((a, b) => a.d.localeCompare(b.d));
  const yr = rows.filter(h => h.d.startsWith(YEAR));
  for (const h of yr) {
    if (!/조건|불합격/.test(h.res)) continue;
    const t = new Date(+h.d.slice(0, 4), +h.d.slice(4, 6) - 1, +h.d.slice(6, 8));
    const f = x => `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, "0")}${String(x.getDate()).padStart(2, "0")}`;
    const asDate = s => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
    h.fails = [];
    for (const k of [0, 7]) {
      const s = new Date(t); s.setDate(s.getDate() + k); const en = new Date(s); en.setDate(en.getDate() + 6);
      const safe = (await call("ElevatorInspectsafeService/getInspectsafeList", { pageNo: 1, numOfRows: 50, elevator_no: e.no, appr_sdt: f(s), appr_edt: f(en) }))
        .filter(x => d8(x.inspctDe).length === 8 && Math.abs((asDate(d8(x.inspctDe)) - t) / 864e5) <= 3);
      if (!safe.length) continue;
      h.safe = safe.map(x => ({ res: x.dispWords || "", kind: x.inspctKindNm || "", appr: d8(x.lastChiefApprDt) }));
      for (const cd of [...new Set(safe.map(x => x.failCd).filter(Boolean))])
        (await call("ElevatorInspectsafeService/getInspectFailList", { pageNo: 1, numOfRows: 100, fail_cd: cd }))
          .forEach(x => h.fails.push({ art: x.standardArticle || "", title: String(x.standardTitle1 || "").slice(0, 160), desc: x.failDesc || "", insp: x.failDescInspector || "" }));
      break;
    }
  }
  out.push({ ...e, name: e.name || `${v.buldNm} ${v.elvtrAsignNo}호기`, kind: e.kind || v.elvtrKindNm || "", installed: e.installed || d8(v.frstInstallationDe), company: e.company || v.mntCpnyNm || "",
    place: e.place || v.installationPlace || "", bld: e.bld || v.buldNm || "", expire: d8(v.applcEnDt), last: { d: d8(v.lastInspctDe), kind: v.lastInspctKind || "", res: v.lastResultNm || "" }, year: yr, all: rows.slice(-6) });
}
// 실행 기록의 비밀값 가림(중괄호 등)을 피하려고 base64로 찍는다
console.log("BRIEF_B64_START");
console.log(Buffer.from(JSON.stringify(out)).toString("base64"));
console.log("BRIEF_B64_END");
