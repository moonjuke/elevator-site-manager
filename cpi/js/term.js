// CPI 터미널 화면 — PC 프로그램(CPIx Serial Terminal V1.001)의 화면 처리와 같게
//   CR(0D)  : 줄 처음으로 (다음 글자가 그 줄을 덮어씀)
//   LF(0A)  : 다음 줄, 줄 처음으로
//   BS(08)  : 한 칸 뒤로 가며 그 자리를 빈칸으로
//   TAB(09)와 0x20 이상 글자 : 지금 자리에 쓰고 한 칸 앞으로 (모자라면 빈칸으로 채움)
//   그 밖의 제어 문자 : 버림
//   줄은 최대 2000줄, 넘으면 맨 앞 줄부터 버림
export const MAX_LINES = 2000;

export class Terminal {
  constructor(maxLines = MAX_LINES) {
    this.maxLines = maxLines;
    this.clear();
  }

  clear() {
    this.lines = [""];
    this.row = 0;
    this.col = 0;
    this.dropped = 0; // 2000줄이 넘어 버린 줄 수 (화면 따라가기용)
  }

  line(r) {
    while (this.lines.length <= r) this.lines.push("");
    return this.lines[r];
  }

  // 글자열(디코딩한 것)을 화면에 씀
  write(text) {
    for (const ch of text) {
      const c = ch.codePointAt(0);
      if (c === 0x0d) { this.col = 0; continue; }
      if (c === 0x0a) {
        this.row++;
        this.col = 0;
        if (this.row >= this.maxLines) {
          this.lines.shift();
          this.dropped++;
          this.row = this.maxLines - 1;
        }
        this.line(this.row);
        continue;
      }
      if (c === 0x08) {
        if (this.col > 0) {
          this.col--;
          const s = this.line(this.row);
          if (this.col < s.length) this.lines[this.row] = put(s, this.col, " ");
        }
        continue;
      }
      if (c < 0x20 && c !== 0x09) continue;
      let s = this.line(this.row);
      if (this.col >= s.length) s = s + " ".repeat(this.col - s.length);
      this.lines[this.row] = put(s, this.col, ch);
      this.col++;
    }
  }

  // 저장용 글 (줄 끝 CRLF는 저장할 때 붙임)
  text() {
    const out = this.lines.slice();
    while (out.length > 1 && out[out.length - 1] === "") out.pop();
    return out.join("\n");
  }
}

// 한 줄은 글자(코드 포인트) 단위로 다룸: 한글·이모지도 한 칸
function put(s, i, ch) {
  const a = Array.from(s);
  while (a.length < i) a.push(" ");
  a[i] = ch;
  return a.join("");
}

// PC 프로그램처럼: 받은 덩어리가 줄바꿈(CR·LF)뿐이고 바로 앞에도 줄바꿈뿐인 덩어리를
// 0.1초 안에 보였으면 버림 (빈 줄이 겹쳐 쌓이지 않게)
export class BlankLineFilter {
  constructor(windowMs = 100) {
    this.windowMs = windowMs;
    this.lastAt = null; // 줄바꿈뿐인 덩어리를 마지막으로 보인 시각
  }

  // true = 화면에 씀, false = 버림
  pass(text, now = Date.now()) {
    if (!text) return false;
    const onlyNewlines = /^[\r\n]+$/.test(text);
    if (!onlyNewlines) { this.lastAt = null; return true; }
    if (this.lastAt !== null && now - this.lastAt < this.windowMs) return false;
    this.lastAt = now;
    return true;
  }
}
