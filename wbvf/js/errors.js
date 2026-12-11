// LCD에 뜬 에러(ER_이름 [번호])를 찾아 설명(조건·동작·점검)을 붙임
//  에러표: 팀 서버(settings/wbvfErr)에만 두고 공개 저장소에는 넣지 않음.
//    점검 달력 앱에 팀원으로 로그인하면 이 폰 localStorage(wbvf.errTable)에 받아 두어 기계실에서도 씀
//    모양 { ver, src, list: [{ c: 번호, n: 이름, t: '관통일때' 같은 꼬리표, cond, act, check }], io: I/O 신호표 (io.js) }
//  폰에서 적거나 고친 설명은 localStorage(wbvf.errNotes)에 따로 두고 그쪽을 먼저 씀
//  찾는 순서: LCD의 [번호] → 이름. 같은 번호가 둘(표준·관통)이면 이름이 맞는 쪽
//  나누기 글 모양 (카톡 등으로 주고받기):
//    ER_RMS_COMM
//    조건: RMS 통신 이상
//    점검: ...
//      둘째 줄

export const FIELDS = [
  ["cond", "조건"],
  ["act", "동작"],
  ["check", "점검"],
];

const hasText = (n) => !!n && FIELDS.some(([k]) => (n[k] || "").trim());
// 이름 비교용: 대문자, 띄어쓰기·'_' 없앰 ("ER_RUNA OFF" = "ER_RUNA_OFF")
export const normName = (s) => String(s || "").toUpperCase().replace(/[\s_]+/g, "");

// LCD 네 줄에서 에러 찾기 → [{ name, num, cut, maybe, state }]
//  고장 이력 화면(FAULT HISTORY): "[4095]ER_HATCH2" 다음 줄 "CODE: 86, OFF" → 번호는 CODE 줄, [4095]는 기록 순번
//    ER_ 없는 이름(INSPECTION_ON)도 CODE 줄이 있으면 에러. state = ON/OFF
//  운행 화면: "ER_RMS_COMM    [136]" → 이름은 [번호] 앞까지(띄어쓰기 두 칸 이상이면 거기까지)
//  ER_ 없이 [번호]로 끝나는 줄(DISABLE_AUTO [040] 같은 것): maybe — 에러표에 이름이 맞는 것이 있을 때만 보임
//  cut: 이름이 줄 끝(20칸)에서 잘렸을 수 있음
const ER = /(?:^|[^A-Za-z0-9_])(ER_.*?)\s*(?:\[\s*(\d{1,3})\s*\]|$)/;
const BRACKET = /^\s*(\S.*?)\s*\[\s*(\d{1,3})\s*\]\s*$/;
const CODE = /^\s*CODE\s*:\s*(\d{1,3})\s*(?:,\s*(ON|OFF))?/i;
const HIST = /^\s*(?:→\s*)?\[\s*\d+\s*\]\s*(\S.*?)\s*$/;
export function findErrors(lines) {
  const out = [];
  const seen = new Set();
  const used = new Set();
  const add = (e) => {
    const id = normName(e.name);
    if (id.length < 4 || seen.has(id)) return;
    seen.add(id);
    out.push(e);
  };
  lines.forEach((line, r) => {
    const c = r > 0 && line.match(CODE);
    if (!c) return;
    const above = lines[r - 1] || "";
    const h = above.match(HIST);
    if (!h && !/(?:^|[^A-Za-z0-9_])ER_/.test(above)) return;
    const name = (h ? h[1] : above.slice(above.indexOf("ER_"))).split(/\s{2,}/)[0].trim();
    used.add(r - 1);
    used.add(r);
    add({ name, num: String(Number(c[1])), cut: above.length >= 20 && above.trimEnd().length >= 20, maybe: false, state: (c[2] || "").toUpperCase() });
  });
  lines.forEach((line, r) => {
    if (used.has(r)) return;
    let name;
    let num;
    let maybe = false;
    const m = line.match(ER);
    if (m) {
      name = m[1].split(/\s{2,}/)[0].trim();
      num = m[2];
    } else {
      const b = line.match(BRACKET);
      if (!b) return;
      name = b[1].split(/\s{2,}/).pop().trim();
      num = b[2];
      maybe = true;
    }
    const cut = !num && line.trimEnd().length >= line.length && line.length >= 20;
    add({ name, num: num ? String(Number(num)) : "", cut, maybe, state: "" });
  });
  return out;
}

// 에러표 → 번호·이름으로 찾기 쉽게
export function buildIndex(list = []) {
  const byCode = new Map();
  const byName = new Map();
  for (const e of list) {
    if (!e || !e.n || !hasText(e)) continue;
    const c = Number(e.c);
    if (!byCode.has(c)) byCode.set(c, []);
    byCode.get(c).push(e);
    const k = normName(e.n);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(e);
  }
  return { byCode, byName, size: list.length };
}
export const EMPTY_INDEX = buildIndex([]);

export const nameFits = (a, b) => {
  const x = normName(a);
  const y = normName(b);
  return !!x && !!y && (x === y || y.startsWith(x) || x.startsWith(y));
};

// 에러표에서 이 에러의 항목 찾기
//  1) 번호가 같고 이름도 맞는 것 2) 이름이 똑같은 것(번호가 다르면 이름을 믿음)
//  3) 번호만 맞는 것 — 이름이 매뉴얼과 조금 달라도(ER_MC1_OFF ↔ ER_ MC1/MC3 _OFF, INSPECTION_ON ↔ INSPECT_SWITCH_ON)
//  4) 줄 끝에서 잘린 이름은 앞이 같은 것이 하나뿐일 때만
export function resolve(err, index = EMPTY_INDEX) {
  const cands = err.num ? index.byCode.get(Number(err.num)) || [] : [];
  const fit = cands.find((e) => nameFits(err.name, e.n));
  if (fit) return fit;
  const k = normName(err.name);
  const exact = index.byName.get(k);
  if (exact) return exact.find((e) => String(e.c) === err.num) || exact[0];
  if (cands.length && !err.maybe) return cands[0];
  if (err.cut) {
    const keys = [...index.byName.keys()].filter((n) => n.startsWith(k));
    if (keys.length === 1) return index.byName.get(keys[0])[0];
  }
  return null;
}

function ownOf(own, ...names) {
  for (const name of names) {
    if (!name) continue;
    const k = normName(name);
    const key = Object.keys(own).find((x) => normName(x) === k && hasText(own[x]));
    if (key) return key;
  }
  return null;
}

// 설명 찾기: 폰에 적은 것 → 에러표 → { key, note, own, entry } 또는 null
export function lookup(err, own = {}, index = EMPTY_INDEX) {
  const entry = resolve(err, index);
  const ownKey = ownOf(own, entry && entry.n, err.name);
  if (ownKey) return { key: ownKey, note: own[ownKey], own: true, entry };
  if (entry) return { key: entry.n, note: entry, own: false, entry };
  return null;
}

export function exportText(notes) {
  return Object.entries(notes).filter(([, n]) => hasText(n)).map(([name, n]) => [
    name,
    ...FIELDS.filter(([k]) => (n[k] || "").trim())
      .map(([k, label]) => `${label}: ` + n[k].trim().split("\n").map((l) => l.trim()).join("\n  ")),
  ].join("\n")).join("\n\n");
}

// 나누기 글 읽기 → { 이름: { cond, act, check } }. 모르는 줄은 앞 칸에 이어 붙임
export function parseText(text) {
  const out = {};
  let cur = null;
  let field = null;
  const head = /^\[?(ER_[A-Za-z0-9_][^\[\]():：]*?)\]?(?:\s*[\[(]\s*\d+\s*[\])])?\s*$/;
  for (const raw of String(text).replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) { field = null; continue; }
    const h = line.match(head);
    if (h) {
      cur = out[h[1].trim()] = { cond: "", act: "", check: "" };
      field = null;
      continue;
    }
    if (!cur) continue;
    const f = FIELDS.find(([, label]) => new RegExp(`^${label}\\s*[:：]`).test(line));
    if (f) {
      field = f[0];
      const v = line.replace(/^[^:：]*[:：]\s*/, "");
      cur[field] = cur[field] ? cur[field] + "\n" + v : v;
    } else if (field) {
      cur[field] += "\n" + line;
    }
  }
  for (const k of Object.keys(out)) if (!hasText(out[k])) delete out[k];
  return out;
}

// 받아 온(또는 고친) 설명을 폰 설명에 합침. 에러표와 같은 것은 따로 두지 않음 → { own, added, changed }
export function mergeNotes(own, incoming, index = EMPTY_INDEX) {
  const next = { ...own };
  let added = 0;
  let changed = 0;
  const same = (a, b) => !!a && !!b && FIELDS.every(([k]) => (a[k] || "").trim() === (b[k] || "").trim());
  for (const [k, n] of Object.entries(incoming)) {
    const err = { name: k, num: "", cut: false, maybe: false };
    const before = lookup(err, next, index);
    if (before && same(before.note, n)) continue;
    const ownKey = ownOf(next, k);
    if (ownKey) delete next[ownKey];
    const entry = resolve(err, index);
    if (!(entry && same(entry, n))) next[k] = { cond: n.cond || "", act: n.act || "", check: n.check || "" };
    if (before) changed++; else added++;
  }
  return { own: next, added, changed };
}

// 저장된 에러표 읽기 (깨졌으면 없는 것으로)
export function readTable(raw) {
  try {
    const t = JSON.parse(raw);
    if (t && Array.isArray(t.list)) {
      return { ver: t.ver || 0, src: String(t.src || ""), list: t.list, io: t.io && typeof t.io === "object" ? t.io : null };
    }
  } catch (e) { /* 없음 */ }
  return null;
}
