// 화면 글자로 케이블이 어느 보드에 꽂혔는지 알아봄 (키 보내는 방식 '자동'에서 씀)
//
// 도어 보드(현대 GT-DINV, 2026-12-11 신풍초 기록): 모든 화면의 1·2줄이 "  P3 DOOR OPERATOR" / "   GT-DINV BOARD"
//   (첫 화면·메뉴·PROGRAM 안쪽·CAR LOAD 화면 모두 80·C0 줄을 다시 보냄. 첫 화면 0.22초, 메뉴 2초마다)
// 제어반 트러블슈팅 매뉴얼(wb2020)에는 이 두 글이 없음.
// "DINV"만으로 찾으면 안 됨: 제어반에도 도어 인버터(DINV) 통신 데이터를 보여 주는 화면이 있음
//
// 도어 보드 화면을 마지막으로 본 뒤 HOLD_MS 동안은 도어 보드로 봄
//   (키 값이 어쩌다 이상하게 먹으면 1·2줄에 메뉴 글이 잠깐 그려지는 일이 있어서 바로 풀지 않음,
//    케이블을 폰에 꽂은 채 제어반으로 옮겨 꽂으면 이 시간이 지나 제어반 방식으로 돌아옴)

export const DOOR_HOLD_MS = 10000;

export function isDoorScreen(lines) {
  const l1 = (lines && lines[0]) || "";
  const l2 = (lines && lines[1]) || "";
  return l1.includes("DOOR OPERATOR") || l2.includes("GT-DINV");
}

export class BoardWatch {
  constructor(holdMs = DOOR_HOLD_MS) {
    this.holdMs = holdMs;
    this.reset();
  }

  reset() {
    this.doorAt = -Infinity;
    this.last = "";
  }

  // 화면이 바뀔 때마다 부름
  see(lines, now) {
    if (isDoorScreen(lines)) this.doorAt = now;
  }

  // "door" 또는 "" (모름·제어반)
  board(now) {
    return now - this.doorAt <= this.holdMs ? "door" : "";
  }

  // 보드가 바뀌었으면 새 값, 아니면 null (로그·알림을 한 번만 남기려고)
  changed(now) {
    const b = this.board(now);
    if (b === this.last) return null;
    this.last = b;
    return b;
  }
}
