// 도움말(help.txt) 읽기 — PC 프로그램 오른쪽 HELP 칸과 같은 글을 보여 주고,
// 줄에 적힌 키를 누르면 보내는 버튼으로 만듦
//   "이름 : 키"      (오른쪽이 영문·숫자·기호뿐)  → 이름 + 키 버튼 (예: 에러 확인 : F)
//   "키 : 설명"      (왼쪽이 띄어쓰기 없는 영문)   → 키 버튼 + 설명 (예: P1 : 설명)
//   "1. 키 … 설명"  (한글 앞의 영문 덩어리)       → 키 버튼 + 나머지 글
//   "…Link" 다음 줄이 http(s) 주소                 → 바로가기 (PC 프로그램과 같음)
// 키 버튼은 띄어쓰기로 나눈 덩어리마다 하나 (예: "C Y" → C, Y). 버튼은 그 글자만 보내고 Enter는 안 붙임
// 도움말 글은 공개 저장소에 넣지 않음: 이 폰에 불러오거나(파일·고치기) 팀 서버에서 받음

const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7A3]/;
const ASCII_KEYS = /^[\x21-\x7E]+(?:\s+[\x21-\x7E]+)*$/;

export const isUrl = (s) => /^https?:\/\//i.test(s);
const tokens = (s) => s.trim().split(/\s+/).filter(Boolean);

export function parseHelp(text) {
  const lines = String(text ?? "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t) { items.push({ type: "gap" }); continue; }
    const next = (lines[i + 1] ?? "").trim();
    if (t.endsWith("Link") && isUrl(next)) {
      items.push({ type: "link", text: t, url: next });
      i++;
      continue;
    }
    if (isUrl(t)) { items.push({ type: "link", text: t, url: t }); continue; }
    items.push(lineItem(t));
  }
  // 앞뒤·겹친 빈 줄 정리
  const out = [];
  for (const it of items) {
    if (it.type === "gap" && (!out.length || out[out.length - 1].type === "gap")) continue;
    out.push(it);
  }
  while (out.length && out[out.length - 1].type === "gap") out.pop();
  return out;
}

function lineItem(t) {
  const m = /^(.*?)\s+:\s*(.*)$/.exec(t) || /^(.*?):\s+(.*)$/.exec(t);
  if (m) {
    const left = m[1].trim(), right = m[2].trim();
    if (right && ASCII_KEYS.test(right) && left) return { type: "cmd", label: left, keys: tokens(right), text: t };
    if (left && /^[\x21-\x7E]+$/.test(left) && right) return { type: "key", keys: [left], desc: right, text: t };
  }
  // "1. #geheim", "2. H R 을 눌러 …", "3. P40 을 입력하여 …"
  const n = /^(\d+[.)]\s*)?(.*)$/.exec(t);
  const body = n[2];
  const h = body.search(HANGUL);
  const head = (h < 0 ? body : body.slice(0, h)).trim();
  if (head && ASCII_KEYS.test(head)) {
    const rest = h < 0 ? "" : body.slice(h).trim();
    return { type: "step", num: (n[1] || "").trim(), keys: tokens(head), desc: rest, text: t };
  }
  return { type: "text", text: t };
}

// 파일 바이트 → 글: UTF-8이 아니면 한글 윈도 메모장(EUC-KR/CP949)으로 읽음
export function decodeHelp(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b).replace(/^\uFEFF/, "");
  } catch (e) {
    return new TextDecoder("euc-kr").decode(b);
  }
}

// 이 폰에 둔 도움말: 직접 불러오거나 고친 것(cpi.help)이 팀 것(cpi.helpTeam, 점검 달력 앱이 받아 둠)보다 먼저
export const HELP_KEY = "cpi.help";
export const TEAM_HELP_KEY = "cpi.helpTeam";

export function readHelp(storage) {
  const own = safeJson(storage.getItem(HELP_KEY));
  if (own && typeof own.text === "string") return { ...own, from: "phone" };
  const team = safeJson(storage.getItem(TEAM_HELP_KEY));
  if (team && typeof team.text === "string" && team.text.trim()) return { ...team, from: "team" };
  return null;
}

function safeJson(s) {
  try { return s ? JSON.parse(s) : null; } catch (e) { return null; }
}
