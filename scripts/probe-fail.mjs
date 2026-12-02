// 임시 확인용 (PR 전에 지움): 승강기안전검사이력(ElevatorInspectsafeService)이 이 인증키로 되는지, 조건부합격 검사의 부적합 내역이 오는지.
// 공개 저장소라 로그에는 결과 코드·건수·항목 이름·글자 수만 찍는다 (승강기번호·건물명·내용은 찍지 않음).
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const cfg = (await db.doc("settings/app").get()).data() || {};
const KEY = cfg.key, NOS = [...new Set((cfg.nos || []).map(String))];
if (!KEY || !NOS.length) { console.log("no key/nos"); process.exit(0); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function raw(path, params) {
  const q = new URLSearchParams({ serviceKey: KEY, _type: "json", ...params });
  for (let i = 0; i < 5; i++) {
    try {
      await sleep(250);
      const res = await fetch(`https://apis.data.go.kr/B553664/${path}?${q}`, { signal: AbortSignal.timeout(40000) });
      const text = await res.text();
      if (res.status === 429 || /PER_SECOND/.test(text)) { await sleep(2000); continue; }
      if (!res.ok && !/^\s*[<{]/.test(text)) return { http: res.status, code: "HTTP", msg: text.trim().slice(0, 120).replace(/\s+/g, " "), items: [] };
      if (text.trim().startsWith("<")) {
        const g = t => (text.match(new RegExp(`<${t}>([^<]*)</${t}>`)) || [])[1] || "";
        const items = [...text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => Object.fromEntries([...m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map(x => [x[1], x[2]])));
        return { http: res.status, xml: true, code: g("resultCode") || g("returnReasonCode"), msg: g("resultMsg") || g("returnAuthMsg") || g("errMsg"), total: g("totalCount"), items };
      }
      const j = JSON.parse(text), h = j.response?.header || {}, b = j.response?.body || {};
      let it = b.items?.item ?? b.item ?? []; if (!Array.isArray(it)) it = [it];
      if (b.items === "" ) it = [];
      return { http: res.status, code: h.resultCode, msg: h.resultMsg, total: b.totalCount, items: it };
    } catch (e) { await sleep(1500); }
  }
  return { http: 0, code: "NET", msg: "network", items: [] };
}
const ymd8 = v => String(v ?? "").replace(/\D/g, "").slice(0, 8);
const add = (d8, n) => { const d = new Date(Date.UTC(+d8.slice(0, 4), +d8.slice(4, 6) - 1, +d8.slice(6, 8) + n)); return d.toISOString().slice(0, 10).replace(/-/g, ""); };
const diff = (a, b) => Math.round((Date.UTC(+a.slice(0,4), +a.slice(4,6)-1, +a.slice(6,8)) - Date.UTC(+b.slice(0,4), +b.slice(4,6)-1, +b.slice(6,8))) / 864e5);
const cls = r => /불합격/.test(r) ? "불합격" : /조건부/.test(r) ? "조건부" : /합격/.test(r) ? "합격" : `기타(${String(r).length})`;
const S = PATH => `ElevatorInspectsafeService/${PATH}`;

// 0) 키 승인 여부: 번호만 / 날짜만
const t0 = await raw(S("getInspectsafeList"), { pageNo: 1, numOfRows: 1, elevator_no: NOS[0] });
console.log("번호만:", t0.http, t0.code, t0.msg, "total", t0.total, "items", t0.items.length);
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, "");
const t1 = await raw(S("getInspectsafeList"), { pageNo: 1, numOfRows: 1, appr_sdt: add(today, -6), appr_edt: today });
console.log("날짜만(최근 7일):", t1.http, t1.code, t1.msg, "total", t1.total, "fields", Object.keys(t1.items[0] || {}).join(","));
const tv = await raw("ElevatorInformationService/getElevatorViewM", { elevator_no: NOS[0] });
console.log("비교(승강기정보):", tv.http, tv.code, tv.items.length);
const tf = await raw(S("getInspectFailList"), { pageNo: 1, numOfRows: 1, fail_cd: "1" });
console.log("부적합 내역(가짜 코드):", tf.http, tf.code, tf.msg);
if (/NOT_REGISTERED|등록/.test(`${t0.msg}${t1.msg}`) || t0.http === 0 || t0.http === 403 || t0.http === 401) { console.log("=> 이 키로는 안 됨"); process.exit(0); }

// 1) 팀 현장 검사이력에서 조건부·불합격 찾기
const cand = [];
for (const no of NOS.slice(0, 80)) {
  const h = await raw("ElevatorInformationService/getElvtrInspctInqireM", { pageNo: 1, numOfRows: 50, elevator_no: no });
  h.items.filter(r => /조건부|불합격/.test(r.psexamYn || "") && ymd8(r.inspctDt)).forEach(r => cand.push({ no, d: ymd8(r.inspctDt), res: cls(r.psexamYn), recptnNo: r.recptnNo }));
  if (cand.length >= 40) break;
}
cand.sort((a, b) => b.d.localeCompare(a.d));
console.log("조건부·불합격 검사", cand.length, "건, 연도별", JSON.stringify(cand.reduce((o, c) => (o[c.d.slice(0, 4)] = (o[c.d.slice(0, 4)] || 0) + 1, o), {})));

// 2) 검사일 기준 창으로 안전검사이력 → failCd → 부적합 내역
const offs = {}; let probed = 0, found = 0, withCd = 0, failRows = 0, failSamples = 0;
const pick = [...cand.slice(0, 6), ...cand.filter(c => c.d.slice(0, 4) === "2025").slice(0, 3), ...cand.filter(c => c.d < "20250101").slice(0, 3)];
for (const c of pick) {
  probed++;
  let hit = null, win = "";
  for (const [a, b] of [[0, 6], [7, 13], [-6, -1], [14, 20], [21, 27]]) {
    const r = await raw(S("getInspectsafeList"), { pageNo: 1, numOfRows: 50, elevator_no: c.no, appr_sdt: add(c.d, a), appr_edt: add(c.d, b) });
    if (r.code && r.code !== "00") console.log("  창", a, b, "코드", r.code, r.msg);
    const m = r.items.filter(x => ymd8(x.inspctDe) === c.d);
    if (r.items.length && !m.length) console.log(`  창 ${a}~${b}: ${r.items.length}건 왔지만 검사일 다름 (검사일-기준 ${r.items.map(x => diff(ymd8(x.inspctDe), c.d)).join(",")})`);
    if (m.length) { hit = m; win = `${a}~${b}`; break; }
  }
  if (!hit) { console.log(`[${c.d.slice(0, 4)} ${c.res}] 안전검사이력 없음`); continue; }
  found++;
  const x = hit[0], gap = ymd8(x.lastChiefApprDt) ? diff(ymd8(x.lastChiefApprDt), c.d) : "?";
  offs[gap] = (offs[gap] || 0) + 1;
  const cd = String(x.failCd ?? "").trim();
  if (cd) withCd++;
  let fl = { items: [] };
  if (cd) fl = await raw(S("getInspectFailList"), { pageNo: 1, numOfRows: 100, fail_cd: cd });
  failRows += fl.items.length;
  console.log(`[${c.d.slice(0, 4)} ${c.res}] 창 ${win} · ${hit.length}건 · 자료생성-검사일 ${gap}일 · 판정 ${cls(x.dispWords)} · failCd ${cd ? `있음(${cd.length}자${/^\d+$/.test(cd) ? ",숫자" : ""})` : "없음"} · 같은 접수번호? ${x.recptnNo ? "필드있음" : "-"}`
    + (cd ? ` → 부적합 ${fl.code} ${fl.msg} ${fl.items.length}행 fields=${Object.keys(fl.items[0] || {}).join(",")}` : ""));
  if (fl.items.length && failSamples < 3) {
    failSamples++;
    fl.items.slice(0, 4).forEach(f => console.log(`     항목 ${String(f.standardArticle ?? "").slice(0, 12)} | 이름 ${String(f.standardTitle1 ?? "").length}자 | 부적합 ${String(f.failDesc ?? "").length}자 | 의견 ${String(f.failDescInspector ?? "").length}자`));
  }
}
console.log("요약: 확인", probed, "· 찾음", found, "· failCd", withCd, "· 부적합 행", failRows, "· 자료생성-검사일 분포", JSON.stringify(offs));
// 합격 검사에도 failCd가 있는지(1건)
