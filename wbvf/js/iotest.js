// 테스트 모드: 케이블 없이 키를 눌러 보며 I/O 화면 보기
//  화면은 iotest-data.js (현장 기록 그대로). 다음 화면으로 가는 키 하나만 받고, 다른 키는 '틀림'
//  키를 맞게 누르면 제어반처럼 조금 뒤(REACT_MS)에 다음 화면. 키 없이 바뀌는 화면은 기다렸다가 저절로
//  끝까지 가면 아무 키나 눌러 처음부터

export const REACT_MS = 70; // 현장 기록에서 키 누른 뒤 화면이 바뀌기까지 약 70ms
export const KEY_NAMES = { 1: "ESC", 2: "▲", 4: "▼", 8: "ENT" };
export const END = -1;

export function hexBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

export class IoTest {
  // steps: [[키 값(0 = 키 없이), 기다리는 ms, 16진수], ...]
  // on.show(bytes, i) 화면 보내기, on.expect(키 값 | 0 기다림 | END) 다음에 할 일
  constructor(steps, on, timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) }) {
    this.steps = steps;
    this.on = on;
    this.t = timers;
    this.i = -1;
    this.timer = 0;
    this.pending = false;
  }

  start() {
    this.stop();
    this.go(0);
  }

  stop() {
    if (this.timer) this.t.clear(this.timer);
    this.timer = 0;
    this.pending = false;
  }

  get done() {
    return this.i >= this.steps.length - 1;
  }

  // 다음에 누를 키 값, 저절로 바뀌기를 기다리면 0, 끝이면 END
  get expect() {
    if (this.done) return END;
    if (this.pending) return 0;
    return this.steps[this.i + 1][0];
  }

  go(i) {
    this.i = i;
    this.timer = 0;
    this.pending = false;
    this.on.show(hexBytes(this.steps[i][2]), i);
    const nx = this.steps[i + 1];
    if (nx && nx[0] === 0) this.timer = this.t.set(() => this.go(i + 1), Math.max(nx[1], 1));
    this.on.expect(this.expect);
  }

  // 키 누름 → "next" 맞음, "wrong" 다른 키, "wait" 화면 바뀌는 중, "restart" 끝에서 처음부터
  press(code) {
    if (this.done) { this.start(); return "restart"; }
    if (this.pending || this.expect === 0) return "wait";
    if (code !== this.expect) return "wrong";
    this.pending = true;
    this.on.expect(0);
    const next = this.i + 1;
    this.timer = this.t.set(() => this.go(next), REACT_MS);
    return "next";
  }
}
