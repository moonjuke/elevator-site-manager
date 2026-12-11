// 키가 안 먹는 보드 시험 (설정 → '키 시험 줄 보이기')
//  직접 보내기: 적은 값(예 "20 04")을 그대로 한 번 보냄
//  차례로 보내기: 누름 모양의 ?? 자리를 시작 값부터 FF까지 하나씩 바꿔
//    누름 → (누름 시간) → 뗌(적었을 때만) → (쉼) → 다음 값 … 으로 보냄
//  화면이 바뀌면 앱이 pause()로 멈추고, 바로 앞에 보낸 값을 recent()로 보여 줌
//  어떤 값이 맞는지는 모름: 보드가 반응하는 값을 찾으려고 차례로 다 보내 보는 것

export const GAP_MS = 300;
export const RECENT_MS = 2000; // 화면이 바뀌기 전 이만큼 안에 보낸 값을 '바로 앞'으로 봄

// "20 04", "2004", "20,04", "0x20 0x04" → Uint8Array, 잘못 적으면 null
export function parseHex(text) {
  const s = String(text || "").replace(/0x/gi, " ").replace(/[,\s]+/g, " ").trim();
  if (!s) return null;
  const parts = s.includes(" ") ? s.split(" ") : s.match(/.{1,2}/g);
  if (!parts || parts.some((p) => !/^[0-9a-f]{1,2}$/i.test(p))) return null;
  if (!s.includes(" ") && s.length % 2) return null;
  return Uint8Array.from(parts.map((p) => parseInt(p, 16)));
}

// 누름 모양 "20 ??" → { before:[0x20], after:[] }, ?? 는 꼭 한 개
export function parseTemplate(text) {
  const s = String(text || "").replace(/[,\s]+/g, " ").trim();
  const i = s.indexOf("??");
  if (i < 0 || s.indexOf("??", i + 2) >= 0) return null;
  const left = s.slice(0, i).trim();
  const right = s.slice(i + 2).trim();
  const before = left ? parseHex(left) : new Uint8Array(0);
  const after = right ? parseHex(right) : new Uint8Array(0);
  if (!before || !after) return null;
  return { before: Array.from(before), after: Array.from(after) };
}

export const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");

export const PRESETS = [
  { id: "panel", label: "20 ?? 뒤 00 31 (제어반 모양에서 값만 바꿈)", press: "20 ??", release: "00 31" },
  { id: "one", label: "?? 한 바이트만 (뗌 없음)", press: "??", release: "" },
];

export class Probe {
  // send(bytes, note)
  constructor(send) {
    this.send = send;
    this.running = false;
    this.plan = null;
    this.value = 0;
    this.phase = "IDLE";
    this.phaseEnd = 0;
    this.sent = []; // { value, bytes, t }
    this.keyDown = false; // 누름을 보내고 뗌은 아직
  }

  // { press:"20 ??", release:"00 31", from:0, to:255, pressMs:200, gapMs:300 } → 잘못이면 오류 글
  start(opts, now) {
    const tpl = parseTemplate(opts.press);
    if (!tpl) return "누름 모양에 ?? 를 한 개 넣어 적으세요 (예: 20 ??)";
    const rel = opts.release && String(opts.release).trim() ? parseHex(opts.release) : new Uint8Array(0);
    if (!rel) return "뗌 값을 16진수로 적으세요 (예: 00 31) 또는 비우세요";
    const from = Math.max(0, Math.min(255, opts.from | 0));
    const to = Math.max(from, Math.min(255, opts.to == null ? 255 : opts.to | 0));
    this.plan = { tpl, rel, from, to, pressMs: opts.pressMs || 200, gapMs: opts.gapMs || GAP_MS };
    this.value = from;
    this.sent = [];
    this.running = true;
    this.phase = "NEXT";
    this.phaseEnd = now;
    return "";
  }

  bytesFor(v) {
    const { tpl } = this.plan;
    return Uint8Array.from([...tpl.before, v, ...tpl.after]);
  }

  get total() { return this.plan ? this.plan.to - this.plan.from + 1 : 0; }
  get done() { return this.plan ? this.value - this.plan.from : 0; } // 보낸 개수

  releaseNow(note) {
    if (this.keyDown && this.plan.rel.length) this.send(this.plan.rel, note);
    this.keyDown = false;
  }

  tick(now) {
    if (!this.running || now < this.phaseEnd) return;
    const p = this.plan;
    if (this.phase === "PRESS") {
      this.releaseNow("시험 뗌");
      this.phase = "NEXT";
      this.phaseEnd = now + p.gapMs;
      this.value++;
      return;
    }
    if (this.value > p.to) { this.running = false; this.phase = "END"; return; }
    const b = this.bytesFor(this.value);
    this.send(b, `시험 ${this.done + 1}/${this.total}`);
    this.sent.push({ value: this.value, bytes: b, t: now });
    if (this.sent.length > 8) this.sent.shift();
    this.keyDown = true;
    this.phase = "PRESS";
    this.phaseEnd = now + p.pressMs;
  }

  // 화면이 바뀌었을 때·사용자가 멈출 때: 누른 채면 뗌을 보내고 멈춤. 다음 값부터 이어 가기
  pause() {
    if (!this.running) return;
    const wasPress = this.phase === "PRESS";
    this.releaseNow("시험 멈춤 전 뗌");
    if (wasPress) this.value++;
    this.running = false;
    this.phase = this.value > this.plan.to ? "END" : "PAUSED";
  }

  resume(now) {
    if (this.phase !== "PAUSED") return;
    this.running = true;
    this.phase = "NEXT";
    this.phaseEnd = now + this.plan.gapMs;
  }

  stop() {
    if (this.running) this.releaseNow("시험 끝 전 뗌");
    this.running = false;
    this.phase = "IDLE";
    this.plan = null;
  }

  // 화면이 바뀐 때(changedAt)보다 RECENT_MS 안에 보낸 값 (오래된 것부터). 없으면 마지막 한 개
  recent(changedAt) {
    const r = this.sent.filter((x) => x.t <= changedAt && changedAt - x.t <= RECENT_MS);
    return r.length ? r : this.sent.slice(-1);
  }
}
