// 임시 확인용: 정보센터에 로그인해서 검사일정 화면이 어떻게 생겼는지 '구조만' 찍는다.
// 저장소가 공개라 실행 기록이 누구에게나 보인다 → 일정 내용·계정 정보는 찍지 않고 이름·건수·키만.
import { chromium } from "playwright";

const ID = process.env.ELEVATOR_ID || "", PW = process.env.ELEVATOR_PW || "";
const BASE = "https://www.elevator.go.kr";
const hide = s => String(s ?? "").split(ID || "\u0000").join("<ID>").replace(/\d{3,}/g, m => "#".repeat(m.length)).replace(/[가-힣]{2,4}\s*님/g, "<이름>님").slice(0, 200);
const keysOf = o => o && typeof o === "object" ? Object.keys(o) : [];

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: "ko-KR", timezoneId: "Asia/Seoul",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36" });
const page = await ctx.newPage();
page.on("dialog", d => { console.log("dialog:", hide(d.message())); d.accept().catch(() => {}); });
const calls = [];
page.on("response", async r => {
  const t = r.request().resourceType();
  if (t !== "xhr" && t !== "fetch") return;
  const u = new URL(r.url());
  let info = "";
  try {
    const j = await r.json();
    const rm = j?.resultMap, list = rm?.list || j?.list;
    info = `top[${keysOf(j)}] resultMap[${keysOf(rm)}] list ${Array.isArray(list) ? list.length : "-"} item[${keysOf(Array.isArray(list) ? list[0] : null)}]`;
  } catch (_) { info = "(not json)"; }
  calls.push(`${r.request().method()} ${u.pathname} ${r.status()} ${info}`);
});

async function describe(label){
  console.log(`\n== ${label}: ${new URL(page.url()).pathname} | ${hide(await page.title())}`);
  const d = await page.evaluate(() => {
    const txt = e => (e.innerText || e.value || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return {
      h: [...document.querySelectorAll("h1,h2,h3,h4,.tit,.title")].map(txt).filter(Boolean).slice(0, 15),
      selects: [...document.querySelectorAll("select")].map(s => `${s.name || s.id}: ${[...s.options].map(o => o.text.trim()).slice(0, 25).join("/")}`),
      inputs: [...document.querySelectorAll("input:not([type=hidden])")].map(i => `${i.type}:${i.name || i.id}`).slice(0, 40),
      hidden: [...document.querySelectorAll("input[type=hidden]")].map(i => i.name || i.id).slice(0, 40),
      buttons: [...document.querySelectorAll("button,a.btn,a[class*=btn],input[type=button]")].map(b => `${txt(b)}${b.getAttribute("onclick") ? " {" + b.getAttribute("onclick").slice(0, 60) + "}" : ""}`).filter(Boolean).slice(0, 40),
      th: [...document.querySelectorAll("th")].map(txt).filter(Boolean).slice(0, 40),
      rows: document.querySelectorAll("tbody tr").length,
      links: [...document.querySelectorAll("a[href*='.do']")].map(a => `${txt(a)} -> ${a.getAttribute("href").split("?")[0]}`).filter(s => /검사|일정|schdl|ins/i.test(s)).slice(0, 30),
    };
  });
  for (const [k, v] of Object.entries(d)) console.log(`-- ${k}:`, Array.isArray(v) ? v.map(hide).join(" | ") : v);
  if (calls.length){ console.log("-- calls:\n  " + calls.map(hide).join("\n  ")); calls.length = 0; }
}

await page.goto(`${BASE}/wini/login/LoginPage.do`, { waitUntil: "networkidle", timeout: 60000 });
console.log("login form:", await page.locator("#userId").count(), await page.locator("#userPwd").count());
if (!ID || !PW){ console.log("비밀값 ELEVATOR_ID / ELEVATOR_PW 없음 → 로그인 안 함"); await browser.close(); process.exit(0); }

await page.fill("#userId", ID);
await page.fill("#userPwd", PW);
await Promise.all([page.waitForLoadState("networkidle").catch(() => {}), page.evaluate(() => checkSubmit())]);
await page.waitForTimeout(4000);
await describe("after login");

await page.goto(`${BASE}/mng/ins/schdl/RepInspctSchdulL.do`, { waitUntil: "networkidle", timeout: 60000 }).catch(e => console.log("goto", e.message));
await page.waitForTimeout(4000);
await describe("schedule page");

// 조회 단추가 있으면 눌러 본다
const btn = page.locator("button, a, input[type=button]").filter({ hasText: /^\s*(조회|검색)\s*$/ }).first();
if (await btn.count()){ await btn.click().catch(e => console.log("click", e.message)); await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(4000); await describe("after search"); }
await browser.close();
