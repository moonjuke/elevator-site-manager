// 보드가 보내는 SVT 화면(2줄 LCD) 해석
// 실제 형식은 아직 모름. 공개 단서("VT100류 터미널처럼 동작")에 맞춰
// 글자 + CR/LF/BS/FF + ESC [ 제어(커서 위치·지우기)를 받는 작은 터미널로 둠.
// 기록이 오면 feed()만 실제 형식에 맞게 고치면 나머지 화면은 그대로 씀

export class Screen {
  constructor(rows = 2, cols = 16) {
    this.rows = rows;
    this.cols = cols;
    this.buf = Array.from({ length: rows }, () => Array(cols).fill(" "));
    this.row = 0;
    this.col = 0;
    this.esc = null; // ESC 다음에 모으는 글자
  }

  clear() {
    for (const r of this.buf) r.fill(" ");
    this.row = 0;
    this.col = 0;
  }

  lines() { return this.buf.map((r) => r.join("")); }

  scroll() {
    this.buf.shift();
    this.buf.push(Array(this.cols).fill(" "));
    this.row = this.rows - 1;
  }

  put(ch) {
    if (this.col >= this.cols) { this.col = 0; this.row++; }
    if (this.row >= this.rows) this.scroll();
    this.buf[this.row][this.col++] = ch;
  }

  control(final, params) {
    const n = (i, d) => (params[i] == null || params[i] === "" ? d : +params[i]);
    const clampRow = (r) => Math.max(0, Math.min(this.rows - 1, r));
    const clampCol = (c) => Math.max(0, Math.min(this.cols - 1, c));
    switch (final) {
      case "H": case "f": this.row = clampRow(n(0, 1) - 1); this.col = clampCol(n(1, 1) - 1); break;
      case "A": this.row = clampRow(this.row - n(0, 1)); break;
      case "B": this.row = clampRow(this.row + n(0, 1)); break;
      case "C": this.col = clampCol(this.col + n(0, 1)); break;
      case "D": this.col = clampCol(this.col - n(0, 1)); break;
      case "J": if (n(0, 0) === 2) this.clear(); else for (let r = this.row; r < this.rows; r++) for (let c = r === this.row ? this.col : 0; c < this.cols; c++) this.buf[r][c] = " "; break;
      case "K": for (let c = this.col; c < this.cols; c++) this.buf[this.row][c] = " "; break;
      default: break; // 모르는 제어는 무시
    }
  }

  // 받은 바이트를 화면에 반영. 바뀌었으면 true
  feed(bytes) {
    const before = this.lines().join("\n") + this.row + "," + this.col;
    for (const b of bytes) {
      const v = b & 0x7F; // 패리티 비트가 섞여 와도 글자로 보이게
      if (this.esc !== null) {
        this.esc += String.fromCharCode(v);
        if (this.esc === "[") continue;
        if (this.esc[0] !== "[") { this.esc = null; continue; } // ESC 다음 한 글자짜리는 무시
        if (/[@-~]/.test(this.esc.slice(-1)) && this.esc.length > 1) {
          this.control(this.esc.slice(-1), this.esc.slice(1, -1).split(";"));
          this.esc = null;
        } else if (this.esc.length > 16) this.esc = null;
        continue;
      }
      if (v === 0x1B) { this.esc = ""; continue; }
      if (v === 0x0D) { this.col = 0; continue; }
      if (v === 0x0A) { this.row++; if (this.row >= this.rows) this.scroll(); continue; }
      if (v === 0x08) { this.col = Math.max(0, this.col - 1); continue; }
      if (v === 0x0C) { this.clear(); continue; }
      if (v >= 0x20 && v < 0x7F) this.put(String.fromCharCode(v));
    }
    return before !== this.lines().join("\n") + this.row + "," + this.col;
  }
}
