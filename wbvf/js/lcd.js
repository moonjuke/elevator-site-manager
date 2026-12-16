// 제어반이 보내는 4줄 × 20자 문자 LCD 데이터 해석 (앱 LcdParser.kt와 같은 규칙)
//  위치 바이트(HD44780 주소) 다음에 글자: 1줄 0x80~0x93, 2줄 0xC0~0xD3, 3줄 0x94~0xA7, 4줄 0xD4~0xE7
//  끊긴 위치 이어 쓰기: 보드가 위치 바이트만 보내 놓고 윗줄 상태 갱신을 끼워 보낸 뒤
//  나머지 글자를 보낼 때가 있어, 글자 없이 끊긴 위치를 기억했다가 줄 끝을 넘는 글자가 오면 그 위치부터 씀

export const ROWS = 4;
export const COLS = 20;
export const MAX_RESUME_GAP = 96; // 끼어드는 윗줄 상태 갱신이 약 44바이트라 넉넉히
export const ICON_UP = "▲"; // 0x01 상승 운행
export const ICON_DOWN = "▼"; // 0x02 하강 운행
export const LEVEL_COL = 1; // 착상 센서 칸: 맨 윗줄 두 번째 칸

export function positionOf(v) {
  if (v >= 0x80 && v <= 0x93) return [0, v - 0x80];
  if (v >= 0xC0 && v <= 0xD3) return [1, v - 0xC0];
  if (v >= 0x94 && v <= 0xA7) return [2, v - 0x94];
  if (v >= 0xD4 && v <= 0xE7) return [3, v - 0xD4];
  return null;
}

// 착상 센서 3개 → 괘 기호 ☰☱☲☳☴☵☶☷ (위·가운데·아래 줄, 실선 = 켜진 센서)
// 비트: 아래 1, 가운데 2, 위 4. 보드는 이 값을 그대로 아이콘 번호로 보냄 (아래만 켜지면 '_')
export function levelChar(mask) {
  let off = 0; // 유니코드 괘 기호 순서: 끊긴 줄이 1 위, 2 가운데, 4 아래
  if ((mask & 4) === 0) off += 1;
  if ((mask & 2) === 0) off += 2;
  if ((mask & 1) === 0) off += 4;
  return String.fromCharCode(0x2630 + off);
}

// 착상 센서 글자이면 켤 막대 비트(아래 1, 가운데 2, 위 4), 아니면 null
export function levelMask(ch) {
  const c = ch.charCodeAt(0);
  if (ch.length !== 1 || c < 0x2630 || c > 0x2637) return null;
  const off = c - 0x2630;
  let mask = 0;
  if ((off & 1) === 0) mask += 4;
  if ((off & 2) === 0) mask += 2;
  if ((off & 4) === 0) mask += 1;
  return mask;
}

// 글꼴 대신 직접 그리는 아이콘인지
export const isIcon = (ch) => ch === ICON_UP || ch === ICON_DOWN || levelMask(ch) !== null;

// 화면에 그릴 글자. 위치 바이트가 아닌 바이트는 모두 한 칸을 차지
export function charOf(v) {
  switch (v) {
    case 0x01: return ICON_UP;
    case 0x02: return ICON_DOWN;
    case 0x03: case 0x04: case 0x06: case 0x07: return levelChar(v);
    case 0x00: return "⓪"; // 모양을 아직 모르는 아이콘은 번호로
    case 0x05: return "⑤";
    case 0x7E: return "→";
    case 0x7F: return "←";
    case 0xFF: return "█";
  }
  if (v >= 0x08 && v <= 0x1F) return " ";
  if (v >= 0x20 && v <= 0x7D) return String.fromCharCode(v);
  return "?";
}

export class LcdParser {
  constructor(rows = ROWS, cols = COLS) {
    this.rows = rows;
    this.cols = cols;
    this.buffer = Array.from({ length: rows }, () => Array(cols).fill(" "));
    this.clear();
  }

  // 받은 바이트를 화면에 반영. 화면 글자가 바뀌었으면 true
  feed(data) {
    let changed = false;
    for (const b of data) {
      const v = b & 0xFF;
      if (this.pendingRow >= 0 && ++this.pendingAge > MAX_RESUME_GAP) this.pendingRow = -1;
      const pos = positionOf(v);
      if (pos) {
        if (this.curRow >= 0 && !this.segmentHasData) {
          this.pendingRow = this.curRow;
          this.pendingCol = this.curCol;
          this.pendingAge = 0;
        }
        [this.curRow, this.curCol] = pos;
        this.segmentHasData = false;
        continue;
      }
      if (this.curCol >= this.cols && this.pendingRow >= 0) {
        this.curRow = this.pendingRow;
        this.curCol = this.pendingCol;
        this.pendingRow = -1;
      }
      // 착상 칸의 '_'는 밑줄이 아니라 "아래 센서만 켜짐"
      const ch = this.curRow === 0 && this.curCol === LEVEL_COL && v === 0x5F ? levelChar(1) : charOf(v);
      if (this.curRow >= 0 && this.curRow < this.rows && this.curCol < this.cols) {
        this.wroteRows |= 1 << this.curRow;
        if (v === 0x7F) this.wroteCursorRows |= 1 << this.curRow;
        if (this.buffer[this.curRow][this.curCol] !== ch) {
          this.buffer[this.curRow][this.curCol] = ch;
          changed = true;
        }
      }
      this.curCol++;
      this.segmentHasData = true;
    }
    return changed;
  }

  lines() {
    return this.buffer.map((r) => r.join(""));
  }

  // markWrites() 뒤로 글자를 쓴 줄(비트 1 = 1줄)과 커서 글자(0x7F ←)를 쓴 줄. 같은 글자를 다시 써도 셈
  markWrites() {
    this.wroteRows = 0;
    this.wroteCursorRows = 0;
  }

  clear() {
    for (const r of this.buffer) r.fill(" ");
    this.curRow = -1;
    this.curCol = 0;
    this.segmentHasData = false;
    this.pendingRow = -1;
    this.pendingCol = 0;
    this.pendingAge = 0;
    this.markWrites();
  }
}

export const toHex = (bytes) =>
  Array.from(bytes, (b) => (b & 0xFF).toString(16).toUpperCase().padStart(2, "0")).join(" ");
