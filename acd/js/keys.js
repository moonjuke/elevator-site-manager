// SVT 키패드: 키 배치와 키마다 보낼 바이트
// 배치는 실물 SVT 사진·ACD3 SVT 교안 그대로 (4칸 × 4줄, 왼쪽 열 MODULE/FUNCTION ▲/SET ▼/청록 SHIFT ⇕ 키)
// 숫자 키 아래 청록 띠는 SHIFT 다음에 누르면 되는 기능 (예: SHIFT + CLEAR = ENTER),
// 띠 오른쪽 글자 A~F(4~9 키)는 16진 입력용으로 보임 (hex)
// 바이트는 아직 현장 확인 전. 공개 단서(키는 ASCII 글자)에 맞춘 추정값이고,
// 설정 화면에서 키마다 바꿔 이 폰에 저장할 수 있음. 기록이 오면 DEFAULT_BYTES만 고치면 됨

// 화면에 놓는 순서. shift: SHIFT 다음에 누를 때의 기능 (없으면 null)
export const KEYS = [
  { id: "MODULE", label: "MODULE", kind: "fn", shift: null },
  { id: "7", label: "7", shift: { id: "DISP_STATE", label: "DISP STATE" }, hex: "D" },
  { id: "8", label: "8", shift: { id: "ENT_CALL", label: "ENT CALL" }, hex: "E" },
  { id: "9", label: "9", shift: { id: "TEST", label: "TEST" }, hex: "F" },
  { id: "FUNCTION", label: "FUNCTION", mark: "▲", kind: "fn", shift: null },
  { id: "4", label: "4", shift: { id: "DISP_IN", label: "DISP IN" }, hex: "A" },
  { id: "5", label: "5", shift: { id: "SEL_OUT", label: "SEL OUT" }, hex: "B" },
  { id: "6", label: "6", shift: { id: "SHIFT_6", label: "" }, hex: "C" },
  { id: "SET", label: "SET", mark: "▼", kind: "fn", shift: null },
  { id: "1", label: "1", shift: { id: "ON", label: "ON" } },
  { id: "2", label: "2", shift: { id: "UP", label: "UP" } },
  { id: "3", label: "3", shift: { id: "DOWN", label: "DOWN" } },
  { id: "SHIFT", label: "", mark: "⇕", kind: "mod", shift: null },
  { id: "0", label: "0", shift: { id: "OFF", label: "OFF" } },
  { id: "GO_ON", label: "GO ON", kind: "word", shift: { id: "GO_BACK", label: "GO BACK" } },
  { id: "CLEAR", label: "CLEAR", kind: "word", shift: { id: "ENTER", label: "ENTER" } },
];

// 모든 기능 (설정 화면 목록, 이름 찾기용): 키 자체 + SHIFT 기능
export const FUNCS = [
  ...KEYS.map((k) => ({ id: k.id, label: k.id === "SHIFT" ? "SHIFT" : k.label })),
  ...KEYS.filter((k) => k.shift).map((k) => ({ id: k.shift.id, label: `SHIFT+${k.label}` + (k.shift.label || k.hex ? ` (${k.shift.label || k.hex})` : "") })),
];
export const keyById = (id) => KEYS.find((k) => k.id === id);
export const funcLabel = (id) => (FUNCS.find((f) => f.id === id) || { label: id }).label;

// 추정값 (미확인). 빈 문자열 = 보내지 않음
// SHIFT 기능이 빈칸이면: SHIFT 키 바이트 + 그 키 바이트를 차례로 보냄
export const DEFAULT_BYTES = {
  MODULE: "4D", FUNCTION: "46", SET: "53", SHIFT: "",
  GO_ON: "3E", CLEAR: "43",
  0: "30", 1: "31", 2: "32", 3: "33", 4: "34", 5: "35", 6: "36", 7: "37", 8: "38", 9: "39",
  GO_BACK: "3C", ENTER: "0D",
  DISP_STATE: "", ENT_CALL: "", TEST: "", DISP_IN: "", SEL_OUT: "", SHIFT_6: "",
  ON: "", UP: "", DOWN: "", OFF: "",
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

// 키를 누를 때 할 일: { func: 기능 id, bytes: 보낼 바이트 }
// shift: SHIFT를 먼저 눌러 둔 상태. overrides: 설정에서 바꾼 값 { id: "hex" }
export function encodeKey(id, { shift = false, overrides = {} } = {}) {
  const table = { ...DEFAULT_BYTES, ...overrides };
  const get = (fid) => parseBytes(table[fid] ?? "") || new Uint8Array(0);
  const key = keyById(id);
  if (shift && key && key.shift) {
    const own = get(key.shift.id);
    if (own.length) return { func: key.shift.id, bytes: own };
    const both = [...get("SHIFT"), ...get(id)];
    return { func: key.shift.id, bytes: Uint8Array.from(both) };
  }
  return { func: id, bytes: get(id) };
}
