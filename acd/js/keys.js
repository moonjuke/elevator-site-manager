// SVT 키패드: 키 배치와 키마다 보낼 바이트
// 바이트는 아직 현장 확인 전. 공개 단서(키는 ASCII 글자)에 맞춘 추정값이고,
// 설정 화면에서 키마다 바꿔 이 폰에 저장할 수 있음. 기록이 오면 DEFAULT_BYTES만 고치면 됨

// 화면에 놓는 순서 (4칸씩 5줄). span: 차지하는 칸 수
export const KEYS = [
  { id: "MODULE", label: "MODULE", kind: "fn" },
  { id: "FUNCTION", label: "FUNCTION", kind: "fn" },
  { id: "SET", label: "SET", kind: "fn" },
  { id: "SHIFT", label: "SHIFT", kind: "mod" },
  { id: "1", label: "1" }, { id: "2", label: "2" }, { id: "3", label: "3" },
  { id: "GO_ON", label: "GO ON", kind: "nav" },
  { id: "4", label: "4" }, { id: "5", label: "5" }, { id: "6", label: "6" },
  { id: "GO_BACK", label: "GO BACK", kind: "nav" },
  { id: "7", label: "7" }, { id: "8", label: "8" }, { id: "9", label: "9" },
  { id: "CLEAR", label: "CLEAR", kind: "clr" },
  { id: "DOT", label: "." }, { id: "0", label: "0" },
  { id: "ENTER", label: "ENTER", kind: "ent", span: 2 },
];

export const keyById = (id) => KEYS.find((k) => k.id === id);

// 추정값 (미확인). 빈 문자열 = 보내지 않음
export const DEFAULT_BYTES = {
  MODULE: "4D", FUNCTION: "46", SET: "53", SHIFT: "",
  GO_ON: "3E", GO_BACK: "3C", CLEAR: "43", ENTER: "0D", DOT: "2E",
  0: "30", 1: "31", 2: "32", 3: "33", 4: "34", 5: "35", 6: "36", 7: "37", 8: "38", 9: "39",
};

// "4D 0D", "4d0d", "0x4D,0x0D", "'M'" → 바이트 배열. 잘못되면 null
export function parseBytes(text) {
  const s = String(text ?? "").trim();
  if (!s) return new Uint8Array(0);
  const q = /^'(.*)'$/.exec(s) || /^"(.*)"$/.exec(s);
  if (q) {
    const out = [];
    for (const ch of q[1]) { const c = ch.charCodeAt(0); if (c > 0xFF) return null; out.push(c); }
    return Uint8Array.from(out);
  }
  const parts = s.replace(/0x/gi, " ").split(/[\s,]+/).filter(Boolean);
  const out = [];
  for (const p of parts) {
    if (!/^[0-9a-f]+$/i.test(p) || p.length % 2) return null;
    for (let i = 0; i < p.length; i += 2) out.push(parseInt(p.slice(i, i + 2), 16));
  }
  return Uint8Array.from(out);
}

export const toHex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");

// 키를 누를 때 보낼 바이트. overrides: 설정에서 바꾼 값 { id: "hex" }
// SHIFT를 누른 다음 키는 "SHIFT_<id>"로 따로 정할 수 있고, 없으면 보통 값
export function encodeKey(id, { shift = false, overrides = {} } = {}) {
  const table = { ...DEFAULT_BYTES, ...overrides };
  const text = shift && table["SHIFT_" + id] != null ? table["SHIFT_" + id] : table[id];
  return parseBytes(text ?? "") || new Uint8Array(0);
}
