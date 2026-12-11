// 체험용 가짜 보드: 기능을 받으면 화면 바이트(screen.js가 읽는 형식)를 돌려줌
// 메뉴 구조와 화면 글자는 사용자 자료 "ACD SVT 서비스툴 메뉴얼"(83쪽)의 Key Sequence 화면을 옮김.
// 실제 GECB가 아니라 화면 흐름만 흉내 냄. 숫자 값은 매뉴얼 예시 그대로이고 실제 값이 아님.
// 매뉴얼의 키 설명:
//   Module = 항상 초기 메뉴로, Function = 한 단계 위로, Set = 세부 메뉴에서 주 메뉴로
//   GO ON = 다음 화면(">" 표시가 있으면 다음 화면 있음), SHIFT+GO ON = GO BACK
//   CLEAR = 마지막 입력 지움, SHIFT+CLEAR = ENTER
//   SHIFT + 숫자 = 단축 키 (8 Calls, 7 Input, 6 Events, 5 RSL, 4 Setup)

// 메뉴 나무: 경로("" = 시작, "M" = Module, "M11" = M-1-1 ...) → 화면들
// pages: GO ON / GO BACK으로 넘기는 화면 [1줄, 2줄]. 숫자를 누르면 경로 + 숫자로 이동
// input: 숫자를 받아 ENTER로 확인하는 화면 (done: 확인 뒤 화면)
// enter: ENTER를 누르면 가는 경로
export const MENU = {
  "": { pages: [["  Service Tool", "   MCS Mode"]] },
  M: { pages: [["ACD2 Main Menu", "1:GECB 2:DRIVE"]] },
  // GECB (운전)
  M1: { pages: [["GECB - Menu", "System=1 Tools=2"]] },
  M11: { pages: [["SYSTEM - Menu  >", "Status=1 Test=2"], ["SYSTEM - Menu", "Setup=3 UCM=9"]] },
  M111: { pages: [["Status - Menu  >", "Calls=1 Input=2"], ["Status - Menu", "Output=3 Group=4"], ["Status - Menu", "ICSS=5"]] },
  M1111: { pages: [["A-00 IDL ST][[ ]", "C> U02D01 A 1C"]] },
  M1112: { pages: [["A-00 IDL ST][[ ]", "es dw DFC"]] },
  M1113: { pages: [["A-00 IDL ST][[ ]", "1rt 1rr 3rt"]] },
  M1114: { pages: [["A-00 IDL ST][[ ]", "A***************"]] },
  M1115: { pages: [["ISSO0 is offLine", "ISSO1 is offLine"]] },
  M112: { pages: [["TEST - Menu    >", "Events=1 Diag=2"], ["TEST - Menu", "Part=3 Self=4"], ["TEST - Menu", "ClearEvents=7"]] },
  M1121: { pages: [["01401 savedRuns", "007037 savedMins"], ["0204 TCI/ERO on", "c002 t005406 p03"]] },
  M1122: { pages: [["01 DIAG ACT-T", "000:01:18:06"]] },
  M1123: { pages: [["No. GAADAC-K12", "16-JAN-09 19:21"], ["Baseline used :", "No. GAA30780DAC"]] },
  M1124: { pages: [["PR+ SW+ EE+ RAx", "RS-C 10aR000"]] },
  M1127: { pages: [["Erase EVENTS ?", "n=0 y=1 >"]], input: true, done: ["Erase EVENTS ?", "done!"] },
  M113: { pages: [["SETUP - Menu   >", "Install=1 RSL=2"]] },
  M1131: { pages: [["INSTALL - Menu >", "System = 1"]], enter: "M11311" },
  M11311: { pages: [["000 System  new", "TOP = 013      >"], ["000 OCSS    new", "CPR-T = 020    >"], ["000 GROUP   new", "GRT-NO = 001   >"], ["000 DRIVE   new", "DRV-TYP = 001  >"]] },
  M1132: { pages: [["Inverted IO !off", "IO I AD P AD P"]] },
  M119: { pages: [["Local Feature", "UCM"]] },
  M12: { pages: [["TOOLS - Menu   >", "1 = Search IO"]] },
  M121: { pages: [["Search - IO ?", "Adr:00 / Pin:0"]], input: true, done: ["Search - IO ?", "Adr:04 / Pin:2"] },
  // DRIVE (GDCB, 속도)
  M2: { pages: [["MONITOR       1", "<>"], ["EVENT LOG     2", "<>"], ["SETUP         3", "<>"], ["LANDINGS      4", "<>"]] },
  M21: { pages: [["STATUS      1-1", "<>"], ["MOTOR       1-2", "<>"], ["MOTION      1-3", "<>"], ["INVERTER    1-4", "<>"], ["DISCRETES   1-5", "<>"], ["METRICS     1-6", "<>"], ["VANES       1-7", "<>"]] },
  M211: { pages: [["NO_RUN IDLE  --", "<RSC UP >  2"]] },
  M212: { pages: [["Motor RPM", "0"], ["Mtr:Arms  Vrms", "        119.11"]] },
  M213: { pages: [["Vel : Ref  Fbk", "       0     0"]] },
  M214: { pages: [["Inp : Vrms  Vdc", "   371.3  525.2"]] },
  M215: { pages: [["PTR RTR LB BL", ""]] },
  M216: { pages: [["Flight Time", ""]] },
  M217: { pages: [["PrsSpikesFilterd", ""]] },
  M22: { pages: [["VIEW CURRENT 2-1", "<>"], ["VIEW SAVED   2-2", "<>"], ["CLEAR LOG    2-3", "<>"], ["CLEAR BLOCK  2-4", "<>"], ["RESET DSP    2-5", "<>"], ["CLEAR COUNTS 2-6", "<>"]] },
  M221: { pages: [["001 New Run", "0000:00:00:25.85"]] },
  M222: { pages: [["001 New Run", "0000:00:00:25.85"]] },
  M223: { pages: [["Clear Log ?", "Enter to Clear"]], confirm: ["Clear Log ?", "done"] },
  M224: { pages: [["Clear Blockage ?", "Enter to Clear"]], confirm: ["Clear Blockage ?", "done"] },
  M225: { pages: [["Reset Dsp ?", "Enter to Reset"]], confirm: ["Reset Dsp ?", "done"] },
  M226: { pages: [["Clr Log Cntr ?", "Enter to Clear"]], confirm: ["Clr Log Cntr ?", "done"] },
  M23: { pages: [["CONTRACT     3-1", "<>"], ["ADJUSTMENT   3-2", "<>"], ["BRAKE        3-3", "<>"], ["PROFILE      3-5", "<>"]] },
  M231: { pages: [["Interface Type", ""]] },
  M232: { pages: [["Car Dir 0/1", "0"]] },
  M233: { pages: [["Internal Brk 0/1", ""]] },
  M235: { pages: [["Insp Speed mm/s", "35"]] },
  M24: { pages: [["LEARN RUN    4-1", "<>"], ["LANDG TABLE  4-2", "<>"], ["FIND BOTLDG  4-3", "<>"]] },
  M241: { pages: [["LEARN RUN", "starts:"]] },
  M242: { pages: [["LANDG TABLE", ""]] },
};

// SHIFT + 숫자 단축 키 (매뉴얼: 8 Calls, 7 Input, 6 Events, 5 RSL, 4 Setup)
export const SHORTCUTS = { ENT_CALL: "M1111", DISP_STATE: "M1112", SHIFT_6: "M1121", SEL_OUT: "M1132", DISP_IN: "M113" };

const pad = (s, n) => (s + " ".repeat(n)).slice(0, n);

export class FakeBoard {
  constructor(cols = 16) {
    this.cols = cols;
    this.go("");
  }

  go(path) {
    this.path = path;
    this.page = 0;
    this.input = null;
    this.result = null; // 확인 뒤 화면
  }

  // 화면 두 줄 → 보낼 바이트: 화면 지움, 1줄 위치, 글자, 2줄 위치, 글자
  frame(l1, l2) {
    const s = "\x1b[2J\x1b[1;1H" + pad(l1, this.cols) + "\x1b[2;1H" + pad(l2, this.cols);
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }

  screen() {
    const node = MENU[this.path];
    if (this.result) return this.frame(...this.result);
    const [l1, l2] = node.pages[this.page];
    if (this.input !== null) return this.frame(l1, (l2.split(">")[0].replace(/\s+$/, "") + " " + this.input + "_").slice(-this.cols));
    return this.frame(l1, l2);
  }

  start() { return this.screen(); }

  // 위 단계 경로 ("M11" → "M1", "M" → "M")
  parent(path) { return path.length > 1 ? path.slice(0, -1) : "M"; }

  // func: keys.js encodeKey()가 돌려준 기능 id
  press(func) {
    if (func === "SHIFT") return null; // 화면은 그대로 (실제 단말기는 커서가 깜빡임)
    const node = MENU[this.path];
    if (func === "MODULE") { this.go("M"); return this.screen(); }
    if (func === "FUNCTION") { this.go(this.parent(this.path)); return this.screen(); }
    if (func === "SET") { this.go(this.path.length > 2 ? this.path.slice(0, 2) : "M"); return this.screen(); }
    if (SHORTCUTS[func]) { this.go(SHORTCUTS[func]); return this.screen(); }
    if (func === "GO_ON" || func === "GO_BACK") {
      if (this.result) { this.result = null; return this.screen(); }
      const n = node.pages.length;
      this.page = func === "GO_ON" ? Math.min(n - 1, this.page + 1) : Math.max(0, this.page - 1);
      return this.screen();
    }
    if (/^\d$/.test(func)) {
      if (node.input) { this.input = ((this.input || "") + func).slice(-6); return this.screen(); }
      // GDCB 메뉴는 GO ON으로 고른 항목 번호, GECB 메뉴는 누른 번호로 들어감
      const next = this.path + func;
      if (MENU[next]) { this.go(next); return this.screen(); }
      return this.frame(node.pages[this.page][0], "(NOT IN DEMO)");
    }
    if (func === "CLEAR") {
      if (this.input) { this.input = this.input.slice(0, -1); return this.screen(); }
      return null;
    }
    if (func === "ENTER") {
      if (node.input && this.input) { this.result = node.done; this.input = null; return this.screen(); }
      if (node.confirm) { this.result = node.confirm; return this.screen(); }
      if (node.enter) { this.go(node.enter); return this.screen(); }
      // GDCB 메뉴: 지금 보이는 항목으로 들어감 (예: "MOTION 1-3" → M213)
      const m = /(\d)(?:-(\d))?\s*$/.exec(node.pages[this.page][0]);
      if (m && this.path.startsWith("M2")) {
        const next = "M2" + (m[2] ? m[1] + m[2] : m[1]);
        if (MENU[next]) { this.go(next); return this.screen(); }
      }
      return null;
    }
    return this.frame(func.replace(/_/g, " "), "(NOT IN DEMO)");
  }
}
