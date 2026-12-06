// 체험용 가짜 보드: 기능을 받으면 화면 바이트(screen.js가 읽는 형식)를 돌려줌
// 실제 GECB가 아님. 교안 예시(M-1-1-2-3-GO ON → GECB 소프트웨어 버전) 한 장면과
// 키가 눌리고 화면이 바뀌는 흐름만 보여 주는 용도

// 키 순서 → 화면들 (GO ON / GO BACK으로 넘김)
const PAGES = {
  "1123": [["Baseline used :", "No. GAA30780DAC"], ["(DEMO) PAGE 2", "GO BACK = SHIFT"]],
};
const NAMES = { DISP_STATE: "DISP STATE", ENT_CALL: "ENT CALL", TEST: "TEST", DISP_IN: "DISP IN", SEL_OUT: "SEL OUT", ON: "ON", UP: "UP", DOWN: "DOWN", OFF: "OFF", SHIFT_6: "SHIFT 6" };

const pad = (s, n) => (s + " ".repeat(n)).slice(0, n);

export class FakeBoard {
  constructor(cols = 16) {
    this.cols = cols;
    this.seq = null; // MODULE 다음에 누른 숫자들
    this.pages = null;
    this.page = 0;
  }

  // 화면 두 줄 → 보낼 바이트: 화면 지움, 1줄 위치, 글자, 2줄 위치, 글자
  frame(l1, l2) {
    const s = "\x1b[2J\x1b[1;1H" + pad(l1, this.cols) + "\x1b[2;1H" + pad(l2, this.cols);
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }

  home() { this.seq = null; this.pages = null; return this.frame("OTIS SVT (DEMO)", "TRY M-1-1-2-3"); }
  start() { return this.home(); }
  seqText() { return "M" + [...this.seq].map((d) => "-" + d).join(""); }

  // func: keys.js encodeKey()가 돌려준 기능 id
  press(func) {
    if (func === "SHIFT") return null; // 화면은 그대로
    if (func === "MODULE") { this.seq = ""; this.pages = null; return this.frame("KEY SEQUENCE", this.seqText()); }
    if (this.pages) {
      if (func === "GO_ON") this.page = Math.min(this.pages.length - 1, this.page + 1);
      else if (func === "GO_BACK") this.page = Math.max(0, this.page - 1);
      else if (func === "CLEAR") return this.home();
      const [l1, l2] = this.pages[this.page];
      return this.frame(l1, l2);
    }
    if (this.seq !== null) {
      if (/^\d$/.test(func) && this.seq.length < 6) { this.seq += func; return this.frame("KEY SEQUENCE", this.seqText()); }
      if (func === "GO_ON" || func === "ENTER") {
        const p = PAGES[this.seq];
        if (!p) return this.frame(this.seqText(), "NO DEMO PAGE");
        this.pages = p; this.page = 0;
        return this.frame(...p[0]);
      }
      if (func === "CLEAR") return this.home();
    }
    if (func === "FUNCTION" || func === "SET") return this.frame(func, "(NOT IN DEMO)");
    if (NAMES[func]) return this.frame(NAMES[func], "(NOT IN DEMO)");
    if (func === "CLEAR") return this.home();
    return null;
  }
}
