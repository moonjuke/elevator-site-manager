// 정보센터(로그인 화면) 업체관리 > 유지관리업체관리 > 유지관리 현장 관리 에서 승강기 기본사항(제원)을 가져온다.
// elv-schedule.mjs 가 로그인한 같은 브라우저 화면(page)을 넘겨받아 쓴다.
// 저장소가 공개라 실행 기록(로그)은 누구나 본다 → 건물명·주소·전화·사람 이름·세션 값은 찍지 않는다.

// 로그에 값을 찍을 때: 숫자는 9로, 한글은 아래 낱말만 그대로(나머지는 <한N>), 긴 값·토큰 모양은 길이만
const WORDS = new Set(("해당없음 없음 있음 유 무 인승 가닥 쐐기 소켓 호기 장소 종류 승객용 화물용 소방구조용 장애인용 비상용 피난용 침대용 자동차용 승용 " +
  "로프식 유압식 기계실 교류 직류 전동기 덤웨이터 에스컬레이터 무빙워크 휠체어리프트 소형엘리베이터 엘리베이터 층 지상 지하 합격 불합격 " +
  "조건부합격 정기 수시 정밀 운행중 운행정지 휴지 폐지 해당 없음 기타 일반 전체 선택 검색 조회 인천 경기 김포시 시 군 구 년 월 일 개 대 " +
  "관리 현장 유지관리 업체 건물 정보 기본사항 승강기 번호 검사이력 목록 닫기 이전 다음 처음 마지막 페이지 건 총").split(" "));
const PRIVATE = /요청자|신청자|작성자|등록자|검사자|점검자|기술자|req|rqst|writer|regist|insp.*nm|건물명|건물주|전화|연락|주소|소재지|성명|이름|담당|관리주체|소유|관리자|대표|휴대|팩스|이메일|메일|tel|phone|fax|mail|addr|owner|buld.*nm|bldg.*nm|user|mngr|charger|rprsnt|nm$/i;
const SECRET = /token|auth|sess|pw|pass|cookie|csrf|key|user|enc|crypt|sign/i;
let SECRETS = [];                                     // 로그인 아이디·비밀번호: 무엇보다 먼저 가린다
export function shape(v) {
  let s = String(v ?? "").replace(/\s+/g, " ").trim();
  for (const x of SECRETS) if (x && x.length >= 3) s = s.split(x).join("<ID>");
  s = s.replace(/[A-Za-z][A-Za-z0-9._@-]{3,}/g, w => /^(null|true|false|http|https|kg|mm|kW|CWT|BWT|VVVF|MRL|K\(T\))$/i.test(w) ? w : "‹영문›");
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
    } else if (v && typeof v === "object") out.push(`${k}⟨${Object.keys(v).slice(0, 30)}⟩\n      ` + resShape(v).replace(/\n/g, "\n  "));
    else if (!SECRET.test(k)) out.push(kv(k, v));
  }
  return out.join("\n    ");
}
// 따옴표 안 값(암호화된 화면 이동 값 등)은 길이만
const code = s => String(s || "").replace(/\?[^'"\s)]*/g, "?<q>").replace(/(['"])(.*?)\1/g, (m, q, t) => /^[\w#.\-\s:=\[\]$/>,*()]*$/.test(t) && !/\d{3,}/.test(t) ? m : `${q}${shape(t)}${q}`)
  .replace(/[A-Za-z0-9+/=_%-]{20,}/g, m => /\d/.test(m) && /[A-Za-z]/.test(m) ? `<len${m.length}>` : m).slice(0, 140);

/* 확인용: 화면 구조만 찍는다 (PROBE_SPEC=1). no 는 팀 현장 번호 하나 */
export async function probeSpec(page, opt) {
  try { await probeSpec0(page, opt); } catch (e) { console.log("probe error:", String(e.message).replace(/\d{3,}/g, "###").slice(0, 200)); }
}
async function probeSpec0(page, { mask, no, secrets = [] }) {
  SECRETS = secrets.filter(Boolean);
  const hide = s => { let t = String(s ?? ""); for (const x of SECRETS) if (x.length >= 3) t = t.split(x).join("<ID>"); return t.split("\n").map(l => mask(l)).join("\n"); };
  const ctx = page.context();
  const calls = [];
  const onRes = async r => {
    const t = r.request().resourceType(); if (t !== "xhr" && t !== "fetch" && t !== "document") return;
    let info = "";
    if (t !== "document") { try { info = resShape(await r.json()); } catch (_) { info = "(not json)"; } }
    calls.push(`${t} ${r.request().method()} ${new URL(r.url()).pathname} ${r.status() === 200 ? "ok" : "status " + String(r.status()).split("").join(".")} req[${reqShape(r.request())}]\n    ${info}`);
  };
  ctx.on("response", onRes);
  const pages = [];
  ctx.on("page", p => { pages.push(p); calls.push(`NEW PAGE opened`); });
  const flush = () => { if (calls.length) console.log("-- calls:\n  " + calls.splice(0).map(c => hide(c)).join("\n  ")); };
  const settle = async (pg = page, ms = 2500) => { await pg.waitForLoadState("networkidle").catch(() => {}); await pg.waitForTimeout(ms); };
  // 페이지 함수 소스 (공통 코드라 개인 정보 없음. 한글 문구·긴 값은 가림)
  async function fnSrc(pg, names) {
    const src = await pg.evaluate(ns => ns.map(n => [n, typeof window[n] === "function" ? window[n].toString() : "(none)"]), names);
    for (const [n, t] of src) console.log(hide(`\n-- fn ${n}:\n` + t.replace(/(['"])((?:\\.|(?!\1).)*)\1/g, (m, q, x) => /^[\w#.\-\s:=\[\]$/>,*()]*$/.test(x) && !/\d{3,}/.test(x) ? m : `${q}${shape(x)}${q}`).replace(/[가-힣]+/g, w => WORDS.has(w) ? w : `<한${w.length}>`).slice(0, 2500)));
  }
  async function tables(pg, label) {
    const d = await pg.evaluate(() => {
      const txt = e => (e.innerText || "").trim().replace(/\s+/g, " ");
      return [...document.querySelectorAll("table")].map((t, ti) => {
        const vis = !!(t.offsetWidth || t.offsetHeight);
        const pairs = [];
        t.querySelectorAll("tr").forEach(tr => { const c = [...tr.children]; for (let i = 0; i < c.length; i++) if (c[i].tagName === "TH" && c[i + 1]?.tagName === "TD") pairs.push([txt(c[i]).slice(0, 30), txt(c[i + 1]).slice(0, 80)]); });
        const sel = [...t.querySelectorAll("select")].map(s => ({ n: s.name || s.id, ch: s.getAttribute("onchange") || "", len: s.options.length, o: [...s.options].slice(0, 4).map(o => o.text.trim()) }));
        const thead = [...t.querySelectorAll("thead th")].map(txt);
        const body = [...t.querySelectorAll("tbody tr")].slice(0, 2).map(tr => tr.outerHTML.replace(/>[^<]*</g, "><").replace(/\s(class|style|scope)="[^"]*"/g, "").slice(0, 400));
        return { ti, id: t.id, cap: (t.querySelector("caption")?.innerText || "").trim().slice(0, 40), vis, rows: t.querySelectorAll("tbody tr").length, thead, pairs, sel, body };
      });
    });
    console.log(`\n== ${label}: ${new URL(pg.url()).pathname}`);
    for (const t of d) {
      if (/엑셀|다운로드/.test(t.cap)) continue;
      console.log(hide(`-- table ${t.ti} #${t.id} vis ${t.vis} rows ${t.rows} cap[${shape(t.cap)}] head[${t.thead.join(",")}]`));
      for (const s of t.sel) console.log(hide(`   select ${s.n} (${s.len}) ch⟨${code(s.ch)}⟩: ${s.o.map(shape).join(" / ")}`));
      for (const [k, v] of t.pairs) console.log(hide(`   ${k} = ${PRIVATE.test(k) ? "<가림>" : shape(v)}`));
      for (const b of t.body) console.log(hide(`   row ${code(b).slice(0, 400)}`));
    }
    flush();
  }

  // 1) 메뉴 '유지관리 현장 관리'
  const ok = await page.evaluate(() => {
    const el = [...document.querySelectorAll("a")].find(e => /^유지관리\s*현장\s*관리$/.test((e.textContent || "").trim()) && /moveMenu/i.test(e.getAttribute("onclick") || e.getAttribute("href") || ""));
    if (el) el.setAttribute("data-elv-spec", "1"); return !!el;
  });
  if (!ok) { console.log("menu link not found"); return; }
  await Promise.all([page.waitForNavigation({ timeout: 30000 }).catch(() => {}), page.evaluate(() => document.querySelector("[data-elv-spec]").click())]);
  await settle();
  // 2) 승강기번호로 건물 검색
  await page.fill("#elevatorNo", no).catch(e => console.log("fill", hide(e.message)));
  await page.evaluate(() => fn_search());
  await settle();
  calls.length = 0;
  // 모든 요청(그림·글꼴·스타일 제외)과 화면 오류도 본다
  const reqs = [];
  ctx.on("request", r => { const t = r.resourceType(); if (!/image|stylesheet|font|media/.test(t)) reqs.push(`${t} ${r.method()} ${new URL(r.url()).pathname}`); });
  const errs = [];
  page.on("pageerror", e => errs.push("pageerror " + String(e.message).slice(0, 150)));
  page.on("console", m => { if (m.type() === "error" || m.type() === "warning") errs.push(`console.${m.type()} ${m.text().slice(0, 150)}`); });
  // 3) 건물 열기 (AdmBuldR.do)
  const t0 = Date.now();
  const has = await page.evaluate(() => { const a = document.querySelector("#buld_tblList tbody tr a[onclick*=fnSelectBuldR]"); a?.setAttribute("data-elv-b", "1"); return !!a; });
  console.log("building link:", has);
  await Promise.all([page.waitForURL(/AdmBuldR\.do/, { timeout: 30000 }).catch(e => console.log("waitForURL", hide(e.message).slice(0, 80))), page.evaluate(() => document.querySelector("[data-elv-b]")?.click())]);
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  console.log("building page:", new URL(page.url()).pathname, Date.now() - t0, "ms");
  let n = 0;
  for (let i = 0; i < 40; i++) { n = await page.evaluate(() => document.querySelector("#selectElvtr")?.options.length || 0).catch(() => 0); if (n) break; await page.waitForTimeout(500); }
  console.log("selectElvtr options:", n, "after", Date.now() - t0, "ms");
  await settle(page, 2000);
  console.log(hide("-- requests:\n  " + reqs.splice(0).join("\n  ")));
  console.log(hide("-- errors:\n  " + errs.splice(0).map(shape).join("\n  ")));
  flush();
  const names = await page.evaluate(() => ([...document.scripts].map(s => s.textContent).join("\n").match(/function\s+\w+/g) || []).map(x => x.replace("function ", "")));
  console.log("-- fns:", names.join(" "));
  await fnSrc(page, names.filter(x => /^(change|fn_?init|fnInit|fn_?search|fnSearch|fnSelect|fnElvtr|fnBuld|fnSet|fnGet|fn_?select|fn_?detail|fnDetail|setData|bind)/i.test(x)).slice(0, 12));
  // 문서가 열릴 때 도는 코드
  const ready = await page.evaluate(() => { const t = [...document.scripts].map(s => s.textContent).join("\n"); const i = t.search(/\$\(\s*(document\s*\)\s*\.ready|function\s*\()/); return i < 0 ? "" : t.slice(i, i + 3000); });
  console.log(hide("-- ready:\n" + ready.replace(/(['"])((?:\\.|(?!\1).)*)\1/g, (m, q, x) => /^[\w#.\-\s:=\[\]$/>,*()]*$/.test(x) && !/\d{3,}/.test(x) ? m : `${q}${shape(x)}${q}`).replace(/[가-힣]+/g, w => WORDS.has(w) ? w : `<한${w.length}>`)));
  await tables(page, "building page");
  // 4) 다른 호기 고르기
  if (n > 1) {
    const before = page.url(), cur = await page.evaluate(() => document.querySelector("#selectElvtr").selectedIndex);
    await Promise.all([page.waitForNavigation({ timeout: 12000 }).catch(() => {}), page.selectOption("#selectElvtr", { index: cur === 0 ? 1 : 0 })]);
    await settle(page, 3000);
    console.log("switch navigated:", page.url() !== before);
    console.log(hide("-- requests:\n  " + reqs.splice(0).join("\n  ")));
    console.log(hide("-- errors:\n  " + errs.splice(0).map(shape).join("\n  ")));
    await tables(page, "after unit switch");
  }
  ctx.off("response", onRes);
}
