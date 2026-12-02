// 정보센터(www.elevator.go.kr) 검사일정 자동 조회 — 1단계: 암호 키 준비 + 로그인 확인
// - 관리자가 앱 설정에 넣은 정보센터 아이디·비밀번호는 앱에서 이 스크립트의 공개키로 암호화되어 settings/app.elvLogin 에 저장된다.
//   개인키는 Firestore vault/elv (앱에서는 읽을 수 없는 곳, 서비스 계정만)에 있다. 공개키는 cache/elvlogin.pub
// - 저장소가 공개라 실행 기록(로그)은 누구나 본다 → 아이디·비밀번호·일정 내용은 절대 찍지 않는다.
// - 틀린 비밀번호로 여러 번 로그인하면 계정이 잠길 수 있어, 같은 로그인 정보로는 실패 뒤 다시 시도하지 않는다(앱에서 다시 저장해야 시도).
// 실행: GATE=1 → 할 일이 있는지만 보고 GITHUB_OUTPUT 에 go=1/0 (Playwright 설치 전), 아니면 로그인 확인. PROBE=1 → 검사일정 화면 '구조'만 로그에
import admin from "firebase-admin";
import crypto from "node:crypto";
import fs from "node:fs";

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();
const BASE = "https://www.elevator.go.kr";
const statusRef = db.doc("cache/elvlogin"), vaultRef = db.doc("vault/elv");
const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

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
  await vaultRef.set({ priv: privateKey, pub: publicKey, at: admin.firestore.FieldValue.serverTimestamp() });
  await statusRef.set({ pub: publicKey, keyAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  console.log("암호 키를 새로 만들었습니다");
  return privateKey;
}
const priv = await ensureKey();
const login = ((await db.doc("settings/app").get()).data() || {}).elvLogin;
const st = (await statusRef.get()).data() || {};
const credAt = login?.at?.toMillis?.() || 0, lastCred = st.credAt || 0;
const setStatus = (ok, status, extra = {}) => statusRef.set({ ok, status, statusAt: admin.firestore.FieldValue.serverTimestamp(), credAt, ...extra }, { merge: true });

if (!login?.c) {
  console.log("앱 설정에 정보센터 아이디·비밀번호가 아직 없습니다");
  if (st.status !== "wait") await setStatus(null, "wait");
  out("go", 0); process.exit(0);
}
// 같은 로그인 정보로 이미 실패했으면 다시 시도하지 않는다 (계정 잠김 방지)
const failedBefore = credAt === lastCred && st.ok === false;
if (process.env.GATE) {
  const manual = ["push", "workflow_dispatch"].includes(process.env.EVENT || "");
  const go = !failedBefore && (credAt !== lastCred || manual || process.env.PROBE);
  console.log(go ? "할 일 있음" : failedBefore ? "같은 로그인 정보로 실패한 적이 있어 건너뜀 (앱에서 다시 저장하면 시도)" : "새로 할 일 없음");
  out("go", go ? 1 : 0); process.exit(0);
}
if (failedBefore) { console.log("같은 로그인 정보로 실패한 적이 있어 건너뜀"); process.exit(0); }

// 2) 로그인 정보 풀기 (메모리에서만)
let cred;
try { cred = JSON.parse(crypto.privateDecrypt({ key: priv, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(login.c, "base64")).toString("utf8")); }
catch (e) { await setStatus(false, "저장된 로그인 정보를 풀지 못했습니다. 앱 설정에서 다시 저장해 주세요."); console.log("decrypt failed"); process.exit(0); }
const ID = String(cred.id || ""), PW = String(cred.pw || "");
const hide = s => String(s ?? "").split(ID.length >= 3 ? ID : "\u0000").join("<ID>").split(PW.length >= 3 ? PW : "\u0000").join("<PW>")
  .replace(/\d{3,}/g, m => "#".repeat(m.length)).replace(/[가-힣]{2,4}\s*님/g, "<이름>님").replace(/\s+/g, " ").trim().slice(0, 200);

// 3) 로그인
const { chromium } = await import("playwright");
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: "ko-KR", timezoneId: "Asia/Seoul",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36" });
const page = await ctx.newPage();
const dialogs = [];
page.on("dialog", d => { dialogs.push(hide(d.message())); d.accept().catch(() => {}); });
const calls = [];
page.on("response", async r => {
  if (!process.env.PROBE) return;
  const t = r.request().resourceType(); if (t !== "xhr" && t !== "fetch") return;
  let info = "";
  try { const j = await r.json(), rm = j?.resultMap, list = rm?.list || j?.list || j?.ds_list, k = o => o && typeof o === "object" ? Object.keys(o) : [];
    info = `top[${k(j)}] resultMap[${k(rm)}] list ${Array.isArray(list) ? list.length : "-"} item[${k(Array.isArray(list) ? list[0] : null)}]`;
    if (/opensql/.test(r.url())) {
      const req = r.request(), pd = req.postData() || "";
      info += ` | ErrorCode=${j.ErrorCode} | req ${req.headers()["content-type"] || ""} len ${pd.length}: ${pd.slice(0, 600)}`;
    } } catch (_) { info = "(not json)"; }
  calls.push(`${r.request().method()} ${new URL(r.url()).pathname} ${r.status()} ${info}`);
});
const path = () => new URL(page.url()).pathname;
const errPage = async () => /페이지를 찾을 수 없습니다|권한이 없는 요청/.test(await page.locator("body").innerText().catch(() => ""));
// 검사일정 화면은 주소를 바로 열면 권한 오류 화면이 나온다(화면 이동에 암호화된 값이 붙음) → 메뉴의 링크를 찾아 누른다
async function openSchedule() {
  const target = await page.evaluate(() => {
    const els = [...document.querySelectorAll("a,button,li,span")];
    const code = e => (e.getAttribute("href") || "") + (e.getAttribute("onclick") || "");
    const byCode = els.find(e => /RepInspctSchdulL/.test(code(e)));
    const byText = els.find(e => /^검사\s*일정/.test((e.innerText || "").trim()) && (e.tagName === "A" || e.getAttribute("onclick")));
    const el = byCode || byText; if (!el) return null;
    el.setAttribute("data-elv-go", "1");
    return (byCode ? "code:" : "text:") + (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 30);
  });
  if (!target) return null;
  await Promise.all([page.waitForNavigation({ timeout: 30000 }).catch(() => {}), page.evaluate(() => document.querySelector("[data-elv-go]").click())]);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(3000);
  return target;
}
async function describe(label, menu = false) {
  console.log(`\n== ${label}: ${path()} | ${hide(await page.title())}`);
  const d = await page.evaluate(menu => {
    const txt = e => (e.innerText || e.value || "").trim().replace(/\s+/g, " ").slice(0, 40);
    const at = e => (e.getAttribute("href") || "").split("?")[0].slice(0, 60) + " {" + (e.getAttribute("onclick") || "").slice(0, 90) + "}";
    if (menu) return {
      menu: [...document.querySelectorAll("a,button,li[onclick],span[onclick]")].filter(e => /검사|일정|schdl|inspct/i.test(txt(e) + at(e))).map(e => `${txt(e)} -> ${at(e)}`).slice(0, 40),
      ctx: (document.documentElement.outerHTML.match(/.{0,100}(RepInspctSchdul|schdl).{0,100}/gi) || []).slice(0, 6),
      menuFns: (document.documentElement.outerHTML.match(/function\s+\w*(menu|Menu|move|Move|go|Go)\w*/g) || []).slice(0, 20),
    };
    return {
      h: [...document.querySelectorAll("h1,h2,h3,h4,.tit,.title")].map(txt).filter(Boolean).slice(0, 15),
      selects: [...document.querySelectorAll("select")].map(s => `${s.name || s.id}: ${[...s.options].map(o => `${o.value}=${o.text.trim()}`).slice(0, 30).join("/")}`),
      inputs: [...document.querySelectorAll("input:not([type=hidden])")].map(i => `${i.type}:${i.name || i.id}`).slice(0, 40),
      hidden: [...document.querySelectorAll("input[type=hidden]")].map(i => i.name || i.id).slice(0, 40),
      buttons: [...document.querySelectorAll("button,a.btn,a[class*=btn],input[type=button]")].map(b => `${txt(b)}${b.getAttribute("onclick") ? " {" + b.getAttribute("onclick").slice(0, 60) + "}" : ""}`).filter(Boolean).slice(0, 40),
      th: [...document.querySelectorAll("th")].map(txt).filter(Boolean).slice(0, 40),
      rows: document.querySelectorAll("tbody tr").length,
      fns: [...document.scripts].map(s => s.textContent).join("\n").match(/function\s+fn_?\w+|rcvQry\s*=\s*'[^']{0,8}|wcc_\w+\(/g)?.slice(0, 40) || [],
    };
  }, menu);
  for (const [k, v] of Object.entries(d)) console.log(`-- ${k}:`, Array.isArray(v) ? v.map(hide).join(" | ") : v);
  if (calls.length) { console.log("-- calls:\n  " + calls.map(hide).join("\n  ")); calls.length = 0; }
}
let ok = false, msg = "", netErr = false, landing = "";
try {
  await page.goto(`${BASE}/wini/login/LoginPage.do`, { waitUntil: "networkidle", timeout: 60000 });
  await page.fill("#userId", ID);
  await page.fill("#userPwd", PW);
  await Promise.all([page.waitForNavigation({ timeout: 30000 }).catch(() => {}), page.evaluate(() => checkSubmit())]);
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(3000);
  const stillLogin = /\/login\//i.test(path()) && (await page.locator("#userPwd").count()) > 0;
  if (stillLogin) msg = dialogs.at(-1) || "로그인 화면에서 넘어가지 않았습니다";
  else {
    ok = true; landing = path();
    if (process.env.PROBE) await describe("after login", true);
    const how = await openSchedule();
    const opened = how && !/\/login\//i.test(path()) && !(await errPage());
    console.log("schedule:", how || "menu link not found", "|", opened ? "opened" : "not opened", "|", path());
    msg = opened ? "로그인 성공 · 검사일정 화면 열림" : "로그인 성공 (검사일정 화면 연결은 준비 중)";
  }
} catch (e) { netErr = true; msg = "정보센터 접속 오류(다음 실행 때 다시 시도): " + hide(e.message).slice(0, 80); }
console.log("login:", ok ? "ok" : "fail", "|", hide(msg), "| dialogs:", dialogs.length);
await setStatus(netErr ? null : ok, hide(msg), netErr ? { credAt: lastCred } : {});   // 접속 오류는 실패로 치지 않고 다음에 다시

// 4) (확인용) 검사일정 화면 구조만 찍기 — 내용은 찍지 않음
if (ok && process.env.PROBE) {
  const form = async label => console.log(`-- ${label} form:`, hide(JSON.stringify(await page.evaluate(() => ({
    sido: document.querySelector("[name=sido]")?.value, sigungu: document.querySelector("[name=sigungu]")?.value,
    sgOpts: [...(document.querySelector("[name=sigungu]")?.options || [])].map(o => o.value + "=" + o.text.trim()).slice(0, 30).join("/"),
    strLen: document.querySelector("[name=strDate]")?.value.length, endLen: document.querySelector("[name=endDate]")?.value.length,
    company: (document.querySelector("#companyNm,[name=companyNm]")?.value || "").length,
    radios: [...document.querySelectorAll("input[type=radio][name=ElvtrSchDiv],input[type=radio][name=schFixDiv]")].map(r => `${r.name}:${r.value}${r.checked ? "*" : ""}:${(r.labels?.[0]?.innerText || "").trim()}`).join(" "),
    total: [...document.querySelectorAll("*")].filter(e => e.children.length === 0 && /총\s*[\d,]+\s*건|전체\s*[\d,]+/.test(e.textContent)).map(e => e.textContent.trim().replace(/\d/g, "9")).slice(0, 3),
    pager: [...document.querySelectorAll(".paging a, .pagination a, [class*=pag] a")].map(a => (a.innerText || a.title || "").trim()).slice(0, 15).join(","),
    tables: [...document.querySelectorAll("table")].map(t => `${t.id || t.className}:${t.querySelectorAll("tbody tr").length}`).join(" "),
  })))));
  await form("initial");
  const search = async label => { calls.length = 0; await page.evaluate(() => srchRepSpt()); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(4000);
    await form(label); if (calls.length) { console.log("-- calls:\n  " + calls.map(hide).join("\n  ")); calls.length = 0; } };
  await search("default search");
  // 인천으로 바꿔 보기 (시/군/구 목록이 바뀌는지도)
  await page.selectOption("[name=sido]", "03").catch(e => console.log("sido", hide(e.message)));
  await page.waitForTimeout(2500);
  await search("sido=인천");
  await page.selectOption("[name=sido]", "11").catch(() => {});
  await page.waitForTimeout(2500);
  const gimpo = await page.evaluate(() => [...(document.querySelector("[name=sigungu]")?.options || [])].find(o => /김포/.test(o.text))?.value || "");
  console.log("-- gimpo option:", gimpo ? "found" : "none");
  if (gimpo) { await page.selectOption("[name=sigungu]", gimpo); await search("경기 김포"); }
  if (dialogs.length) console.log("dialogs:", dialogs.join(" / "));
}
await browser.close();
