// 정보센터(www.elevator.go.kr) 검사일정 자동 조회: 정보센터 '검사일정 조회(유지관리업체)' 화면에서 인천·김포·부천 검사일정을 가져와 cache/elvschedule 에 넣는다.
// - 관리자가 앱 설정에 넣은 정보센터 아이디·비밀번호는 앱에서 이 스크립트의 공개키로 암호화되어 settings/app.elvLogin 에 저장된다.
//   개인키는 Firestore vault/elv (앱에서는 읽을 수 없는 곳, 서비스 계정만)에 있다. 공개키는 cache/elvlogin.pub
// - 저장소가 공개라 실행 기록(로그)은 누구나 본다 → 아이디·비밀번호·세션 값·일정 내용은 절대 찍지 않는다(건수만).
// - 틀린 비밀번호로 여러 번 로그인하면 계정이 잠길 수 있어, 같은 로그인 정보로는 실패 뒤 다시 시도하지 않는다(앱에서 다시 저장해야 시도).
// - 검사일정 화면은 주소를 바로 열면 권한 오류가 나서(화면 이동 값이 암호화됨) 로그인 뒤 메뉴 링크를 눌러 들어간다.
// 실행: GATE=1 → 할 일이 있는지만 보고 GITHUB_OUTPUT 에 go=1/0 (Playwright 설치 전). 그 밖에는 로그인 → 조회 → 저장
import admin from "firebase-admin";
import crypto from "node:crypto";
import fs from "node:fs";
import { fetchSpecs, pendingNos, teamNos, readSpecItems } from "./elv-spec.mjs";

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const TS = () => admin.firestore.FieldValue.serverTimestamp();
const BASE = "https://www.elevator.go.kr";
const statusRef = db.doc("cache/elvlogin"), vaultRef = db.doc("vault/elv"), schedRef = db.doc("cache/elvschedule");
const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const EVERY_H = 4;                                   // 낮(06~21시)에 4시간마다 새로 가져옴
// 조회 지역 (사용자 요청: 인천시·김포시, 2026-12-18 부천시 전체 추가). sido 값은 정보센터 화면의 시/도 코드, gu 는 시/군/구 이름(빈칸이면 시/도 전체)
// gu 이름이 들어간 시/군/구가 여럿이면(부천시는 2024-07부터 원미구·소사구·오정구) 모두 검색해 합친다
const REGIONS = [{ name: "인천", sido: "03", gu: "" }, { name: "김포", sido: "11", gu: "김포" }, { name: "부천", sido: "11", gu: "부천" }];

// 1) 암호 키: 없으면 만든다 (한 번만)
async function ensureKey() {
  const v = await vaultRef.get();
  if (v.exists && v.data().priv) {
    const st = (await statusRef.get()).data() || {};
    if (st.pub !== v.data().pub) await statusRef.set({ pub: v.data().pub }, { merge: true });
    return v.data().priv;
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  await vaultRef.set({ priv: privateKey, pub: publicKey, at: TS() });
  await statusRef.set({ pub: publicKey, keyAt: TS() }, { merge: true });
  console.log("암호 키를 새로 만들었습니다");
  return privateKey;
}
const priv = await ensureKey();
const appCfg = (await db.doc("settings/app").get()).data() || {}, login = appCfg.elvLogin;
const myNos = new Set((appCfg.nos || []).map(n => String(n).replace(/\D/g, "").replace(/^0+/, "")).filter(Boolean));
const st = (await statusRef.get()).data() || {};
const credAt = login?.at?.toMillis?.() || 0, lastCred = st.credAt || 0;
const setStatus = (ok, status, extra = {}) => statusRef.set({ ok, status, statusAt: TS(), credAt, ...extra }, { merge: true });

if (!login?.c) {
  console.log("앱 설정에 정보센터 아이디·비밀번호가 아직 없습니다");
  if (st.status !== "wait") await setStatus(null, "wait");
  out("go", 0); process.exit(0);
}
// 같은 로그인 정보로 이미 실패했으면 다시 시도하지 않는다 (계정 잠김 방지)
const failedBefore = credAt === lastCred && st.ok === false;
// 제원(유지관리 현장 관리)은 두 달에 한 번만 한꺼번에 (사용자 요청 2026-12-05). 다 받지 못한 실행 뒤에는 하루 뒤 한 번 더
const SPEC_EVERY = 60 * 864e5;
const specTryOk = s => !!process.env.SPEC_FORCE || Date.now() - (s.specTryAt?.toMillis?.() || 0) > 20 * 3600e3;
const specRunDue = s => !!process.env.SPEC_FORCE || (Date.now() - (s.specAt?.toMillis?.() || 0) > SPEC_EVERY - 864e5 && Date.now() - (s.specTryAt?.toMillis?.() || 0) > 20 * 3600e3);
if (process.env.GATE) {
  const manual = ["push", "workflow_dispatch"].includes(process.env.EVENT || "");
  const kstH = (new Date().getUTCHours() + 9) % 24, last = st.scrapeAt?.toMillis?.() || 0;
  const due = kstH >= 6 && kstH <= 21 && Date.now() - last > EVERY_H * 3600e3 - 10 * 60e3;
  // 팀 현장 제원(유지관리 현장 관리 화면): 두 달에 한 번 전부, 새로 등록한 현장은 다음 실행에서 (하루 한 번까지)
  const { items: specItems } = await readSpecItems(db);
  const specTodo = pendingNos(teamNos(appCfg.nos), specItems).length;
  const specNew = pendingNos(teamNos(appCfg.nos), specItems, Date.now(), true).length;
  const specDue = kstH >= 6 && kstH <= 21 && ((specRunDue(st) && specTodo > 0) || (specNew > 0 && specTryOk(st)));
  console.log("spec to fetch:", specTodo);
  const go = !failedBefore && (credAt !== lastCred || manual || !!process.env.PROBE || due || specDue);
  console.log(go ? "할 일 있음" : failedBefore ? "같은 로그인 정보로 실패한 적이 있어 건너뜀 (앱에서 다시 저장하면 시도)" : "새로 할 일 없음");
  out("go", go ? 1 : 0); process.exit(0);
}
if (failedBefore) { console.log("같은 로그인 정보로 실패한 적이 있어 건너뜀"); process.exit(0); }

// 2) 로그인 정보 풀기 (메모리에서만)
let cred;
try { cred = JSON.parse(crypto.privateDecrypt({ key: priv, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(login.c, "base64")).toString("utf8")); }
catch (e) { await setStatus(false, "저장된 로그인 정보를 풀지 못했습니다. 앱 설정에서 다시 저장해 주세요."); console.log("decrypt failed"); process.exit(0); }
const ID = String(cred.id || ""), PW = String(cred.pw || "");
const mask = s => String(s ?? "").split(ID.length >= 3 ? ID : "\u0000").join("<ID>").split(PW.length >= 3 ? PW : "\u0000").join("<PW>")
  .replace(/\d{3,}/g, m => "#".repeat(m.length)).replace(/[가-힣]{2,4}\s*님/g, "<이름>님").replace(/\s+/g, " ").trim();
const hide = s => mask(s).slice(0, 200);

// 3) 로그인
const { chromium } = await import("playwright");
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: "ko-KR", timezoneId: "Asia/Seoul",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36" });
const page = await ctx.newPage();
const dialogs = [];
page.on("dialog", d => { dialogs.push(hide(d.message())); d.accept().catch(() => {}); });
// 검색 결과는 /opensql/opensql 응답(JSON ds_list)으로 온다. 한 번 검색에 두 번 오는데, 한글 열 이름(승강기고유번호 등) 쪽을 쓴다
let grab = null;
page.on("response", async r => {
  if (!grab || !/\/opensql\//.test(r.url())) return;
  try { const j = await r.json(); if (Array.isArray(j?.ds_list)) grab.push(j.ds_list); } catch (_) {}
});
const path = () => new URL(page.url()).pathname;
const errPage = async () => /페이지를 찾을 수 없습니다|권한이 없는 요청/.test(await page.locator("body").innerText().catch(() => ""));
async function openSchedule() {
  const found = await page.evaluate(() => {
    const els = [...document.querySelectorAll("a,button,li,span")];
    const code = e => (e.getAttribute("href") || "") + (e.getAttribute("onclick") || "");
    const el = els.find(e => /RepInspctSchdulL\.do/.test(code(e))) || els.find(e => /^검사\s*일정\s*조회/.test((e.innerText || "").trim()) && (e.tagName === "A" || e.getAttribute("onclick")));
    if (!el) return false;
    el.setAttribute("data-elv-go", "1"); return true;
  });
  if (!found) return false;
  await Promise.all([page.waitForNavigation({ timeout: 30000 }).catch(() => {}), page.evaluate(() => document.querySelector("[data-elv-go]").click())]);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(2500);
  return !/\/login\//i.test(path()) && !(await errPage());
}

let ok = false, msg = "", netErr = false, opened = false;
try {
  await page.goto(`${BASE}/wini/login/LoginPage.do`, { waitUntil: "networkidle", timeout: 60000 });
  await page.fill("#userId", ID);
  await page.fill("#userPwd", PW);
  await Promise.all([page.waitForNavigation({ timeout: 30000 }).catch(() => {}), page.evaluate(() => checkSubmit())]);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(3000);
  const stillLogin = /\/login\//i.test(path()) && (await page.locator("#userPwd").count()) > 0;
  if (stillLogin) msg = dialogs.at(-1) || "로그인 화면에서 넘어가지 않았습니다";
  else { ok = true; opened = await openSchedule(); msg = opened ? "로그인 성공" : "로그인 성공 (검사일정 화면을 열지 못함)"; }
} catch (e) { netErr = true; msg = "정보센터 접속 오류(다음 실행 때 다시 시도): " + hide(e.message).slice(0, 80); }
console.log("login:", ok ? "ok" : "fail", "| schedule page:", opened ? "opened" : "no", "| dialogs:", dialogs.length);
if (!ok) {
  await setStatus(netErr ? null : ok, hide(msg), netErr ? { credAt: lastCred } : {});   // 접속 오류는 실패로 치지 않고 다음에 다시
  await browser.close(); process.exit(0);
}

// 4) 인천·김포·부천 검사일정 검색 (지난 30일 ~ 앞으로 120일)
const kst = new Date(Date.now() + 9 * 3600e3);
const ymd = (d, sep) => [d.getUTCFullYear(), String(d.getUTCMonth() + 1).padStart(2, "0"), String(d.getUTCDate()).padStart(2, "0")].join(sep);
const from = new Date(kst.getTime() - 30 * 864e5), to = new Date(kst.getTime() + 120 * 864e5);
const digits = v => String(v ?? "").replace(/\D/g, "");
const clean = v => String(v ?? "").replace(/\s+/g, " ").trim();
// 시/군/구 하나(값 gu, 빈칸이면 시/도 전체)로 한 번 검색해 결과 줄을 돌려준다
async function searchOnce(rg, gu, label) {
  await page.selectOption("select[name=sigungu] >> nth=0", gu || "");
  await page.evaluate(([a, b]) => {
    const s = document.querySelector("[name=strDate]"), e = document.querySelector("[name=endDate]");
    const sep = (s.value.match(/\d{4}(\D)\d{2}/) || [])[1] ?? "-";
    s.value = a.replaceAll("-", sep); e.value = b.replaceAll("-", sep);
  }, [ymd(from, "-"), ymd(to, "-")]);
  grab = [];
  await page.evaluate(() => srchRepSpt());
  await page.waitForLoadState("networkidle").catch(() => {});
  for (let i = 0; i < 20 && !grab.some(l => l.length && "승강기고유번호" in l[0]); i++) await page.waitForTimeout(500);
  const lists = grab; grab = null;
  const rows = lists.find(l => l.length && "승강기고유번호" in l[0]) || [];
  if (!lists.length) throw new Error(`${label}: 검색 결과 응답이 없음`);
  const mapped = rows.map(r => ({
    no: digits(r["승강기고유번호"]).replace(/^0+/, ""), d: digits(r["검사시작일"]).slice(0, 8), time: clean(r["검사자 도착시간"]),
    kind: clean(r["검사종류"]), fix: clean(r["검사확정여부"]), sup: clean(r["검사지원"]), bld: clean(r["건물명"]), addr: clean(r["소재지"]),
    unit: clean(r["호기"]), place: clean(r["설치장소"]), type: clean(r["종류"]), insp: clean(r["검사자"]), rg: rg.name,
  }));
  const good = mapped.filter(x => x.no && x.d);
  if (good.length < mapped.length) console.log(label, "dropped (no number/date):", mapped.length - good.length);
  return good;
}
async function searchRegion(rg) {
  await page.selectOption("select[name=sido] >> nth=0", rg.sido);
  // 시/군/구 목록은 시/도를 고르면 새로 불러온다. 이름이 들어간 시/군/구가 나올 때까지 기다린다(앞 시/도의 목록이 잠깐 남아 있을 수 있음)
  let gus = null;
  for (let i = 0; i < 20; i++) {
    gus = await page.evaluate(name => {
      const s = document.querySelector("select[name=sigungu]"); if (!s || s.options.length < 2) return null;
      if (!name) return [{ v: "", t: "" }];
      const hit = [...s.options].filter(o => o.value && o.text.includes(name)).map(o => ({ v: o.value, t: o.text.trim() }));
      return hit.length ? hit : null;
    }, rg.gu);
    if (gus) break;
    await page.waitForTimeout(500);
  }
  if (!gus) throw new Error(`${rg.name}: 시/군/구 목록에서 찾지 못함`);
  if (rg.gu) console.log(rg.name, "시/군/구:", gus.map(g => hide(g.t)).join("/"));
  const rows = [], seen = new Set();          // 시 전체와 구가 함께 있으면 같은 줄이 두 번 나올 수 있어 하나로
  for (const g of gus) for (const x of await searchOnce(rg, g.v, g.t || rg.name)) {
    const k = x.no + x.d + x.kind; if (!seen.has(k)) { seen.add(k); rows.push(x); }
  }
  return rows;
}
const items = [], counts = {}, addrHit = {}, errs = [];
for (const rg of opened ? REGIONS : []) {
  try {
    const rows = await searchRegion(rg); counts[rg.name] = rows.length; items.push(...rows);
    addrHit[rg.name] = rows.filter(x => x.addr.includes(rg.gu || rg.name)).length;     // 지역 거르기가 먹었는지 (소재지에 지역 이름이 든 줄 수)
  }
  catch (e) { errs.push(hide(e.message)); console.log("search", rg.name, "error:", hide(e.message)); }
}
const dom = k => [...new Set(items.map(x => x[k]))].slice(0, 12).map(hide).join("/");    // 값의 종류만 (개인 정보 아님: 검사종류·확정여부 등)
console.log("values: kind", dom("kind"), "| fix", dom("fix"), "| sup", dom("sup"), "| type", dom("type"), "| time", [...new Set(items.map(x => x.time.replace(/\d/g, "9")))].slice(0, 8).join("/"));
console.log("rows:", Object.entries(counts).map(([k, v]) => `${k} ${v}(소재지 일치 ${addrHit[k]})`).join(", ") || "-", "| errors:", errs.length);
const countTxt = Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ");
if (Object.keys(counts).length) {
  // 같은 승강기·같은 날·같은 종류는 하나로
  const seen = new Set(), uniq = items.filter(x => { const k = x.no + x.d + x.kind; if (seen.has(k)) return false; seen.add(k); return true; });
  const mine = uniq.filter(x => myNos.has(x.no)).length;
  console.log("mine:", mine);
  await schedRef.set({ at: TS(), from: ymd(from, ""), to: ymd(to, ""), regions: REGIONS.map(r => r.name).filter(n => n in counts), counts, mine, items: uniq });
  await setStatus(true, `로그인 성공 · 검사일정 ${uniq.length}건 (${countTxt}), 그중 내 현장 ${mine}건${errs.length ? " · 일부 지역 실패" : ""}`, { scrapeAt: TS() });
} else {
  await setStatus(true, opened ? "로그인 성공 · 검사일정을 가져오지 못했습니다(다음 실행 때 다시)" : hide(msg), { scrapeAt: TS() });   // 실패해도 4시간 뒤에 (자주 로그인하지 않게)
}

// 5) 팀 현장 승강기 제원: 같은 로그인으로 '유지관리 현장 관리' 화면에서 (가져올 것이 있을 때만, 시간 예산 안에서. scripts/elv-spec.mjs)
const specFull = specRunDue(st);
if (!process.env.SKIP_SPEC && (specFull || specTryOk(st))) {          // 두 달이 안 됐으면 새로 등록한 현장만
  try {
    const r = await fetchSpecs(page, { db, nos: appCfg.nos || [], onlyNew: !specFull, log: (...a) => console.log(hide(a.join(" "))) });
    const txt = `제원 ${r.have}/${r.total}대${r.left ? ` · 남은 ${r.left}대는 다음 실행에서` : ""}${r.missAll ? ` · 유지관리 현장 목록에 없는 번호 ${r.missAll}대` : ""}`;
    // 다 받았으면 두 달 뒤에. 덜 받았으면(정보센터 오류 등) 하루 뒤 한 번 더
    if (specFull || r.done || r.miss || r.err) await statusRef.set({ specTryAt: TS(), specStatus: txt, specLeft: r.left, ...(specFull && !r.left ? { specAt: TS() } : {}) }, { merge: true });
  } catch (e) {
    console.log("spec step error:", hide(String(e.message || e).split("\n")[0]).slice(0, 90));
    await statusRef.set({ specTryAt: TS(), specStatus: "제원을 가져오지 못했습니다(하루 뒤 다시)" }, { merge: true });
  }
}
await browser.close();
