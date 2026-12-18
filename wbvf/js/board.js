// 화면 글자로 케이블이 어느 보드에 꽂혔는지 알아봄 (키 보내는 방식 '자동'에서 씀)
//
// 도어 보드는 모든 화면의 1·2줄이 "  Pn DOOR OPERATOR" / "   <보드 이름> BOARD" (메뉴·설정 안쪽 화면도 80·C0 줄을 다시 보냄)
//   - 2026-12-11 신풍초: "  P3 DOOR OPERATOR" / "   GT-DINV BOARD" (첫 화면 0.22초, 메뉴 2초마다)
//   - 2026-12-16 도어컨트롤3: "  P2 DOOR OPERATOR" / "    CTW3S2 BOARD" (메뉴 2초마다)
// 제어반 트러블슈팅 매뉴얼(wb2020)에는 "DOOR OPERATOR" 글이 없음.
// "DINV"만으로 찾으면 안 됨: 제어반에도 도어 인버터(DINV) 통신 데이터를 보여 주는 화면이 있음
//
// 도어 보드 화면을 마지막으로 본 뒤 HOLD_MS 동안은 도어 보드로 봄 (받을 때마다 봄: 같은 화면을 다시 보내도 셈)
//   이미 도어 보드로 본 동안에는 1·2줄이 메인 메뉴 글("01 MONITOR"/"02 PROGRAM")이어도 도어 보드 화면으로 셈
//   (2026-12-16 도어컨트롤6: CTW3S2 메인 메뉴에서 ▲ 를 누르면 1줄 '02 PROGRAM'·2줄 '01 MONITOR'로 머리글이 다 덮이고
//    보드가 그 화면을 2초마다 다시 보냄 → 10초 뒤 제어반 방식으로 바뀌어 버렸음. 처음 알아볼 때는 이 글로 정하지 않음)
//   (키 값이 어쩌다 이상하게 먹으면 1·2줄에 메뉴 글이 잠깐 그려지는 일이 있어서 바로 풀지 않음,
//    케이블을 폰에 꽂은 채 제어반으로 옮겨 꽂으면 이 시간이 지나 제어반 방식으로 돌아옴)

export const DOOR_HOLD_MS = 10000;
// 기록에서 본 도어 보드 이름 (1줄이 덮여 있어도 2줄로 알아보게)
export const DOOR_BOARDS = ["GT-DINV", "CTW3S2"];

const line = (lines, i) => String((lines && lines[i]) || "");

export function isDoorScreen(lines) {
  const l2 = line(lines, 1);
  return line(lines, 0).includes("DOOR OPERATOR") || DOOR_BOARDS.some((n) => l2.includes(n));
}

// 도어 보드 화면이면 2줄의 보드 이름 ("CTW3S2 BOARD" → "CTW3S2"), 아니면 ""
export function doorBoardName(lines) {
  if (!isDoorScreen(lines)) return "";
  const m = /^\s*(\S+)\s+BOARD\s*$/.exec(line(lines, 1));
  return m ? m[1] : "";
}

export class BoardWatch {
  constructor(holdMs = DOOR_HOLD_MS) {
    this.holdMs = holdMs;
    this.reset();
  }

  reset() {
    this.doorAt = -Infinity;
    this.last = "";
    this.name = ""; // 마지막으로 본 도어 보드 이름
  }

  // 화면이 바뀔 때마다 부름
  see(lines, now) {
    if (!isDoorScreen(lines)) {
      if (this.board(now) === "door" && (isDoorMainMenuLine(line(lines, 0)) || isDoorMainMenuLine(line(lines, 1)))) this.doorAt = now;
      return;
    }
    this.doorAt = now;
    const n = doorBoardName(lines);
    if (n) this.name = n;
  }

  // "door" 또는 "" (모름·제어반)
  board(now) {
    return now - this.doorAt <= this.holdMs ? "door" : "";
  }

  // 화면에 쓸 이름: "도어 컨트롤 CTW3S2" (이름을 못 읽었으면 "도어 컨트롤")
  label() {
    return this.name ? `도어 컨트롤 ${this.name}` : "도어 컨트롤";
  }

  // 보드가 바뀌었으면 새 값, 아니면 null (로그·알림을 한 번만 남기려고)
  changed(now) {
    const b = this.board(now);
    if (b === this.last) return null;
    this.last = b;
    return b;
  }
}

// ---------------------------------------------------------------- 도어 보드 메뉴 안내
// 2026-12-16 도어컨트롤4·5 기록 (CTW3S2, 웹 1.7, 한 바이트 키)으로 본 메뉴 움직임:
//   첫 화면(S/W VERSION, ▲▼ = 모니터 값) ⇄ ESC ⇄ 메인 메뉴(01 MONITOR / 02 PROGRAM) → ENT → 하위 메뉴 → ENT → 항목
//   - ESC로 메인 메뉴에 올라갈 때 보드가 아무것도 안 보냄(화면 그대로, 모니터 값 새로 보내기도 멈춤).
//     ESC 55번 중 9번이 0.45초 동안 받은 것 없음 → 그중 8번은 다음 키가 메인 메뉴에서처럼 먹음
//     (ESC → 첫 화면, ENT → 하위 메뉴, ▼ → 1줄에 메뉴 글). 나머지 1번은 조합 키 바로 뒤
//   - 메인 메뉴 글은 1줄(80, 머리글 자리)과 3줄 가운데(A0)에 씀 → 머리글이 덮이고 3줄 글과 겹쳐 보임.
//     보드가 화면 전체를 다시 그릴 때(항목 들어감·첫 화면)까지 1줄에 남음
//   - 조합 키 값(09, 0A)은 두 키를 따로 처리함: ESC+ENT 뒤 1·2줄에도 메뉴 목록, ▲+ENT 로 FACTORY 비밀번호 화면까지 들어감
//   - 메인 메뉴에서 ▲▼ 를 누르면 보드가 고른 메뉴를 1줄에 씀(다른 메뉴는 2줄 C0 또는 3줄 가운데 A0). 보드는 커서(←)를 안 붙임.
//     기록 4: ENT 직전 1줄 = 들어간 메뉴 (09:32:37·09:32:52 02 PROGRAM → PROGRAM 하위 메뉴), 기록 5 09:34:06 01 MONITOR → MONITOR 하위 메뉴
//   - 하위 메뉴에서 ▼ 를 눌러도 1줄에 '01 MONITOR'를 함께 쓸 때가 있음(그때는 3·4줄에 보드 커서 ← 도 씀, 2026-12-16 사용자 화면)
// GT-DINV 는 메인 메뉴를 3·4줄에 ← 와 함께 그림(12/11 기록), 한 바이트 키도 현장 확인 전이라 아래 안내·화살표를 붙이지 않음
export const LINE1_MENU_BOARDS = ["CTW3S2"];
export const QUIET_ESC_MS = 450;

// 1줄이 도어 보드 메인 메뉴 글인지 ("01 MONITOR", "02 PROGRAM". 받는 중 섞인 "02 MONITOR" 같은 줄은 아님)
export const isDoorMainMenuLine = (text) => /^\s*(01 MONITOR|02 PROGRAM)\s*$/.test(String(text || ""));

// 메인 메뉴에서 고른 메뉴(1줄) 끝에 웹이 화살표를 붙일지 (2026-12-16 사용자 요청 "위쪽 선택할 때도 화살표")
//  lastKey: 마지막으로 보낸 키 값, wroteRows·cursorRows: 그 키를 보낸 뒤 글자·← 를 쓴 줄 (LcdParser.markWrites)
//  ▲▼ 뒤 보드가 1줄에 메인 메뉴 글을 쓰고, 3·4줄에 ← 를 안 썼을 때만 (하위 메뉴 커서 이동과 구별)
export function doorMenuArrow(lastKey, wroteRows, cursorRows, line1) {
  return (lastKey === 0x02 || lastKey === 0x04) && (wroteRows & 1) !== 0 && (cursorRows & 0b1100) === 0 && isDoorMainMenuLine(line1);
}

// ESC를 보낸 뒤 보드가 아무것도 안 보내면 한 번 알려 줌
export class QuietEscWatch {
  constructor(waitMs = QUIET_ESC_MS) {
    this.waitMs = waitMs;
    this.at = 0;
  }

  // ESC를 보냄
  sent(now) {
    this.at = now;
  }

  // 받은 것이 있거나 다른 키를 보냄 → 기다리던 것 취소
  cancel() {
    this.at = 0;
  }

  // ESC 뒤 waitMs 가 지나도록 아무것도 안 받았으면 한 번만 true
  check(now) {
    if (!this.at || now - this.at < this.waitMs) return false;
    this.at = 0;
    return true;
  }
}
