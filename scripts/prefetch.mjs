// 팀 현장의 자체점검 기록과 승강기 정보를 미리 조회해 Firestore(cache/*)에 넣어 둔다.
// 앱은 이걸 먼저 읽고, 빠진 것만 공공데이터포털에 묻는다.
// 필요: 환경변수 FIREBASE_SERVICE_ACCOUNT (Firebase 콘솔 > 프로젝트 설정 > 서비스 계정 > 새 비공개 키 의 JSON 전체)
import admin from "firebase-admin";

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();

const cfg = (await db.doc("settings/app").get()).data() || {};
const KEY = cfg.key, NOS = [...new Set((cfg.nos || []).map(String))];
if (!KEY || !NOS.length) { console.log("settings/app 에 인증키나 현장 목록이 없습니다"); process.exit(0); }
// GitHub 예약 실행(몇 시간씩 늦게 오기도 함)과 밖에서 깨운 실행이 겹치면 포털 하루 한도(API별 10,000건)를 넘을 수 있어
// 90분 안에 이미 돌았으면 건너뛴다. 코드를 올리거나 손으로 돌린 실행(FORCE_SITES)은 그대로 돈다.
if (!process.env.FORCE_SITES) {
  const lastAt = (await db.doc("cache/recptn").get()).get("at")?.toMillis?.() || 0;
  if (Date.now() - lastAt < 90 * 60e3) { console.log("90분 안에 이미 미리 조회해서 건너뜁니다"); process.exit(0); }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
// 공용 속도 제한기: 모든 요청이 한 줄로 서서 초당 RATE건까지만 나간다(앱과 같은 인증키를 쓰므로 앱보다 낮게).
// 제한(429)에 걸리면 각자 따로 재시도하지 않고 모든 요청을 함께 잠시 멈춘다.
// 429가 오면 속도를 30% 낮추고, 30건 연속 잘 되면 1씩 다시 올린다.
const RATE = 10, RATE_MIN = 3, CONC = 6;
let rate = RATE, okRun = 0, nextAt = 0, pausedUntil = 0, sent = 0, limited = 0;
function onLimited(i) {
  const now = Date.now();
  if (pausedUntil < now) rate = Math.max(RATE_MIN, rate * 0.7);
  okRun = 0; limited++; pausedUntil = Math.max(pausedUntil, now + 1000 + 500 * i);
}
function onPassed() { if (rate < RATE && ++okRun >= 30) { okRun = 0; rate = Math.min(RATE, rate + 1); } }
async function slot() {
  for (;;) {
    const now = Date.now();
    if (pausedUntil > now) { await sleep(pausedUntil - now); continue; }
    const at = Math.max(now, nextAt); nextAt = at + 1000 / rate;
    if (at > now) await sleep(at - now);
    if (pausedUntil <= Date.now()) return;
  }
}
async function call(path, params) {
  const q = new URLSearchParams({ serviceKey: KEY, _type: "json", ...params });
  for (let i = 0; i < 10; i++) {
    try {
      await slot(); sent++;
      const res = await fetch(`https://apis.data.go.kr/B553664/${path}?${q}`, { signal: AbortSignal.timeout(40000) });
      const text = await res.text();
      if (res.status === 429 || /PER_SECOND_EXCEEDS/.test(text)) { onLimited(i); continue; }
      onPassed();
      if (/NOT_REGISTERED|REQUESTS_EXCEEDS/.test(text)) throw new Error(text.slice(0, 200));
      const body = JSON.parse(text).response?.body || {};
      const item = body.items?.item ?? body.item ?? [];
      return Array.isArray(item) ? item : [item];
    } catch (e) {
      if (/NOT_REGISTERED|REQUESTS_EXCEEDS/.test(e.message)) throw e;
      await sleep(1500 * (i + 1));
    }
  }
  return null;                                           // 끝내 실패: 이번엔 건너뜀
}
async function mapLimit(list, n, fn) {
  const out = []; let next = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (next < list.length) { const i = next++; out[i] = await fn(list[i]); } }));
  return out;
}
// 점검 시작·종료 시간 → "14:20" (앱 index.html 의 hhmm 과 같게)
function hhmm(v) {
  const s = String(v ?? "").trim(); if (!s) return "";
  const m = s.match(/(\d{1,2}):(\d{2})/); let h, mi;
  if (m) { h = +m[1]; mi = +m[2]; }
  else {
    let d = s.replace(/\D/g, "");
    if (d.length === 3 || d.length === 5) d = "0" + d;      // 포털은 HHmm을 숫자로 줘서 09:30이 930으로 온다
    if (d.length >= 12) { h = +d.slice(8, 10); mi = +d.slice(10, 12); }
    else if (d.length === 4 || d.length === 6) { h = +d.slice(0, 2); mi = +d.slice(2, 4); }
    else return "";
  }
  return h < 24 && mi < 60 ? `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}` : "";
}
const ymd = v => { const d = String(v ?? "").replace(/\D/g, ""); return d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : ""; };
const txt = v => { const t = String(v ?? "").trim(); return /^-*$/.test(t) ? "" : t; };   // 포털 빈 값 "--" 는 빈칸

// 승강기 정보 (하루 한 번이면 충분: 새벽 4시 실행 때만. 매달 1일 0시 실행은 새 달 점검 기록만)
// GitHub 예약 실행은 몇 시간씩 늦거나 빠질 때가 있어, 새벽 실행을 놓쳐 하루(22시간) 넘게 묵었으면 낮 실행에서 받는다.
const kstHour = (new Date().getUTCHours() + 9) % 24;
const sitesAt = (await db.doc("cache/sites").get()).get("at")?.toMillis?.() || 0;
const sitesStale = kstHour >= 6 && Date.now() - sitesAt > 22 * 3600e3;
const doSites = (kstHour >= 3 && kstHour < 6) || sitesStale || !!process.env.FORCE_SITES;
const histRaw = {};   // 승강기별 검사이력: 승강기 정보 받을 때 부른 것을 아래 검사 일정에도 쓴다
if (doSites) {
  if (sitesStale) console.log("새벽 실행을 놓쳐 승강기 정보를 지금 받습니다");
  const sites = {};
  await mapLimit(NOS, CONC, async no => {
    const [it] = (await call("ElevatorInformationService/getElevatorViewM", { elevator_no: no })) || [];
    if (!it) return;
    let mngr = null;
    try {
      const ms = (await call("ElevatorSafeMngrService/getSafeMngrList", { elevator_no: no, pageNo: 1, numOfRows: 3 })) || [];
      const m = ms.sort((a, b) => String(b.appointDt || "").localeCompare(String(a.appointDt || "")))[0];
      if (m) mngr = { name: m.shuttleMngrNm || "", appoint: ymd(m.appointDt), edu: ymd(m.smEduDt), validEnd: ymd(m.valdEndDt) };
    } catch (e) { console.log("mngr", no, e.message); }
    // 조건부합격·불합격은 검사이력의 가장 최근 결과로 (승강기 정보의 최종 결과는 보완 합격 뒤에도 조건부로 남음)
    let risk;
    try {
      const isRisk = r => /조건부|불합격/.test(String(r || ""));
      const raw = (await call("ElevatorInformationService/getElvtrInspctInqireM", { pageNo: 1, numOfRows: 30, elevator_no: no })) || [];
      histRaw[no] = raw;
      const h = raw
        .filter(r => r.psexamYn && ymd(r.inspctDt))
        .sort((a, b) => ymd(b.inspctDt).localeCompare(ymd(a.inspctDt)) || (isRisk(a.psexamYn) - isRisk(b.psexamYn)));
      const top = h[0];
      risk = top && isRisk(top.psexamYn)
        ? { res: top.psexamYn, kind: String(top.inspctKind || "").replace(/검사$/, ""), d: ymd(top.inspctDt), due: /조건부/.test(top.psexamYn) ? ymd(top.applcEnDt) : "" }
        : null;
    } catch (e) { console.log("hist", no, e.message); }
    sites[no] = { id: no, elevNo: no, mngr, ...(risk !== undefined ? { risk } : {}), name: `${it.buldNm}${it.elvtrAsignNo ? " " + it.elvtrAsignNo + "호기" : ""}`,
      addr: [it.address1, it.address2].filter(Boolean).join(" "), kind: it.elvtrKindNm || "", team: "",
      expire: ymd(it.applcEnDt), company: it.mntCpnyNm || "", installed: ymd(it.frstInstallationDe || it.installationDe),
      lastInsp: ymd(it.lastInspctDe), lastKind: it.lastInspctKind || "", lastResult: it.lastResultNm || "",
      place: txt(it.installationPlace), sect: txt(it.shuttleSection), use: txt(it.buldPrpos) };   // 설치 장소(아파트 '301-1')·운행 구간(무빙워크 '1-2(UP)')·건물 용도: 앱 placeLabel이 '301동 1호기'·'1-2 상행'으로
  });
  await db.doc("cache/sites").set({ at: admin.firestore.FieldValue.serverTimestamp(), sites });
  console.log("sites", Object.keys(sites).length, "/", NOS.length);
}

// 자체점검: 이번 달 (월초 3일은 지난 달도, 정보센터 입력일(rg)이 빠진 완료 기록이 있으면 지난 달도 한 번)
// 정보센터에서 점검일을 고치거나 기록을 지울 수 있어, 하루 한 번(승강기 정보 받는 새벽 실행) 완료 기록도 다시 확인한다.
// 이때 12일까지는 지난 달도 (지난 달 말 점검의 정보센터 입력 기한이 이번 달 10일까지라 그사이 고치는 일이 많다). 앱의 DONE_TTL·recentMonth와 맞춤
// 기록마다 물어본 시각 t(ms)를 남겨, 앱이 '현장 정보 전체'에서 더 나중에 받은 기록을 예전 공용 기록으로 덮지 않게 한다
// rg = 전산등록일자(정보센터에 입력된 날, YYYYMMDD, 시각은 포털이 안 줌). 점검일부터 10일 안에 입력해야 해서 앱이 보여 준다
const rgDay = v => { const d = String(v ?? "").replace(/\D/g, ""); return d.length >= 8 ? d.slice(0, 8) : ""; };
const now = new Date(Date.now() + 9 * 3600e3);
const prevYM = now.getUTCMonth() === 0 ? [now.getUTCFullYear() - 1, 11] : [now.getUTCFullYear(), now.getUTCMonth() - 1];
const ymOf = ([y, m]) => `${y}${String(m + 1).padStart(2, "0")}`;
const months = [[now.getUTCFullYear(), now.getUTCMonth()]];
const prevNoRg = Object.values((await db.doc("cache/" + ymOf(prevYM)).get()).data()?.checks || {}).some(c => c.done && c.rg === undefined);
const recheck = doSites;
if (now.getUTCDate() <= 3 || prevNoRg || (recheck && now.getUTCDate() <= 12)) months.push(prevYM);
for (const [y, m] of months) {
  const ym = `${y}${String(m + 1).padStart(2, "0")}`;
  const ref = db.doc("cache/" + ym), old = (await ref.get()).data()?.checks || {};
  const checks = { ...old };
  // 완료된 건 새벽 실행에서만 다시 확인 (점검 시간·정보센터 입력일을 받기 전 기록은 바로 한 번 더)
  const todo = NOS.filter(no => recheck || !old[no]?.done || old[no].st === undefined || old[no].rg === undefined);
  let changed = 0;
  let ok = 0;
  await mapLimit(todo, CONC, async no => {
    const rows = await call("ElevatorSelfCheckService/getSelfCheckList", { pageNo: 1, numOfRows: 1, yyyymm: ym, elevator_no: no });
    if (!rows) return;
    const r = rows.find(x => x.selchkBeginDate), o = old[no];
    checks[no] = { done: !!r, date: r ? String(r.selchkBeginDate) : null, inspector: r?.selchkUsnm || "", result: r?.selchkResultNm || null,
                   st: hhmm(r?.selChkStDt), en: hhmm(r?.selChkEnDt), rg: rgDay(r?.registDt), t: Date.now() };
    if (o?.done && (!r || o.date !== checks[no].date)) changed++;   // 정보센터에서 점검일을 고치거나 지운 것 (건수만 로그)
    ok++;
  });
  for (const no of Object.keys(checks)) if (!NOS.includes(no)) delete checks[no];
  await ref.set({ at: admin.firestore.FieldValue.serverTimestamp(), checks });
  console.log(ym, "checked", ok, "/", todo.length, "done", Object.values(checks).filter(c => c.done).length, "/", NOS.length, recheck ? `recheck changed ${changed}` : "");
}

// 검사 접수(검사 예정일): 새로 잡힌 검사가 있으면 팀원 기기로 푸시 알림
const today = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;
const recRef = db.doc("cache/recptn"), recOld = (await recRef.get()).data() || {};
const firstRun = !recOld.items;
// 검사이력은 하루 두 번: 새벽(승강기 정보 받는 실행) + 저녁 6시대 실행(그날 검사 결과 반영). 그 밖의 실행은 지난번 것을 그대로 둔다
const histAt = recOld.histAt?.toMillis?.() || 0;
const eveHist = !doSites && kstHour >= 18 && kstHour < 22 && Date.now() - histAt > 8 * 3600e3;
if (eveHist) console.log("저녁 검사이력 조회");
const items = {}, fresh = [];
let recOk = 0;
await mapLimit(NOS, CONC, async no => {
  let rows;
  try { rows = await call("ElevatorRecptnService/getRecptnV1", { pageNo: 1, numOfRows: 50, elevator_no: no }); }
  catch (e) { console.log("recptn", e.message.slice(0, 80)); return; }
  if (!rows) { if (recOld.items?.[no]) items[no] = recOld.items[no]; return; }
  recOk++;
  const kindOf = k => String(k || "").replace(/검사$/, "");
  const rec = rows.map(r => ({ d: String(r.inspctDt || "").replace(/\D/g, ""), kind: kindOf(r.inspctKindNm), office: r.inspctInsttNm || "", r: String(r.recptnDe || "") })).filter(r => r.d);
  const seen = new Set((recOld.items?.[no] || []).map(r => r.d + kindOf(r.kind)));
  for (const r of rec) if (r.d >= today && !seen.has(r.d + r.kind)) fresh.push({ no, ...r });
  // 검사이력(지난 검사와 결과)도 함께 저장 → 앱 달력에 지난 검사도 보임
  if (eveHist) { const raw = await call("ElevatorInformationService/getElvtrInspctInqireM", { pageNo: 1, numOfRows: 10, elevator_no: no }).catch(() => null); if (raw) histRaw[no] = raw; }
  const hist = histRaw[no]
    ? histRaw[no].map(h => ({ d: String(h.inspctDt || "").replace(/\D/g, ""), kind: kindOf(h.inspctKind), office: h.inspctInsttNm || "", res: h.psexamYn || "" }))
        .filter(x => x.d).sort((a, b) => b.d.localeCompare(a.d)).slice(0, 10)
    : (recOld.items?.[no] || []).filter(x => x.res !== undefined).map(({ d, kind, office, res }) => ({ d, kind, office, res }));
  const m = new Map();
  [...rec, ...hist]
    .filter(x => x.d).forEach(x => m.set(x.d + x.kind, { ...m.get(x.d + x.kind), ...x }));
  items[no] = [...m.values()];
});
await recRef.set({ at: admin.firestore.FieldValue.serverTimestamp(), items,
  histAt: doSites || eveHist ? admin.firestore.FieldValue.serverTimestamp() : (recOld.histAt || null) });
console.log("recptn", recOk, "/", NOS.length, "new", fresh.length, firstRun ? "(first run: no alerts)" : "");

if (fresh.length && !firstRun) {
  const sites = (await db.doc("cache/sites").get()).data()?.sites || {};
  const md = d => `${+d.slice(4, 6)}/${+d.slice(6, 8)}`;
  const line = f => `${sites[f.no]?.name || "승강기 " + f.no} ${md(f.d)} ${f.kind}`.trim();
  fresh.sort((a, b) => a.d.localeCompare(b.d));
  const title = fresh.length === 1 ? "검사 일정이 새로 잡혔습니다" : `검사 일정 ${fresh.length}건이 새로 잡혔습니다`;
  const body = fresh.slice(0, 4).map(line).join("\n") + (fresh.length > 4 ? `\n외 ${fresh.length - 4}건` : "");
  const pushDocs = (await db.collection("push").get()).docs;
  for (const doc of pushDocs) {
    const tokens = doc.data().tokens || [];
    if (!tokens.length) continue;
    const res = await admin.messaging().sendEachForMulticast({
      tokens, data: { url: "./?tab=insp", tag: "recptn-" + today },
      webpush: { notification: { title, body, icon: "icon.svg", tag: "recptn-" + today }, fcmOptions: { link: "https://moonjuke.github.io/elevator-site-manager/?tab=insp" } }
    });
    const bad = tokens.filter((t, i) => !res.responses[i].success && /registration-token-not-registered|invalid-argument/.test(res.responses[i].error?.code || ""));
    if (bad.length) await doc.ref.update({ tokens: admin.firestore.FieldValue.arrayRemove(...bad) });
    console.log("push", doc.id.slice(0, 6), "sent", res.successCount, "/", tokens.length);
  }
}
console.log("api sent", sent, "limited(429)", limited, "rate/s", rate.toFixed(1));
