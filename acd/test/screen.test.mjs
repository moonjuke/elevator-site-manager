// 화면 해석(추정 형식)과 체험 보드
import { test } from "node:test";
import assert from "node:assert/strict";
import { Screen } from "../js/screen.js";
import { FakeBoard } from "../js/demo.js";

const b = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

test("글자와 CR/LF", () => {
  const s = new Screen(2, 8);
  s.feed(b("HELLO\r\nWORLD"));
  assert.deepEqual(s.lines(), ["HELLO   ", "WORLD   "]);
});

test("ESC [ 커서 위치·지우기", () => {
  const s = new Screen(2, 8);
  s.feed(b("AAAAAAAABBBBBBBB"));
  s.feed(b("\x1b[2;3HXY\x1b[1;5H\x1b[K"));
  assert.deepEqual(s.lines(), ["AAAA    ", "BBXYBBBB"]);
  s.feed(b("\x1b[2J"));
  assert.deepEqual(s.lines(), ["        ", "        "]);
});

test("마지막 줄 다음은 위로 밀림, 패리티 비트 무시", () => {
  const s = new Screen(2, 4);
  s.feed(b("1111\n\r2222\n\r3333"));
  assert.deepEqual(s.lines(), ["2222", "3333"]);
  s.feed(Uint8Array.from([0x0C, 0xC1])); // FF, 'A'|0x80
  assert.deepEqual(s.lines(), ["A   ", "    "]);
});

const show = (s, fb, funcs) => { for (const f of funcs) { const out = fb.press(f); if (out) s.feed(out); } return s.lines().map((l) => l.trimEnd()); };

test("체험 보드: 시작 화면, Module, 매뉴얼 예시 M-1-1-2-3-GO ON", () => {
  const fb = new FakeBoard(16);
  const s = new Screen(2, 16);
  s.feed(fb.start());
  assert.deepEqual(s.lines().map((l) => l.trim()), ["Service Tool", "MCS Mode"]);
  assert.deepEqual(show(s, fb, ["MODULE"]), ["ACD2 Main Menu", "1:GECB 2:DRIVE"]);
  assert.deepEqual(show(s, fb, ["1", "1", "2", "3"]), ["No. GAADAC-K12", "16-JAN-09 19:21"]);
  assert.deepEqual(show(s, fb, ["GO_ON"]), ["Baseline used :", "No. GAA30780DAC"]);
  assert.deepEqual(show(s, fb, ["GO_BACK"]), ["No. GAADAC-K12", "16-JAN-09 19:21"]);
  assert.deepEqual(show(s, fb, ["FUNCTION"]), ["TEST - Menu    >", "Events=1 Diag=2"]);
  assert.deepEqual(show(s, fb, ["SET"]), ["GECB - Menu", "System=1 Tools=2"]);
  assert.equal(fb.press("SHIFT"), null);
});

test("체험 보드: 단축 키, 이벤트 지우기 입력, DRIVE 메뉴 GO ON + ENTER", () => {
  const fb = new FakeBoard(16);
  const s = new Screen(2, 16);
  assert.deepEqual(show(s, fb, ["ENT_CALL"]), ["A-00 IDL ST][[ ]", "C> U02D01 A 1C"]);
  show(s, fb, ["MODULE", "1", "1", "2", "7", "1"]);
  assert.equal(s.lines()[1].trimEnd(), "n=0 y=1 1_");
  assert.deepEqual(show(s, fb, ["ENTER"]), ["Erase EVENTS ?", "done!"]);
  show(s, fb, ["MODULE", "2", "GO_ON"]);
  assert.match(s.lines()[0].trimEnd(), /^EVENT LOG\s+2$/);
  show(s, fb, ["GO_BACK", "ENTER", "GO_ON", "GO_ON", "ENTER"]);
  assert.deepEqual(s.lines().map((l) => l.trimEnd()), ["Vel : Ref  Fbk", "       0     0"]);
});

test("체험 메뉴 화면은 모두 16칸 안", async () => {
  const { MENU } = await import("../js/demo.js");
  for (const [k, v] of Object.entries(MENU)) for (const p of v.pages) for (const l of p) assert.ok(l.length <= 16, `${k}: ${l}`);
});
