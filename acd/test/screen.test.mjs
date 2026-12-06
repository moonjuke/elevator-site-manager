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

test("체험 보드: MODULE → 1 → GO ON, SETUP 값 고치기", () => {
  const fb = new FakeBoard(16);
  const s = new Screen(2, 16);
  s.feed(fb.start());
  assert.match(s.lines()[1], /PRESS MODULE/);
  s.feed(fb.press("MODULE"));
  assert.match(s.lines()[0], /SELECT MODULE/);
  s.feed(fb.press("1"));
  assert.match(s.lines()[0], /^1-1 CAR POSITION/);
  s.feed(fb.press("GO_ON"));
  assert.match(s.lines()[0], /^1-2 DOOR STATE/);
  s.feed(fb.press("MODULE")); s.feed(fb.press("3")); s.feed(fb.press("SET"));
  s.feed(fb.press("1")); s.feed(fb.press("5")); s.feed(fb.press("ENTER"));
  assert.match(s.lines()[1], /^15 /);
});
