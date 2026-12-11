// LCD에 뜬 I/O 표 줄(INPUT_1: 11010000, Fr_INV1: 01000000, MAX_FLR : 4)에 매뉴얼 신호 이름을 붙임
//  신호표는 에러표와 함께 팀 서버에만 두고 공개 저장소에는 넣지 않음 (wbvf.errTable 의 io)
//    모양 io = { src, legend,
//      rows: [ { k: "INPUT_1", g: 묶음 이름, p: 쪽, b: [8칸 — 왼쪽이 8번 비트, "이름(1)" / "이름(0)" / "이름" / "" / "-"], alt: { p, b } }
//            | { k: "MAX_FLR", g, p, d: 설명, alt: { p, d } } ],
//      terms: { "CNxx-n": { p, o: 다른 보드 단자, d: 신호 정의 } } }
//    alt = 같은 매뉴얼의 다른 쪽 표가 다를 때 그 표
//  LCD 줄 모양: "INPUT_1: 11010000" — 왼쪽 글자가 8번 비트 (매뉴얼 신호 순서 8 7 6 5 4 3 2 1)

// 줄 이름 비교용: 대문자, 영문·숫자·% 만 ("MAX SPEED" = "MAX_SPEED", "LOAD(%)" = "LOAD%")
export const ioKey = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9%]/g, "");

const LINE = /^\s*(?:→\s*)?([A-Za-z][^:]*?)\s*:\s*(\S.*?)\s*$/;
const BITS = /^[01](?:\s?[01]){7}$/;
const NUM = /^(-?\d+(?:\.\d+)?)\s*([A-Za-z%]*)$/;

// 신호표 → 줄 이름으로 찾기 쉽게
export function buildIo(io) {
  const rows = new Map();
  if (io && Array.isArray(io.rows)) {
    for (const r of io.rows) {
      if (!r || !r.k) continue;
      if (Array.isArray(r.b) ? r.b.length !== 8 : !r.d) continue;
      rows.set(ioKey(r.k), r);
    }
  }
  return {
    rows,
    terms: (io && io.terms) || {},
    legend: (io && io.legend) || "",
    src: (io && io.src) || "",
    size: rows.size,
  };
}
export const EMPTY_IO = buildIo(null);

// LCD 네 줄에서 신호표에 있는 줄 찾기 → [{ k, row, line, bits } | { k, row, line, value, unit }]
export function findIo(lines, idx = EMPTY_IO) {
  const out = [];
  if (!idx.size) return out;
  const seen = new Set();
  lines.forEach((line, r) => {
    const m = String(line || "").match(LINE);
    if (!m) return;
    const key = ioKey(m[1]);
    const row = idx.rows.get(key);
    if (!row || seen.has(key)) return;
    if (Array.isArray(row.b)) {
      if (!BITS.test(m[2])) return;
      seen.add(key);
      out.push({ k: m[1].trim(), row, line: r, bits: m[2].replace(/\s/g, "") });
    } else {
      const n = m[2].match(NUM);
      if (!n) return;
      seen.add(key);
      out.push({ k: m[1].trim(), row, line: r, value: n[1], unit: n[2] });
    }
  });
  return out;
}

// 표 한 칸 읽기: "AB(1)" → { name: "AB", act: "1" }, "CN1-2 (CN2-2)" → { name: "CN1-2", sub: "CN2-2" }
export function cellOf(s) {
  let t = String(s || "").trim();
  if (!t || t === "-") return { name: "", act: "", sub: "" };
  let act = "";
  const a = t.match(/^(.*?)\s*\(([01])\)$/);
  if (a) { t = a[1]; act = a[2]; }
  let sub = "";
  const p = t.match(/^(.*?)\s*\(([^()]+)\)$/);
  if (p) { t = p[1]; sub = p[2]; }
  return { name: t.trim(), act, sub: sub.trim() };
}

const same = (a, b) => ioKey(cellOf(a).name) === ioKey(cellOf(b).name) && cellOf(a).act === cellOf(b).act;

// 다른 쪽 표와 다른 칸 → [{ bit: 8~1, alt: "UCM(1)" }]
export function diffBits(row) {
  if (!row || !row.alt || !Array.isArray(row.alt.b) || !Array.isArray(row.b)) return [];
  const out = [];
  row.b.forEach((s, i) => {
    const o = row.alt.b[i];
    if (!same(s, o)) out.push({ bit: 8 - i, alt: cellOf(o).name ? String(o).trim() : "" });
  });
  return out;
}

// 단자 칸(CNxx-n)의 매뉴얼 신호 정의
export function termOf(name, terms = {}) {
  const m = String(name || "").match(/^CN\d+-\d+/i);
  return m ? terms[m[0].toUpperCase()] || null : null;
}

// 에러표에서 이 신호 이름이 나오는 곳 → [{ c, n, t, lines: [...] }]
//  다른 표 줄 이름(INPUT_2, Fr_INV3 …)만 적힌 줄은 뺌 (같은 신호 이름이 두 줄에 있을 때 엉뚱한 줄 것을 안 보이게)
export function mentions(name, rowKey, list = [], keys = []) {
  const n = String(name || "").trim();
  if (n.length < 2 || !Array.isArray(list)) return [];
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = (s) => new RegExp(`(?<![A-Za-z0-9_])${escRe(s)}(?![A-Za-z0-9_])`);
  const me = word(n);
  const mine = word(rowKey);
  const others = keys.filter((k) => ioKey(k) !== ioKey(rowKey)).map(word);
  const out = [];
  for (const e of list) {
    if (!e || !e.n) continue;
    const got = [];
    for (const f of ["cond", "act", "check"]) {
      for (const raw of String(e[f] || "").split("\n")) {
        const line = raw.trim();
        if (!line || !me.test(line) || got.includes(line)) continue;
        if (!mine.test(line) && others.some((o) => o.test(line))) continue;
        got.push(line);
      }
    }
    if (got.length) out.push({ c: e.c, n: e.n, t: e.t || "", lines: got });
  }
  return out;
}
