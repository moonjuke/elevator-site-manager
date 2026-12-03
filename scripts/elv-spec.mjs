// 정보센터(로그인 화면) 업체관리 > 유지관리업체관리 > 유지관리 현장 관리 에서 승강기 기본사항(제원)을 가져온다.
// elv-schedule.mjs 가 로그인한 같은 브라우저 화면(page)을 넘겨받아 쓴다.
// 저장소가 공개라 실행 기록(로그)은 누구나 본다 → 건물명·주소·전화·사람 이름·세션 값은 찍지 않는다.

// 로그에 값을 찍을 때: 숫자는 9로, 한글은 아래 낱말만 그대로(나머지는 <한N>), 긴 값·토큰 모양은 길이만
const WORDS = new Set(("해당없음 없음 있음 유 무 인승 가닥 쐐기 소켓 호기 장소 종류 승객용 화물용 소방구조용 장애인용 비상용 피난용 침대용 자동차용 승용 " +
  "로프식 유압식 기계실 교류 직류 전동기 덤웨이터 에스컬레이터 무빙워크 휠체어리프트 소형엘리베이터 엘리베이터 층 지상 지하 합격 불합격 " +
  "조건부합격 정기 수시 정밀 운행중 운행정지 휴지 폐지 해당 없음 기타 일반 전체 선택 검색 조회 인천 경기 김포시 시 군 구 년 월 일 개 대 " +
  "관리 현장 유지관리 업체 건물 정보 기본사항 승강기 번호 검사이력 목록 닫기 이전 다음 처음 마지막 페이지 건 총").split(" "));
const PRIVATE = /건물명|건물주|전화|연락|주소|소재지|성명|이름|담당|관리주체|소유|관리자|대표|휴대|팩스|이메일|메일|tel|phone|fax|mail|addr|owner|buld.*nm|bldg.*nm|user|mngr|charger|rprsnt|nm$/i;
const SECRET = /token|auth|sess|pw|pass|cookie|csrf|key|user|enc|crypt|sign/i;
export function shape(v) {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (s.length > 60 || (/[A-Za-z]/.test(s) && /\d/.test(s) && s.length > 12) || /[A-Za-z0-9+/=_-]{20,}/.test(s)) return `<len${s.length}>`;
  return s.replace(/\d/g, "9").replace(/[가-힣]+/g, w => WORDS.has(w) ? w : `<한${w.length}>`);
}
const kv = (k, v) => SECRET.test(k) ? `${k}=<hidden>` : PRIVATE.test(k) ? `${k}=<가림>` : `${k}=${shape(v)}`;
const flat = (x, p = "") => x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x).flatMap(([k, v]) => flat(v, p ? `${p}.${k}` : k)) : [[p, x]];
function reqShape(req) {
  const pd = req.postData() || ""; if (!pd) return "";
  let o = null;
  try { o = JSON.parse(pd); } catch (_) { try { o = Object.fromEntries(new URLSearchParams(pd)); } catch (_) {} }
  if (!o || typeof o !== "object") return `body len ${pd.length}`;
  return flat(o).slice(0, 40).map(([k, v]) => SECRET.test(k) ? `${k}=<hidden>` : Array.isArray(v) ? `${k}=[${v.length}]` : kv(k, v)).join("&");
}
function resShape(j) {
  if (!j || typeof j !== "object") return typeof j;
  const out = [`top[${Object.keys(j).slice(0, 20)}]`];
  for (const [k, v] of Object.entries(j)) {
    if (Array.isArray(v)) {
      out.push(`${k}:${v.length}`);
      if (v[0] && typeof v[0] === "object") out.push(`  ${k}[0] ${Object.entries(v[0]).slice(0, 80).map(([a, b]) => kv(a, b)).join(" | ")}`);
    } else if (v && typeof v === "object") out.push(`${k}{${Object.keys(v).slice(0, 30)}}`);
    else if (!SECRET.test(k)) out.push(kv(k, v));
  }
  return out.join("\n    ");
}
// 따옴표 안 값(암호화된 화면 이동 값 등)은 길이만
const code = s => String(s || "").replace(/\?[^'"\s)]*/g, "?<q>").replace(/(['"])(.*?)\1/g, (m, q, t) => `${q}${shape(t)}${q}`)
  .replace(/[A-Za-z0-9+/=_%-]{20,}/g, m => /\d/.test(m) && /[A-Za-z]/.test(m) ? `<len${m.length}>` : m).slice(0, 140);

/* 확인용: 화면 구조만 찍는다 (PROBE_SPEC=1). no 는 팀 현장 번호 하나 */
export async function probeSpec(page, { mask, no }) {
  const hide = s => String(s ?? "").split("\n").map(l => mask(l)).join("\n");     // 줄마다 가림 (길이는 자르지 않음)
  const log = (...a) => console.log(...a.map(x => hide(typeof x === "string" ? x : JSON.stringify(x))));
  const calls = [];
  const onRes = async r => {
    const t = r.request().resourceType(); if (t !== "xhr" && t !== "fetch" && t !== "document") return;
    let info = "";
    if (t !== "document") { try { info = resShape(await r.json()); } catch (_) { info = "(not json)"; } }
    calls.push(`${t} ${r.request().method()} ${new URL(r.url()).pathname} ${r.status() === 200 ? "ok" : "status " + String(r.status()).split("").join(".")} req[${reqShape(r.request())}]\n    ${info}`);
  };
  page.on("response", onRes);
  const path = () => new URL(page.url()).pathname;
  const flush = () => { if (calls.length) { console.log("-- calls:\n  " + calls.splice(0).map(c => hide(c).replace(/#{3,}/g, "###")).join("\n  ")); } };
  const settle = async (ms = 2500) => { await page.waitForLoadState("networkidle").catch(() => {}); await page.waitForTimeout(ms); };
  async function describe(label) {
    const d = await page.evaluate(() => {
      const txt = e => (e.innerText || e.value || "").trim().replace(/\s+/g, " ").slice(0, 40);
      const pairs = [];
      document.querySelectorAll("table").forEach((t, ti) => t.querySelectorAll("tr").forEach(tr => {
        const cells = [...tr.children];
        for (let i = 0; i < cells.length; i++) if (cells[i].tagName === "TH" && cells[i + 1] && cells[i + 1].tagName === "TD") pairs.push([ti, txt(cells[i]), (cells[i + 1].innerText || "").trim().replace(/\s+/g, " ").slice(0, 80)]);
      }));
      return {
        title: document.title,
        h: [...document.querySelectorAll("h1,h2,h3,h4,.tit,.title")].map(txt).filter(Boolean).slice(0, 20),
        forms: [...document.forms].map(f => `${f.name || f.id}:${(f.getAttribute("action") || "").split("?")[0]}:${f.method}`),
        selects: [...document.querySelectorAll("select")].map(s => ({ n: s.name || s.id, ch: s.getAttribute("onchange") || "", len: s.options.length, sel: s.selectedIndex, o: [...s.options].slice(0, 6).map(o => [o.value, o.text.trim()]) })),
        inputs: [...document.querySelectorAll("input:not([type=hidden]),textarea")].map(i => `${i.type}:${i.name || i.id}:${i.placeholder || ""}`).slice(0, 40),
        hidden: [...document.querySelectorAll("input[type=hidden]")].map(i => `${i.name || i.id}(${i.value.length})`).slice(0, 50),
        buttons: [...document.querySelectorAll("button,a.btn,a[class*=btn],input[type=button],input[type=submit]")].map(b => [txt(b), b.getAttribute("onclick") || b.getAttribute("href") || ""]).filter(x => x[0] || x[1]).slice(0, 40),
        tables: [...document.querySelectorAll("table")].map((t, i) => `${i}:${t.id || t.className}:${t.querySelector("caption")?.innerText.trim().slice(0, 30) || ""}:rows ${t.querySelectorAll("tr").length}`),
        pairs,
        fns: ([...document.scripts].map(s => s.textContent).join("\n").match(/function\s+\w+/g) || []).slice(0, 60),
      };
    });
    console.log(`\n== ${label}: ${path()} | ${hide(d.title)}`);
    log("-- h:", d.h.join(" | "));
    log("-- forms:", d.forms.join(" | "));
    for (const s of d.selects) console.log(hide(`-- select ${s.n} (${s.len}, sel ${s.sel}) onchange⟨${code(s.ch)}⟩: ${s.o.map(([v, t]) => `${shape(v)}=${shape(t)}`).join(" / ")}`));
    log("-- inputs:", d.inputs.join(" | "));
    log("-- hidden:", d.hidden.join(" "));
    console.log(hide("-- buttons: " + d.buttons.map(([t, c]) => `${shape(t)}⟨${code(c)}⟩`).join(" | ")));
    log("-- tables:", d.tables.join(" | "));
    console.log("-- pairs:\n  " + d.pairs.map(([ti, k, v]) => hide(`${ti} ${k} = ${PRIVATE.test(k) ? "<가림>" : shape(v)}`)).join("\n  "));
    log("-- fns:", d.fns.join(" "));
    flush();
  }

  // 1) 메뉴에서 '유지관리 현장 관리' 링크 찾기
  const found = await page.evaluate(() => {
    const els = [...document.querySelectorAll("a,button,li,span")];
    const c = e => (e.getAttribute("href") || "") + " " + (e.getAttribute("onclick") || "");
    const byCode = els.filter(e => /AdmBu/i.test(c(e)));
    const byText = els.filter(e => /^유지관리\s*현장\s*관리$/.test((e.textContent || "").trim()));
    const el = byCode[0] || byText.find(e => e.tagName === "A" && /moveMenu/i.test(c(e))) || byText.find(e => e.tagName === "A") || byText[0];
    if (el) el.setAttribute("data-elv-spec", "1");
    return { byCode: byCode.map(e => `${e.tagName}:${(e.innerText || "").trim().slice(0, 20)}:${c(e)}`).slice(0, 5), byText: byText.map(e => `${e.tagName}:${c(e)}`).slice(0, 5), ok: !!el };
  });
  console.log(hide("-- menu byCode: " + found.byCode.map(code).join(" || ")));
  console.log(hide("-- menu byText: " + found.byText.map(code).join(" || ")));
  if (!found.ok) { console.log("menu link not found"); page.off("response", onRes); return; }
  calls.length = 0;
  let t0 = Date.now();
  await Promise.all([page.waitForNavigation({ timeout: 30000 }).catch(() => {}), page.evaluate(() => document.querySelector("[data-elv-spec]").click())]);
  await settle();
  console.log("open ms", Date.now() - t0);
  await describe("site list page");

  // 2) 승강기번호로 검색 (시/도는 전체로)
  const plan = await page.evaluate(() => {
    const inp = [...document.querySelectorAll("input:not([type=hidden])")].find(i => /승강기\s*번호/.test(i.placeholder || "") || /elvtr.*no|elevator.*no/i.test(i.name || i.id || ""));
    if (inp) inp.setAttribute("data-elv-no", "1");
    const btn = [...document.querySelectorAll("button,a,input[type=button]")].find(b => /^검색$|^조회$/.test((b.innerText || b.value || "").trim()));
    if (btn) btn.setAttribute("data-elv-search", "1");
    return { inp: inp ? `${inp.name || inp.id}` : "", btn: btn ? (btn.getAttribute("onclick") || btn.tagName) : "" };
  });
  console.log(hide(`-- search plan: input ${plan.inp} | button ⟨${code(plan.btn)}⟩`));
  if (!plan.inp || !plan.btn) { page.off("response", onRes); return; }
  // 시/도 '전체' 고르기 (첫 select 가 시/도라고 보고, 값이 빈 옵션이 있으면)
  await page.evaluate(() => {
    const s = [...document.querySelectorAll("select")].find(s => [...s.options].some(o => /인천|서울/.test(o.text)));
    const blank = s && [...s.options].find(o => !o.value || /전체|시\/도/.test(o.text));
    if (s && blank) { s.value = blank.value; s.dispatchEvent(new Event("change", { bubbles: true })); }
  });
  await page.waitForTimeout(1200);
  for (const v of [no, no.length === 7 ? `${no.slice(0, 4)}-${no.slice(4)}` : ""].filter(Boolean)) {
    await page.fill("[data-elv-no]", v);
    t0 = Date.now();
    await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.evaluate(() => document.querySelector("[data-elv-search]")?.click())]);
    await settle();
    console.log("search ms", Date.now() - t0, "| format", v.includes("-") ? "dash" : "digits");
    await describe("after search");
    const rows = await page.evaluate(() => {
      const t = [...document.querySelectorAll("table")].find(t => /건물명/.test(t.innerText) && /주소/.test(t.innerText));
      const trs = t ? [...t.querySelectorAll("tbody tr")] : [];
      const tr = trs[0]; if (!tr) return { n: 0 };
      const a = tr.querySelector("a,[onclick]") || tr; a.setAttribute("data-elv-row", "1");
      return { n: trs.length, cells: tr.children.length, tag: a.tagName, click: a.getAttribute("onclick") || a.getAttribute("href") || "", empty: /없습니다/.test(tr.innerText) };
    });
    console.log(hide(`-- result rows ${rows.n} cells ${rows.cells} empty ${rows.empty} click ${rows.tag}⟨${code(rows.click)}⟩`));
    if (rows.n && !rows.empty) break;
  }
  // 3) 첫 결과 열기 → 건물·승강기 기본사항
  if (!(await page.locator("[data-elv-row]").count())) { page.off("response", onRes); return; }
  t0 = Date.now();
  await Promise.all([page.waitForNavigation({ timeout: 20000 }).catch(() => {}), page.evaluate(() => document.querySelector("[data-elv-row]").click())]);
  await settle(3000);
  console.log("detail ms", Date.now() - t0);
  await describe("detail page");
  // 4) 승강기번호 고르기를 바꿔 보기 (같은 건물 다른 호기)
  const sw = await page.evaluate(() => {
    const s = [...document.querySelectorAll("select")].find(s => [...s.options].some(o => /호기|\[\d{4}-\d{3}\]/.test(o.text)));
    if (!s) return null;
    s.setAttribute("data-elv-sel", "1");
    return { n: s.name || s.id, len: s.options.length, sel: s.selectedIndex, next: s.options.length > 1 ? (s.selectedIndex === 0 ? 1 : 0) : -1 };
  });
  console.log("-- unit select:", JSON.stringify(sw));
  if (sw && sw.next >= 0) {
    const before = page.url();
    t0 = Date.now();
    await Promise.all([page.waitForNavigation({ timeout: 15000 }).catch(() => {}), page.selectOption("[data-elv-sel]", { index: sw.next })]);
    await settle(3000);
    console.log("switch ms", Date.now() - t0, "| navigated", page.url() !== before);
    await describe("after unit switch");
  }
  page.off("response", onRes);
}
