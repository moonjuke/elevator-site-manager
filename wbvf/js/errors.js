// LCD에 뜬 에러(ER_이름 [번호])를 찾아 설명(조건·동작·점검)을 붙임
//  기본 설명은 아래 BUILTIN, 폰에서 적거나 고친 설명은 localStorage(wbvf.errNotes)에 따로 두고 그쪽을 먼저 씀
//  나누기 글 모양 (카톡 등으로 주고받기):
//    ER_P24V_OFF
//    조건: 24V 전원 신호 없음
//      (감지 조건 유지 시간: 50ms)
//    동작: ...
//    점검: ...

export const FIELDS = [
  ["cond", "조건"],
  ["act", "동작"],
  ["check", "점검"],
];

// 기본 설명 (현장 단말기 화면에서 옮겨 적은 것)
export const BUILTIN = {
  ER_P24V_OFF: {
    cond: "24V 전원 신호 없음\n(감지 조건 유지 시간: 50ms)",
    act: "주행 중 발생 시: 비상 정지\n정지 상태에서 발생 시: 기동 불능",
    check: "전기도면 COL. 2A 참고하여 PS1의 AC220V 입력(A220, B220) 및 P24V 출력 전압 점검",
  },
};

const NAME = "ER_[A-Za-z0-9_]+";
// 앞 글자가 영문·숫자·'_'이면 에러가 아님 (OVER_LOAD 의 ER_LOAD 같은 것)
const FIND = new RegExp(`(?:^|[^A-Za-z0-9_])(${NAME})(\\s*\\[\\s*(\\d+)\\s*\\])?`, "g");

// LCD 네 줄에서 에러 찾기 → [{ name, num, cut }] (같은 이름은 한 번만)
//  cut: 이름이 줄 끝(20칸)에서 잘렸을 수 있음
export function findErrors(lines) {
  const out = [];
  const seen = new Set();
  for (const line of lines) {
    FIND.lastIndex = 0;
    let m;
    while ((m = FIND.exec(line))) {
      const name = m[1].toUpperCase();
      if (name.length < 4 || seen.has(name)) continue;
      seen.add(name);
      const end = m.index + m[0].length;
      out.push({ name, num: m[3] ? String(Number(m[3])) : "", cut: !m[2] && end >= line.length });
    }
  }
  return out;
}

const hasText = (n) => !!n && FIELDS.some(([k]) => (n[k] || "").trim());

// 이름으로 설명 찾기: 폰에 적은 것 → 기본. 줄 끝에서 잘린 이름은 앞이 같은 것이 하나뿐일 때만
//  → { key, note, own } 또는 null
export function lookup(err, own = {}, builtin = BUILTIN) {
  const get = (k) => (hasText(own[k]) ? { key: k, note: own[k], own: true }
    : hasText(builtin[k]) ? { key: k, note: builtin[k], own: false } : null);
  const exact = get(err.name);
  if (exact || !err.cut) return exact;
  const keys = [...new Set([...Object.keys(own), ...Object.keys(builtin)])]
    .filter((k) => k.startsWith(err.name) && get(k));
  return keys.length === 1 ? get(keys[0]) : null;
}

// 폰에 적은 것과 기본을 합친 전체 (폰에 적은 것이 이김), 이름 순
export function allNotes(own = {}, builtin = BUILTIN) {
  const out = {};
  for (const k of Object.keys(builtin)) if (hasText(builtin[k])) out[k] = builtin[k];
  for (const k of Object.keys(own)) if (hasText(own[k])) out[k] = own[k];
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

export function exportText(notes) {
  return Object.entries(notes).map(([name, n]) => [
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
  const head = new RegExp(`^\\[?(${NAME})\\]?(?:\\s*[\\[(]\\s*\\d+\\s*[\\])])?\\s*$`);
  for (const raw of String(text).replace(/\r/g, "").split("\n")) {
    const line = raw.trim();
    if (!line) { field = null; continue; }
    const h = line.match(head);
    if (h) {
      cur = out[h[1].toUpperCase()] = { cond: "", act: "", check: "" };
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

// 받아 온 설명을 폰 설명에 합침. 기본과 같은 것은 따로 두지 않음 → { own, added, changed }
export function mergeNotes(own, incoming, builtin = BUILTIN) {
  const next = { ...own };
  let added = 0;
  let changed = 0;
  const same = (a, b) => !!a && !!b && FIELDS.every(([k]) => (a[k] || "").trim() === (b[k] || "").trim());
  for (const [k, n] of Object.entries(incoming)) {
    const before = lookup({ name: k, cut: false }, next, builtin);
    if (before && same(before.note, n)) continue;
    if (same(builtin[k], n)) delete next[k];
    else next[k] = { cond: n.cond || "", act: n.act || "", check: n.check || "" };
    if (before) changed++; else added++;
  }
  return { own: next, added, changed };
}
