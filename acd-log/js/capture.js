// 통신 기록: 받은 바이트를 '쉬는 시간'으로 묶어 한 덩어리(프레임)로, 보낸 바이트·설정 바꿈·메모와 함께 시간순으로 보관
// 화면 표시와 파일 저장에 쓰는 글자 모양도 여기서 만듦 (브라우저 없이 시험할 수 있게)
import { formatTime, cleanSite } from "../../wbvf/js/record.js";

const FRAME_CAP = 64;

export class Capture {
  constructor({ gapMs = 20, maxFrameBytes = 256, maxBytes = 4_000_000 } = {}) {
    this.gapMs = gapMs;
    this.maxFrameBytes = maxFrameBytes;
    this.maxBytes = maxBytes;
    this.clear();
  }

  clear() {
    this.events = [];
    this.rxBytes = 0;
    this.txBytes = 0;
    this.errPackets = 0;
    this.storedBytes = 0;
    this.dropped = 0; // 개수 제한으로 빠진 앞쪽 기록 수
    this.startedAt = 0;
    this.seq = 0;
    this.open = new Map(); // 통로별로 아직 이어 붙일 수 있는 덩어리
  }

  get length() { return this.events.length; }

  push(ev) {
    if (!this.startedAt) this.startedAt = ev.t;
    ev.id = ++this.seq;
    this.events.push(ev);
    while (this.storedBytes > this.maxBytes && this.events.length > 1) {
      const old = this.events.shift();
      old.gone = true;
      if (old.len) this.storedBytes -= old.len;
      this.dropped++;
    }
    return ev;
  }

  // 받은 바이트. 같은 통로(ch: A, B)의 앞 덩어리와 설정이 같고 gapMs 안에 이어 오면 붙임
  // (통로가 둘이면 A·B 덩어리가 엇갈려 와도 각자 이어 붙음)
  // 돌려줌: { ev, isNew }
  rx(t, bytes, line, errPackets = 0, ch = "A") {
    this.rxBytes += bytes.length;
    this.errPackets += errPackets;
    this.storedBytes += bytes.length;
    const last = this.open.get(ch);
    if (last && last.line === line && t - last.tEnd <= this.gapMs
        && last.len + bytes.length <= this.maxFrameBytes && !last.gone) {
      append(last, bytes);
      last.tEnd = t;
      last.err += errPackets;
      return { ev: last, isNew: false };
    }
    const ev = { t, tEnd: t, kind: "rx", ch, line, buf: new Uint8Array(Math.max(FRAME_CAP, bytes.length)), len: 0, err: errPackets };
    append(ev, bytes);
    this.open.set(ch, ev);
    return { ev: this.push(ev), isNew: true };
  }

  // 보낸 바이트. 그 통로에서 받던 덩어리는 끝냄 (대답이 새 줄로 보이게)
  tx(t, bytes, line, note = "", ch = "A") {
    this.txBytes += bytes.length;
    this.storedBytes += bytes.length;
    this.open.delete(ch);
    const b = Uint8Array.from(bytes);
    return this.push({ t, kind: "tx", ch, line, buf: b, len: b.length, note });
  }

  // kind: note(메모·표시), cfg(설정 바꿈), sys(접속·해제·오류)
  note(t, text, kind = "note") {
    return this.push({ t, kind, text });
  }
}

function append(ev, bytes) {
  if (ev.len + bytes.length > ev.buf.length) {
    const nb = new Uint8Array(Math.max(ev.buf.length * 2, ev.len + bytes.length));
    nb.set(ev.buf.subarray(0, ev.len));
    ev.buf = nb;
  }
  ev.buf.set(bytes, ev.len);
  ev.len += bytes.length;
}

export const bytesOf = (ev) => ev.buf.subarray(0, ev.len);

// ---------------------------------------------------------------- 글자 모양
export const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");
export const ascii = (bytes) => Array.from(bytes, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".")).join("");

// 16바이트씩 나눈 줄: [{ hex, ascii }]
export function rows(bytes, perRow = 16) {
  const out = [];
  for (let i = 0; i < bytes.length; i += perRow) {
    const part = bytes.subarray(i, i + perRow);
    out.push({ hex: hex(part), ascii: ascii(part) });
  }
  return out;
}

// 13:40:05.123 (시각, 밀리초까지)
export function clock(t, timeZone) {
  return formatTime("HH:mm:ss", t, timeZone) + "." + String(Math.floor(t % 1000)).padStart(3, "0");
}

// 앞 기록과의 시간 차: "+12", "+1.5s", "+3m"
export function gap(ms) {
  if (ms == null) return "";
  if (ms < 10000) return "+" + Math.round(ms);
  if (ms < 120000) return "+" + (ms / 1000).toFixed(1) + "s";
  return "+" + Math.round(ms / 60000) + "m";
}

// 파일 한 줄: 13:40:05.123 +12     RX  9600 8E1    3B  41 42 43  |ABC|
export function eventLine(ev, prevT, timeZone) {
  const head = clock(ev.t, timeZone) + " " + gap(prevT == null ? null : ev.t - prevT).padEnd(7);
  if (ev.kind === "rx" || ev.kind === "tx") {
    const b = bytesOf(ev);
    const tag = (ev.kind === "rx" ? "RX" : "TX") + " " + (ev.ch || "A");
    const err = ev.err ? ` 오류${ev.err}` : "";
    const note = ev.note ? ` (${ev.note})` : "";
    return `${head}${tag}  ${ev.line.padEnd(10)} ${String(b.length).padStart(4)}B  ${hex(b)}  |${ascii(b)}|${err}${note}`;
  }
  const tag = { note: "메모", cfg: "설정", sys: "상태" }[ev.kind] || ev.kind;
  return `${head}${tag}  ${ev.text}`;
}

// ---------------------------------------------------------------- 보낼 바이트 읽기
// "20 04", "2004", "0x20,0x04", "\"AB\\r\"" (따옴표 안은 글자, \r \n \t \xHH \\ \")를 섞어 쓸 수 있음
export function parseSend(input) {
  const out = [];
  const s = String(input);
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[\s,;]/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      const q = c;
      i++;
      let closed = false;
      while (i < s.length) {
        const ch = s[i];
        if (ch === q) { closed = true; i++; break; }
        if (ch === "\\" && i + 1 < s.length) {
          const n = s[i + 1];
          if (n === "x" && /^[0-9a-fA-F]{2}$/.test(s.substr(i + 2, 2))) { out.push(parseInt(s.substr(i + 2, 2), 16)); i += 4; continue; }
          const map = { r: 13, n: 10, t: 9, 0: 0, "\\": 92, '"': 34, "'": 39 };
          if (n in map) { out.push(map[n]); i += 2; continue; }
        }
        const code = ch.charCodeAt(0);
        if (code > 0xff) throw new Error(`따옴표 안에는 영문·숫자만 쓸 수 있습니다: ${ch}`);
        out.push(code);
        i++;
      }
      if (!closed) throw new Error("따옴표가 닫히지 않았습니다");
      continue;
    }
    let j = i;
    while (j < s.length && !/[\s,;"']/.test(s[j])) j++;
    let tok = s.slice(i, j);
    i = j;
    if (/^0x/i.test(tok)) tok = tok.slice(2);
    if (!/^[0-9a-fA-F]+$/.test(tok)) throw new Error(`헥스가 아닙니다: ${tok}`);
    if (tok.length % 2) {
      if (tok.length === 1) tok = "0" + tok;
      else throw new Error(`헥스 자리 수가 홀수입니다: ${tok}`);
    }
    for (let k = 0; k < tok.length; k += 2) out.push(parseInt(tok.substr(k, 2), 16));
  }
  return Uint8Array.from(out);
}

// 끝에 붙이기: none, cr, lf, crlf, sum(1바이트 합), xor(1바이트 XOR)
export const SUFFIXES = { none: "없음", cr: "CR", lf: "LF", crlf: "CR LF", sum: "합계 1B", xor: "XOR 1B" };
export function withSuffix(bytes, mode) {
  const a = Array.from(bytes);
  if (mode === "cr") a.push(13);
  else if (mode === "lf") a.push(10);
  else if (mode === "crlf") a.push(13, 10);
  else if (mode === "sum") a.push(a.reduce((s, b) => (s + b) & 0xff, 0));
  else if (mode === "xor") a.push(a.reduce((s, b) => s ^ b, 0));
  return Uint8Array.from(a);
}

// ---------------------------------------------------------------- 속도 찾기
// 맞지 않는 속도로 받으면 칩이 프레이밍·패리티 오류를 표시하고, 00·FF·80 같은 바이트가 많아짐
const JUNK = new Set([0x00, 0xff, 0x80, 0xc0, 0xe0, 0xf0, 0xf8, 0xfc, 0xfe]);
export function scoreSample({ bytes = 0, dataPackets = 0, errPackets = 0, junk = 0 }) {
  if (!bytes) return 0;
  const errRatio = dataPackets ? Math.min(1, errPackets / dataPackets) : 0;
  const junkRatio = Math.min(1, junk / bytes);
  return Math.round(100 * (1 - errRatio) * (1 - 0.6 * junkRatio));
}
export const junkCount = (bytes) => { let n = 0; for (const b of bytes) if (JUNK.has(b)) n++; return n; };

// 점수 높은 순, 같으면 바이트 많은 순
export function rankScan(results) {
  return results.slice().sort((a, b) => b.score - a.score || b.bytes - a.bytes);
}

// ---------------------------------------------------------------- 분석 도움: 설정별 요약
export function summarize(events) {
  const by = new Map();
  for (const ev of events) {
    if (ev.kind !== "rx") continue;
    const key = `${ev.ch || "A"} ${ev.line}`;
    let s = by.get(key);
    if (!s) { s = { line: key, frames: 0, bytes: 0, err: 0, lens: new Map(), firsts: new Map() }; by.set(key, s); }
    s.frames++;
    s.bytes += ev.len;
    s.err += ev.err;
    s.lens.set(ev.len, (s.lens.get(ev.len) || 0) + 1);
    if (ev.len) s.firsts.set(ev.buf[0], (s.firsts.get(ev.buf[0]) || 0) + 1);
  }
  const top = (m, n, f) => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, n).map(([k, c]) => `${f(k)}×${c}`).join(", ");
  return [...by.values()].map((s) => ({
    line: s.line, frames: s.frames, bytes: s.bytes, err: s.err,
    lens: top(s.lens, 5, (k) => k + "B"),
    firsts: top(s.firsts, 5, (k) => k.toString(16).toUpperCase().padStart(2, "0")),
  }));
}

// ---------------------------------------------------------------- 파일
// 예: ACD_LOG_OO빌딩_1호기_20261206_134005.txt
export function logFileName(site, timeMs, timeZone) {
  const stamp = formatTime("yyyyMMdd_HHmmss", timeMs, timeZone);
  const clean = cleanSite(site || "");
  return clean ? `ACD_LOG_${clean}_${stamp}.txt` : `ACD_LOG_${stamp}.txt`;
}

export function recordText({ capture, site = "", board = "", savedAt, device = "", line = "", appVersion = "", gapMs, scans = [], channels = "", timeZone }) {
  const ev = capture.events;
  let t = "ACD 현장 기록 (통신 확인용)\n";
  if (site.trim()) t += `현장: ${site.trim()}\n`;
  if (board.trim()) t += `기종·메모: ${board.trim()}\n`;
  t += `저장: ${formatTime("yyyy-MM-dd HH:mm:ss", savedAt, timeZone)}\n`;
  if (capture.startedAt) t += `기록 시작: ${formatTime("yyyy-MM-dd HH:mm:ss", capture.startedAt, timeZone)}\n`;
  t += `케이블: ${device || "연결 안 됨"}\n`;
  t += `마지막 설정: ${line}\n`;
  t += `받은 바이트: ${capture.rxBytes}, 보낸 바이트: ${capture.txBytes}, 칩 오류 표시 패킷: ${capture.errPackets}\n`;
  t += `묶기: ${gapMs}ms 넘게 쉬면 새 덩어리 (RX 한 줄 = 한 덩어리)\n`;
  t += `도구: ${appVersion}\n`;
  t += "읽는 법: 시각 +앞 기록과의 간격(ms) 방향·통로(A, B) 설정 바이트수 헥스 |글자(못 읽는 바이트는 .)|\n";
  if (channels) t += `통로: ${channels}\n`;

  const sum = summarize(ev);
  if (sum.length) {
    t += "\n[설정별 요약]\n";
    for (const s of sum) {
      t += `${s.line}: 덩어리 ${s.frames}개, ${s.bytes}B, 오류 패킷 ${s.err}\n`;
      t += `  자주 나온 길이: ${s.lens}\n  자주 나온 첫 바이트: ${s.firsts}\n`;
    }
  }

  for (const scan of scans) {
    t += `\n[속도 찾기 ${formatTime("HH:mm:ss", scan.at, timeZone)}] 설정마다 ${scan.dwellMs / 1000}초\n`;
    for (const r of rankScan(scan.results)) {
      t += `${r.line.padEnd(13)} 점수 ${String(r.score).padStart(3)}  ${r.bytes}B  오류 패킷 ${r.errPackets}/${r.dataPackets}  ${r.sample ? "예: " + r.sample : ""}\n`;
    }
  }

  t += `\n[기록] ${ev.length}개\n`;
  if (capture.dropped) t += `(앞쪽 ${capture.dropped}개는 크기 제한으로 빠졌습니다)\n`;
  let prev = null;
  for (const e of ev) {
    t += eventLine(e, prev, timeZone) + "\n";
    prev = e.t;
  }
  return t;
}
