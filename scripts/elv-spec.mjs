// 정보센터(로그인 화면) 업체관리 > 유지관리업체관리 > 유지관리 현장 관리 에서 팀 현장 승강기의 '승강기 제원' 표를 가져온다.
// elv-schedule.mjs 가 로그인한 같은 브라우저 화면(page)을 넘겨받아 쓴다. 결과는 Firestore cache/elvspec0 ~ cache/elvspec9
//   (팀 현장이 600대가 넘어 문서 하나(1MB 한도)에 다 안 들어가므로 승강기번호 끝자리로 열 개로 나눈다)
//   items.{승강기번호} = { at: 가져온 시각(ms), f: ["항목\t값", …](해당없음 뺌), na: 해당없음 항목 수 }  또는  { at, miss: 1 }(현장 목록에서 못 찾음)
// 화면 흐름 (2026-12-03 확인):
//   메뉴 링크(gfn_moveMenu) → /mng/cmp/rep/MendngrSptBldL.do → #elevatorNo 에 번호 넣고 fn_search() → /comm/wcc/selectData.do 응답 resultMap.list[].buldMgtNo1·2
//   → fnSelectBuldR(관리번호1, 관리번호2) → /mng/elv/bld/AdmBuldR.do (건물 한 곳). #selectElvtr 에 그 건물 호기가 모두 있고("[2125-471][1호기]…", 값은 "m1,m2"),
//   고르면 change() 가 /opensql/opensql 로 기본정보·제원·안전관리자·보험을 받아 표를 다시 그린다. 제원 응답은 ds_list[].SPEC_ITEM_NAME
// 사이트를 두드리지 않게: 한 번에 한 화면씩, 호기마다 쉬고, 같은 건물 호기는 건물 화면 하나에서 모두. 시간 예산이 끝나면 다음 실행에서 이어서.
// 저장소가 공개라 실행 기록(로그)은 누구나 본다 → 건수만 찍는다(번호·건물명·값은 찍지 않음).
import admin from "firebase-admin";

const DAY = 864e5;
export const SPEC = {
  refresh: 60 * DAY,          // 가져온 제원은 두 달마다 새로 (제원은 거의 안 바뀜)
  missRetry: 60 * DAY,        // 현장 목록에서 못 찾은 번호도 두 달 뒤 다시 (사용자 요청: 제원은 두 달에 한 번만)
  budget: (Number(process.env.SPEC_BUDGET_MIN) || 70) * 60e3,   // 두 달에 한 번 한꺼번에 받으므로 한 번 실행에 70분까지 (627대 약 1시간)
  pauseUnit: 1500,            // 호기 하나 받고 쉬는 시간
  pauseBuld: 1200,            // 건물 화면을 바꾸기 전 쉬는 시간
};
const digits = v => String(v ?? "").replace(/\D/g, "");
export const normNo = v => digits(v).replace(/^0+/, "");
const mgt = v => String(v ?? "").split(",").map(s => s.trim()).join(",");

/* 가져올 번호: 아직 없거나, 두 달 지났거나, 못 찾은 지 일주일 지난 것. 없는 것부터 */
export function pendingNos(nos, items, now = Date.now(), onlyNew = false) {
  if (onlyNew) return nos.filter(no => !items[no]);                                  // 새로 등록한 현장(아직 한 번도 안 받은 것)만
  const due = no => { const x = items[no]; return !x ? 0 : x.miss ? (now - (x.at || 0) > SPEC.missRetry ? 2 : -1) : now - (x.at || 0) > SPEC.refresh ? 1 : -1; };
  return nos.map(no => [no, due(no)]).filter(([, d]) => d >= 0).sort((a, b) => a[1] - b[1]).map(([no]) => no);
}
export const teamNos = nos => [...new Set((nos || []).map(normNo).filter(n => n.length >= 5))];

/* 같은 항목이 두 번 나오기도 한다(예: 승강로구획). 같은 값이면 하나만, 한쪽이 해당없음이면 값 있는 쪽만 */
export function slimSpec(pairs) {
  const NA = v => !v || /^(해당\s*없음|-+)$/.test(v);
  const clean = s => String(s ?? "").replace(/\s+/g, " ").trim();
  const seen = new Map(), out = [];
  let na = 0;
  for (const [k0, v0] of pairs) {
    const k = clean(k0), v = clean(v0); if (!k) continue;
    if (NA(v)) { if (!seen.has(k)) { seen.set(k, null); na++; } continue; }
    if (seen.get(k) === v) continue;
    if (seen.get(k) === null) na--;              // 앞에서 해당없음으로 센 같은 항목에 값이 있었다
    seen.set(k, v); out.push(`${k}\t${v}`);
  }
  return { f: out, na: Math.max(0, na) };
}

/* 화면 표에서 항목·값 짝 읽기: 기본정보 표(승강기번호·모델 …)와 제원 표(정격전류·매다는장치 …) */
const readTables = () => {
  const txt = e => (e.innerText || e.textContent || "").replace(/\s+/g, " ").trim();
  const pairsOf = t => { const out = []; t.querySelectorAll("tr").forEach(tr => { const c = [...tr.children]; for (let i = 0; i < c.length; i++) if (c[i].tagName === "TH" && c[i + 1] && c[i + 1].tagName === "TD") out.push([txt(c[i]), txt(c[i + 1])]); }); return out; };
  const all = [...document.querySelectorAll("table")].map(pairsOf);
  const basic = all.find(p => p.some(([k]) => /^승강기모델$|^검사유효일자$/.test(k))) || [];
  const spec = all.filter(p => p.length >= 10 && p.some(([k]) => /정격전류|전동기용량|매다는장치/.test(k))).sort((a, b) => b.length - a.length)[0] || [];
  return { no: (basic.find(([k]) => k === "승강기번호") || [])[1] || "", spec };
};

export const SHARDS = 10, shardOf = no => `cache/elvspec${Number(String(no).slice(-1)) % SHARDS}`;
/* 열 개 문서를 합쳐 읽기 → {items, exists: Set(문서 경로)} */
export async function readSpecItems(db) {
  const docs = await Promise.all(Array.from({ length: SHARDS }, (_, i) => db.doc(`cache/elvspec${i}`).get()));
  const items = {}, exists = new Set();
  docs.forEach((d, i) => { const x = d.data(); if (x) { exists.add(`cache/elvspec${i}`); Object.assign(items, x.items || {}); } });
  return { items, exists };
}

export async function fetchSpecs(page, { db, nos, onlyNew = false, log = console.log }) {
  const { items, exists } = await readSpecItems(db);
  const want = teamNos(nos), wantSet = new Set(want);
  const todo = pendingNos(want, items, Date.now(), onlyNew);
  const stale = Object.keys(items).filter(k => !wantSet.has(k));                    // 팀 현장에서 빠진 번호는 지운다
  const t0 = Date.now(), left = () => SPEC.budget - (Date.now() - t0);
  const stat = { done: 0, miss: 0, err: 0, bld: 0 };
  const put = {};                                                                    // 이번에 바뀐 것만 합쳐 쓴다
  const save = async () => {
    const by = {};
    for (const k of Object.keys(put)) (by[shardOf(k)] ||= []).push([k, put[k]]);
    for (const k of stale.splice(0)) (by[shardOf(k)] ||= []).push([k, admin.firestore.FieldValue.delete()]);
    for (const [path, list] of Object.entries(by)) {
      const ref = db.doc(path);
      if (!exists.has(path)) {
        await ref.set({ at: admin.firestore.FieldValue.serverTimestamp(), items: Object.fromEntries(list.filter(([, v]) => !(v instanceof admin.firestore.FieldValue))) });
        exists.add(path);
      } else {
        const args = list.flatMap(([k, v]) => [new admin.firestore.FieldPath("items", k), v]);
        await ref.update("at", admin.firestore.FieldValue.serverTimestamp(), ...args);
      }
    }
    for (const k of Object.keys(put)) delete put[k];
  };
  log(`spec: team ${want.length}, cached ${want.filter(n => items[n] && !items[n].miss).length}, to fetch ${todo.length}`);
  if (!todo.length) { await save(); return { ...stat, left: 0, total: want.length, have: want.filter(n => items[n] && !items[n].miss).length, missAll: want.filter(n => items[n]?.miss).length }; }

  // 그림·글꼴은 받지 않는다 (사이트 부담·시간 줄이기)
  await page.route(/\.(png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|mp4)(\?|$)/i, r => r.abort()).catch(() => {});
  // 제원 응답(관리번호 → 받은 시각)을 기억해 두고, 표가 그 호기로 바뀌었는지 확인하는 데 쓴다
  let specAt = 0, bldAt = 0, debugged = false;                                       // 마지막 제원 응답 시각, 건물 화면을 연 시각
  const onRes = async r => {
    if (!/\/opensql\/opensql/.test(r.url())) return;
    try { const j = await r.json(), row = j?.ds_list?.[0]; if (row && "SPEC_ITEM_NAME" in row) specAt = Date.now(); } catch (_) {}
  };
  page.on("response", onRes);
  let dialogs = 0, debugSearch = false;
  const onDialog = () => { dialogs++; };                                            // 알림창은 elv-schedule.mjs 가 닫는다
  page.on("dialog", onDialog);
  const path = () => new URL(page.url()).pathname;
  const loggedOut = () => /\/login\//i.test(path());

  async function openList() {
    const ok = await page.evaluate(() => {
      const el = [...document.querySelectorAll("a")].find(e => /^유지관리\s*현장\s*관리$/.test((e.textContent || "").trim()) && /moveMenu/i.test((e.getAttribute("onclick") || "") + (e.getAttribute("href") || "")));
      document.querySelectorAll("[data-elv-spec]").forEach(x => x.removeAttribute("data-elv-spec"));
      if (el) el.setAttribute("data-elv-spec", "1"); return !!el;
    }).catch(() => false);
    if (!ok) throw new Error("유지관리 현장 관리 메뉴를 찾지 못함");
    await Promise.all([page.waitForURL(/MendngrSptBldL\.do/, { timeout: 40000 }), page.evaluate(() => document.querySelector("[data-elv-spec]").click())]);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForSelector("#elevatorNo", { state: "attached", timeout: 20000 });
  }
  // 번호로 건물을 찾아 건물 화면을 연다. 유지관리 현장 목록에 없으면 false
  async function openBuilding(no) {
    if (!/MendngrSptBldL\.do/.test(page.url())) await openList();
    await page.fill("#elevatorNo", no.padStart(7, "0"));
    // 검색 결과: fn_search() 뒤 처음 오는 selectData 응답. 결과가 없는 번호(우리 업체 유지관리가 아닌 호기 등)는
    // 응답 모양이 다르거나 알림창만 뜨고 응답이 없기도 해서, 어떤 응답이든 받고 15초 안에 없으면 '못 찾음'으로 본다
    const resp = page.waitForResponse(r => /\/comm\/wcc\/selectData\.do/.test(r.url()), { timeout: 15000 }).catch(() => null);
    const d0 = dialogs;
    await page.evaluate(() => fn_search());
    const r = await resp;
    const j = r ? await r.json().catch(() => null) : null;
    const list = Array.isArray(j?.resultMap?.list) ? j.resultMap.list : [];
    if (!r && !debugSearch) { debugSearch = true; log(`spec debug: search no response, dialogs ${dialogs - d0}, rows ${await page.locator("#buld_tblList tbody tr").count().catch(() => -1)}`); }
    const b = list.find(x => x.buldMgtNo1 && x.buldMgtNo2);
    if (!b) return false;
    await page.waitForTimeout(SPEC.pauseBuld);
    bldAt = Date.now();
    await Promise.all([page.waitForURL(/AdmBuldR\.do/, { timeout: 40000 }), page.evaluate(([a, c]) => fnSelectBuldR(a, c), [String(b.buldMgtNo1), String(b.buldMgtNo2)])]);
    await page.waitForFunction(() => (document.querySelector("#selectElvtr")?.options.length || 0) > 0, null, { timeout: 30000 });
    stat.bld++;
    return true;
  }
  // 지금 건물 화면의 호기 목록: 번호 → 관리번호("m1,m2")
  const unitsHere = () => !/AdmBuldR\.do/.test(page.url()) ? Promise.resolve([]) : page.evaluate(() => {
    const s = document.querySelector("#selectElvtr"); if (!s) return [];
    return [...s.options].map(o => { const m = o.text.match(/\[(\d{4})-?(\d{3})\]/); return m ? [(m[1] + m[2]).replace(/^0+/, ""), o.value] : null; }).filter(Boolean);
  }).catch(() => []);
  // 호기 하나: 고르고(이미 그 호기면 그대로) 제원 표가 그 호기로 바뀔 때까지 기다려 읽는다
  async function readUnit(no, val) {
    const key = mgt(val), since = Date.now();
    const sel = mgt(await page.evaluate(() => document.querySelector("#selectElvtr").value));
    let switched = sel !== key, from = switched ? since : bldAt, t = null, thin = 0;
    if (switched) await page.selectOption("#selectElvtr", val);
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(400);
      if (!switched && i === 20 && specAt < from) { from = Date.now(); switched = true; await page.selectOption("#selectElvtr", val); }   // 화면을 열 때 받은 것을 놓쳤으면 다시 고른다
      if (specAt < from) continue;
      t = await page.evaluate(readTables);
      if (normNo(t.no) !== no) { thin = 0; continue; }
      if (t.spec.length >= 10) { await page.waitForTimeout(400); return (await page.evaluate(readTables)).spec; }
      if (++thin >= 8) return t.spec;                                                  // 제원 응답은 왔는데 표가 비어 있다(정보센터에 제원이 없는 호기)
    }
    if (!debugged) {                                                                   // 한 번만: 무엇이 안 맞았는지 모양만 (숫자는 9)
      debugged = true; const sh = v => String(v ?? "").replace(/\d/g, "9").slice(0, 30);
      log(`spec debug: sel ${sh(sel)} val ${sh(val)} switched ${switched} specSeen ${specAt >= from} tableNo ${sh(t?.no)} match ${normNo(t?.no) === no} pairs ${t?.spec.length ?? "-"}`);
    }
    throw new Error("제원 표가 바뀌지 않음");
  }

  let errRun = 0;
  const queue = [...todo], doneSet = new Set(), missSet = new Set(want.filter(n => items[n]?.miss));
  while (queue.length && left() > 30e3) {
    const no = queue[0];
    try {
      if (loggedOut()) throw Object.assign(new Error("로그인이 풀림"), { stop: true });
      let here = new Map(await unitsHere());
      if (!here.has(no)) {
        const found = await openBuilding(no);
        here = new Map(found ? await unitsHere() : []);
        if (!here.has(no)) { put[no] = { at: Date.now(), miss: 1 }; stat.miss++; missSet.add(no); queue.shift(); errRun = 0; continue; }
      }
      // 이 건물에서 가져올 호기를 모두 (지금 번호 먼저)
      for (const n of [no, ...queue.filter(x => x !== no && here.has(x))]) {
        if (left() < 15e3) break;
        const pairs = await readUnit(n, here.get(n));
        put[n] = { at: Date.now(), ...slimSpec(pairs) }; stat.done++; doneSet.add(n); missSet.delete(n);
        queue.splice(queue.indexOf(n), 1);
        await page.waitForTimeout(SPEC.pauseUnit);
      }
      errRun = 0;
      if (Object.keys(put).length >= 20) await save();                               // 중간중간 저장 (도중에 멈춰도 받은 건 남게)
    } catch (e) {
      stat.err++; errRun++;
      log("spec error: " + String(e.message || e).split("\n")[0].replace(/\d{3,}/g, "###").slice(0, 90));
      if (e.stop || errRun >= 3) break;                                               // 연달아 실패하면 이번엔 그만 (다음 실행에서)
      queue.push(queue.shift());                                                     // 이 번호는 뒤로 미루고
      await page.waitForTimeout(3000);
      await openList().catch(() => {});
    }
  }
  page.off("response", onRes);
  page.off("dialog", onDialog);
  await save();
  const have = want.filter(n => doneSet.has(n) || (items[n] && !items[n].miss)).length;
  const res = { ...stat, left: queue.length, total: want.length, have, missAll: missSet.size, sec: Math.round((Date.now() - t0) / 1000) };
  log(`spec: done ${res.done}, not found ${res.miss}, errors ${res.err}, buildings ${res.bld}, left ${res.left}, ${res.sec}s`);
  return res;
}
