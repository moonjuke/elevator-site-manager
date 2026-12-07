// 임시: 설치장소·운행구간·방향 필드 실제 값 확인 (PR 전에 지움)
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const cfg = (await db.doc("settings/app").get()).data() || {};
const KEY = cfg.key, NOS = [...new Set((cfg.nos || []).map(String))];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(path, params) {
  const q = new URLSearchParams({ serviceKey: KEY, _type: "json", ...params });
  for (let i = 0; i < 5; i++) {
    try {
      await sleep(130);
      const res = await fetch(`https://apis.data.go.kr/B553664/${path}?${q}`, { signal: AbortSignal.timeout(30000) });
      const text = await res.text();
      if (res.status === 429 || /PER_SECOND_EXCEEDS/.test(text)) { await sleep(1500); continue; }
      const body = JSON.parse(text).response?.body || {};
      const item = body.items?.item ?? body.item ?? [];
      return Array.isArray(item) ? item : [item];
    } catch (e) { await sleep(1000 * (i + 1)); }
  }
  return null;
}
// 1) 공용 cache/sites 로 종류별 번호 고르기
const sites = (await db.doc("cache/sites").get()).data()?.sites || {};
const byKind = {};
for (const no of NOS) { const k = sites[no]?.kind || "?"; (byKind[k] ||= []).push(no); }
console.log("kinds", JSON.stringify(Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, v.length]))));
// 2) 모두 getElevatorViewM (팀 현장 ~630건): installationPlace·shuttleSection 분포
const out = [];
for (let i = 0; i < NOS.length; i += 6) {
  await Promise.all(NOS.slice(i, i + 6).map(async no => {
    const [it] = (await call("ElevatorInformationService/getElevatorViewM", { elevator_no: no })) || [];
    if (it) out.push({ no, kind: it.elvtrKindNm, div: it.elvtrDivNm, form: it.elvtrFormNm, asign: it.elvtrAsignNo, place: it.installationPlace, sect: it.shuttleSection, prpos: it.buldPrpos, it });
  }));
}
console.log("view got", out.length, "/", NOS.length);
const keys = new Set(); out.forEach(o => Object.keys(o.it).forEach(k => keys.add(k)));
console.log("view keys", [...keys].join(","));
const tab = {};
out.forEach(o => { const k = `${o.div}|${o.kind}`; (tab[k] ||= []).push(`${o.asign}호기=[${o.place}]{${o.sect}}`); });
for (const [k, v] of Object.entries(tab)) console.log("KIND", k, v.length, "::", v.slice(0, 40).join(" ; "));
// 에스컬레이터·무빙워크 한 대 전체 필드
const esc = out.filter(o => /에스컬|무빙|수평|경사/.test(`${o.div}${o.kind}${o.form}`));
esc.slice(0, 3).forEach(o => console.log("ESC FULL", o.no, JSON.stringify(o.it)));
console.log("ESC list", esc.map(o => `${o.no}:${o.kind}:${o.asign}=[${o.place}]{${o.sect}}`).join(" ; "));
// 빈 설치장소 비율
console.log("place empty", out.filter(o => !String(o.place ?? "").trim()).length, "/", out.length);
// 3) 정보센터 로그인 제원(cache/elvspec*) 항목 이름 중 장소·방향 관련
const docs = await Promise.all(Array.from({ length: 10 }, (_, i) => db.doc(`cache/elvspec${i}`).get()));
const items = {}; docs.forEach(d => Object.assign(items, d.data()?.items || {}));
const names = {}; for (const x of Object.values(items)) (x.f || []).forEach(s => { const n = s.split("\t")[0]; names[n] = (names[n] || 0) + 1; });
console.log("spec names", Object.entries(names).map(([n, c]) => `${n}(${c})`).join(", "));
for (const o of esc.slice(0, 6)) { const x = items[o.no]; console.log("ESC SPEC", o.no, JSON.stringify((x?.f || []).filter(s => /장소|방향|구간|상행|하행|층|호기|위치/.test(s)))); }
const ap = out.filter(o => /아파트/.test(o.prpos || "") || /아파트/.test(sites[o.no]?.name || "")).slice(0, 4);
for (const o of ap) { const x = items[o.no]; console.log("APT SPEC", o.no, o.asign, JSON.stringify((x?.f || []).filter(s => /장소|방향|구간|동|위치/.test(s)))); }
// 4) 건물별 목록 API에 installationPlace 오는지 (한 건물)
if (out[0]) { const it = out[0].it; const rows = await call("ElevatorInformationService/getElevatorListM", { sido: String(it.address1 || "").split(" ")[0], buld_nm: it.buldNm, numOfRows: 5, pageNo: 1 }); console.log("listM keys", rows && rows[0] ? Object.keys(rows[0]).join(",") : "none"); }
