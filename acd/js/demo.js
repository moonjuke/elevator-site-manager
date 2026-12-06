// 체험용 가짜 보드: 키를 받으면 화면 바이트(screen.js가 읽는 형식)를 돌려줌
// 실제 GECB 메뉴가 아님. 키가 눌리고 화면이 바뀌는 흐름만 보여 주는 용도

const MODULES = {
  1: { name: "SYSTEM", items: [["CAR POSITION", "FLOOR 05   UP"], ["DOOR STATE", "CLOSED"], ["SPEED", "0.00 m/s"], ["EVENT LOG", "12 EVENTS"]] },
  2: { name: "TEST", items: [["CAR CALL TEST", "SET = START"], ["DOOR TEST", "SET = START"]] },
  3: { name: "SETUP", items: [["TOP FLOOR", "12"], ["DOOR TIME", "30"]], edit: true },
};

const pad = (s, n) => (s + " ".repeat(n)).slice(0, n);

export class FakeBoard {
  constructor(cols = 16) {
    this.cols = cols;
    this.state = "home";
    this.mod = null;
    this.item = 0;
    this.input = null; // SETUP 값 고치는 중
    this.shift = false;
  }

  // 화면 두 줄 → 보낼 바이트: 화면 지움, 1줄 위치, 글자, 2줄 위치, 글자
  frame(l1, l2) {
    const s = "\x1b[2J\x1b[1;1H" + pad(l1, this.cols) + "\x1b[2;1H" + pad(l2, this.cols);
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
  }

  screen() {
    if (this.state === "home") return this.frame("DEMO SVT (FAKE)", "PRESS MODULE");
    if (this.state === "module") return this.frame("SELECT MODULE", "1SYS 2TEST 3SET");
    const m = MODULES[this.mod];
    const [title, value] = m.items[this.item];
    if (this.input !== null) return this.frame(`${this.mod}-${this.item + 1} ${title}`, `NEW: ${this.input}_`);
    return this.frame(`${this.mod}-${this.item + 1} ${title}`, value);
  }

  start() { return this.screen(); }

  press(id) {
    if (id === "SHIFT") { this.shift = !this.shift; return this.frame(this.shift ? "SHIFT ON" : "SHIFT OFF", "(DEMO)"); }
    this.shift = false;
    if (id === "MODULE") { this.state = "module"; this.input = null; return this.screen(); }
    if (id === "FUNCTION") return this.frame("FUNCTION", "NOT IN DEMO");
    if (this.state === "module") {
      if (MODULES[id]) { this.state = "menu"; this.mod = +id; this.item = 0; }
      else if (id === "CLEAR") this.state = "home";
      return this.screen();
    }
    if (this.state === "menu") {
      const m = MODULES[this.mod];
      if (this.input !== null) {
        if (/^\d$/.test(id) && this.input.length < 6) this.input += id;
        else if (id === "DOT" && !this.input.includes(".")) this.input += ".";
        else if (id === "ENTER") { if (this.input) m.items[this.item][1] = this.input; this.input = null; }
        else if (id === "CLEAR") this.input = null;
        return this.screen();
      }
      if (id === "GO_ON") this.item = (this.item + 1) % m.items.length;
      else if (id === "GO_BACK") this.item = (this.item - 1 + m.items.length) % m.items.length;
      else if (id === "SET" && m.edit) this.input = "";
      else if (id === "SET") return this.frame(m.items[this.item][0], "RUNNING (DEMO)");
      else if (id === "CLEAR") this.state = "module";
      return this.screen();
    }
    return this.screen();
  }
}
