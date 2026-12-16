// 화면 글자로 도어 보드 알아보기 (키 보내는 방식 '자동')
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDoorScreen, doorBoardName, BoardWatch, DOOR_HOLD_MS, QuietEscWatch, QUIET_ESC_MS, LINE1_MENU_BOARDS, isDoorMainMenuLine, doorMenuArrow } from "../js/board.js";

// 2026-12-11 기록에 나온 도어 보드 화면 모양 (1·2줄 머리는 모든 화면에 있음)
const DOOR_FIRST = ["  P3 DOOR OPERATOR  ", "   GT-DINV BOARD    ", "S/W VERSION : V1.02 ", "BOARD CHECK : GOOD  "];
const DOOR_MENU = ["  P3 DOOR OPERATOR  ", "   GT-DINV BOARD    ", "01 MONITOR          ", "02 PROGRAM         ←"];
// 2026-12-16 도어컨트롤3 기록에 나온 다른 도어 보드
const CTW_MENU = ["  P2 DOOR OPERATOR  ", "    CTW3S2 BOARD    ", "04 FACTORY          ", "01 CONTROL         \u2190"];
const CTW_VALUE = ["  P2 DOOR OPERATOR  ", "    CTW3S2 BOARD    ", "02 RATING V        \u2190", "      130[Vrms]     "];
// 키 값이 이상하게 먹었을 때 1·2줄에 메뉴 글이 그려진 화면
const DOOR_ODD = ["02 PROGRAM          ", "01 MONITOR          ", "S/W VERSION : V1.02 ", "BOARD CHECK : GOOD  "];
// 제어반 화면 (지어낸 예: DINV 글자가 들어간 줄)
const PANEL_IO = ["SAMPLE DATA         ", "DINV A  : 00000000  ", "DINV B  : 00010000  ", "DINV C  : 00000000  "];
const PANEL_RUN = ["  5 (B1) 09:45:35   ", "Auto_Drive          ", "RUN_UP              ", "                    "];

test("도어 보드 화면: 1줄 DOOR OPERATOR 또는 2줄 GT-DINV", () => {
  assert.equal(isDoorScreen(DOOR_FIRST), true);
  assert.equal(isDoorScreen(DOOR_MENU), true);
  assert.equal(isDoorScreen(["", "   GT-DINV BOARD    ", "", ""]), true);
});

test("CTW3S2 도어 보드도 도어 보드 (1줄 P2 DOOR OPERATOR, 2줄만 있어도)", () => {
  assert.equal(isDoorScreen(CTW_MENU), true);
  assert.equal(isDoorScreen(CTW_VALUE), true);
  assert.equal(isDoorScreen(["01 CONTROL          ", "    CTW3S2 BOARD    ", "", ""]), true);
});

test("보드 이름은 2줄에서 읽음", () => {
  assert.equal(doorBoardName(DOOR_FIRST), "GT-DINV");
  assert.equal(doorBoardName(CTW_VALUE), "CTW3S2");
  assert.equal(doorBoardName(["  P9 DOOR OPERATOR  ", "   NEWBRD BOARD     ", "", ""]), "NEWBRD"); // 처음 보는 이름도
  assert.equal(doorBoardName(["  P2 DOOR OPERATOR  ", "02 PROGRAM          ", "", ""]), ""); // 2줄이 덮였으면 모름
  assert.equal(doorBoardName(PANEL_RUN), "");
});

test("label: 본 보드 이름으로, 못 읽었으면 '도어 컨트롤'", () => {
  const w = new BoardWatch();
  assert.equal(w.label(), "도어 컨트롤");
  w.see(CTW_MENU, 10);
  assert.equal(w.label(), "도어 컨트롤 CTW3S2");
  w.see(["  P2 DOOR OPERATOR  ", "01 MONITOR          ", "", ""], 20); // 2줄이 잠깐 덮여도 이름 유지
  assert.equal(w.label(), "도어 컨트롤 CTW3S2");
  w.see(DOOR_MENU, 30); // 다른 도어 보드로 옮겨 꽂으면 바뀜
  assert.equal(w.label(), "도어 컨트롤 GT-DINV");
  w.reset();
  assert.equal(w.label(), "도어 컨트롤");
});

test("제어반 화면은 도어 보드가 아님 (DINV 글자가 있어도)", () => {
  assert.equal(isDoorScreen(PANEL_IO), false);
  assert.equal(isDoorScreen(PANEL_RUN), false);
  assert.equal(isDoorScreen(DOOR_ODD), false);
  assert.equal(isDoorScreen([]), false);
  assert.equal(isDoorScreen(null), false);
});

test("처음엔 모름, 도어 보드 화면을 보면 door", () => {
  const w = new BoardWatch();
  assert.equal(w.board(0), "");
  w.see(DOOR_FIRST, 100);
  assert.equal(w.board(100), "door");
});

test("이상한 화면이 잠깐 끼어도 door 유지, 10초 동안 도어 화면이 없으면 풀림", () => {
  const w = new BoardWatch();
  w.see(DOOR_MENU, 1000);
  w.see(PANEL_IO, 1100);
  assert.equal(w.board(1100), "door");
  assert.equal(w.board(1000 + DOOR_HOLD_MS), "door");
  w.see(PANEL_RUN, 5000);
  assert.equal(w.board(1000 + DOOR_HOLD_MS + 1), "");
});

test("같은 도어 화면을 계속 받으면 10초가 지나도 door (받을 때마다 see)", () => {
  const w = new BoardWatch();
  for (let t = 0; t <= 3 * DOOR_HOLD_MS; t += 220) w.see(DOOR_FIRST, t);
  assert.equal(w.board(3 * DOOR_HOLD_MS), "door");
});

test("도어 보드로 본 동안 1·2줄이 메인 메뉴 글로 다 덮여도 door 유지 (도어컨트롤6)", () => {
  // 2026-12-16 도어컨트롤6 10:06:44~: ▲ 뒤 1줄 '02 PROGRAM'·2줄 '01 MONITOR', 보드가 2초마다 다시 보냄
  const MAIN = ["02 PROGRAM          ", "01 MONITOR          ", " ELECTRIC POWER     ", "     0.0 [W]        "];
  const w = new BoardWatch();
  w.see(CTW_MENU, 0);
  for (let t = 2000; t <= 30000; t += 2000) w.see(MAIN, t);
  assert.equal(w.board(30000), "door");
  assert.equal(w.board(30000 + DOOR_HOLD_MS + 1), ""); // 그 뒤로 아무것도 없으면 풀림
});

test("메인 메뉴 글만으로는 처음에 도어 보드로 정하지 않음", () => {
  const w = new BoardWatch();
  w.see(DOOR_ODD, 0);
  assert.equal(w.board(0), "");
  w.see(CTW_MENU, 100);
  w.see(PANEL_RUN, 200);
  w.see(DOOR_ODD, 100 + DOOR_HOLD_MS + 1); // 풀린 뒤에는 이어 주지 않음
  assert.equal(w.board(100 + DOOR_HOLD_MS + 1), "");
});

test("changed: 바뀔 때만 한 번 알려 줌", () => {
  const w = new BoardWatch();
  assert.equal(w.changed(0), null); // 처음 "" 그대로
  w.see(DOOR_FIRST, 10);
  assert.equal(w.changed(10), "door");
  w.see(DOOR_FIRST, 230);
  assert.equal(w.changed(230), null);
  assert.equal(w.changed(230 + DOOR_HOLD_MS + 1), "");
  assert.equal(w.changed(230 + DOOR_HOLD_MS + 2), null);
});

test("reset: 새로 접속하면 모름으로", () => {
  const w = new BoardWatch();
  w.see(DOOR_FIRST, 10);
  w.changed(10);
  w.reset();
  assert.equal(w.board(20), "");
  assert.equal(w.changed(20), null);
});

test("ESC 뒤 무응답: 기다린 시간이 지나도록 받은 것이 없을 때만 한 번", () => {
  const w = new QuietEscWatch();
  assert.equal(w.check(1000), false); // 보낸 ESC 없음
  w.sent(1000);
  assert.equal(w.check(1000 + QUIET_ESC_MS - 1), false);
  assert.equal(w.check(1000 + QUIET_ESC_MS), true);
  assert.equal(w.check(1000 + QUIET_ESC_MS + 100), false); // 한 번만
  w.sent(5000);
  w.cancel(); // 화면을 받음 또는 다른 키를 보냄
  assert.equal(w.check(9000), false);
});

test("ESC 무응답 안내·메인 메뉴 화살표는 기록으로 확인한 보드(CTW3S2)에만", () => {
  assert.deepEqual(LINE1_MENU_BOARDS, ["CTW3S2"]);
});

test("1줄이 도어 보드 메인 메뉴 글인지", () => {
  assert.equal(isDoorMainMenuLine("01 MONITOR          "), true);
  assert.equal(isDoorMainMenuLine("02 PROGRAM          "), true);
  assert.equal(isDoorMainMenuLine(DOOR_ODD[0]), true);
  assert.equal(isDoorMainMenuLine(CTW_MENU[0]), false); // 머리글
  assert.equal(isDoorMainMenuLine("01 CONTROL          "), false); // 하위 메뉴
  assert.equal(isDoorMainMenuLine(PANEL_RUN[0]), false);
  assert.equal(isDoorMainMenuLine("02 MONITOR          "), false); // 받는 중 두 글이 섞인 줄
  assert.equal(isDoorMainMenuLine(undefined), false);
});

test("메인 메뉴 화살표: ▲▼ 뒤 1줄에 메인 메뉴 글을 쓰고 3·4줄에 ← 를 안 썼을 때만", () => {
  const UP = 0x02, DOWN = 0x04, ESC = 0x01, ENT = 0x08;
  const ROW1 = 0b0001, ROW3 = 0b0100, ROW4 = 0b1000;
  // 기록 4 09:32:51 ▼ → 80 '02 PROGRAM' 만 받음
  assert.equal(doorMenuArrow(DOWN, ROW1, 0, "02 PROGRAM          "), true);
  // 기록 4 09:32:36 ▲ → 80 '02 PROGRAM', C0 '01 MONITOR', 3·4줄 모니터 값 (← 없음)
  assert.equal(doorMenuArrow(UP, ROW1 | 0b0010 | ROW3 | ROW4, 0, "02 PROGRAM          "), true);
  // 하위 메뉴에서 ▼: 1줄 '01 MONITOR' 와 함께 4줄 '03 MOTOR ←' 를 씀 (2026-12-16 사용자 화면)
  assert.equal(doorMenuArrow(DOWN, ROW1 | ROW3 | ROW4, ROW4, "01 MONITOR          "), false);
  // 1줄을 이번 키 뒤로 안 씀 (남아 있던 글)
  assert.equal(doorMenuArrow(DOWN, ROW3 | ROW4, 0, "01 MONITOR          "), false);
  // ▲▼ 가 아닌 키 뒤
  assert.equal(doorMenuArrow(ENT, ROW1, 0, "02 PROGRAM          "), false);
  assert.equal(doorMenuArrow(ESC, ROW1, 0, "02 PROGRAM          "), false);
  // 1줄이 머리글
  assert.equal(doorMenuArrow(DOWN, ROW1 | ROW3 | ROW4, 0, CTW_MENU[0]), false);
});
