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

test("체험 보드: 교안 예시 M-1-1-2-3-GO ON → 소프트웨어 버전, GO BACK, CLEAR", () => {
  const fb = new FakeBoard(16);
  const s = new Screen(2, 16);
  s.feed(fb.start());
  for (const f of ["MODULE", "1", "1", "2", "3"]) s.feed(fb.press(f));
  assert.equal(s.lines()[1].trim(), "M-1-1-2-3");
  s.feed(fb.press("GO_ON"));
  assert.deepEqual(s.lines().map((l) => l.trim()), ["Baseline used :", "No. GAA30780DAC"]);
  s.feed(fb.press("GO_ON"));
  assert.match(s.lines()[0], /PAGE 2/);
  s.feed(fb.press("GO_BACK"));
  assert.match(s.lines()[0], /Baseline/);
  s.feed(fb.press("CLEAR"));
  assert.match(s.lines()[0], /DEMO/);
  assert.equal(fb.press("SHIFT"), null);
});
