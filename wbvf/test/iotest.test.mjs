// 테스트 모드: 키를 맞게 누르면 다음 화면, 키 없이 바뀌는 화면, 끝에서 처음부터 (가짜 시계)
import { test } from "node:test";
import assert from "node:assert/strict";
import { IoTest, REACT_MS, END, hexBytes, KEY_NAMES } from "../js/iotest.js";
import { IO_TEST } from "../js/iotest-data.js";
import { LcdParser } from "../js/lcd.js";

// 지어낸 화면 (글자 하나로 구분)
const scr = (c) => [0x80, 0xC0, 0x94, 0xD4].map((p) => p.toString(16) + c.charCodeAt(0).toString(16).repeat(20)).join("").toUpperCase();
const STEPS = [[0, 0, scr("A")], [4, 0, scr("B")], [0, 500, scr("C")], [8, 0, scr("D")]];

function clock() {
  let now = 0;
  let id = 0;
  const q = new Map();
  return {
    set: (f, ms) => { q.set(++id, [now + ms, f]); return id; },
    clear: (t) => q.delete(t),
    run(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...q.entries()].filter(([, [at]]) => at <= end).sort((a, b) => a[1][0] - b[1][0])[0];
        if (!due) break;
        q.delete(due[0]);
        now = due[1][0];
        due[1][1]();
      }
      now = end;
    },
  };
}

function make(steps = STEPS) {
  const c = clock();
  const seen = { shown: [], expect: [] };
  const t = new IoTest(steps, { show: (b, i) => seen.shown.push(i), expect: (k) => seen.expect.push(k) }, c);
  return { t, c, seen };
}

test("시작하면 첫 화면, 다음 키 표시", () => {
  const { t, seen } = make();
  t.start();
  assert.deepEqual(seen.shown, [0]);
  assert.equal(t.expect, 4);
  assert.equal(seen.expect.at(-1), 4);
});

test("다른 키는 틀림, 화면 그대로", () => {
  const { t, c, seen } = make();
  t.start();
  assert.equal(t.press(8), "wrong");
  assert.equal(t.press(9), "wrong"); // 조합 키도
  c.run(1000);
  assert.deepEqual(seen.shown, [0]);
});

test("맞는 키 → 조금 뒤 다음 화면, 그 사이 키는 기다림", () => {
  const { t, c, seen } = make();
  t.start();
  assert.equal(t.press(4), "next");
  assert.equal(t.press(4), "wait");
  c.run(REACT_MS - 1);
  assert.deepEqual(seen.shown, [0]);
  c.run(1);
  assert.deepEqual(seen.shown, [0, 1]);
});

test("키 없이 바뀌는 화면은 기다렸다가 저절로, 기다리는 동안 키는 기다림", () => {
  const { t, c, seen } = make();
  t.start();
  t.press(4);
  c.run(REACT_MS);
  assert.equal(t.expect, 0);
  assert.equal(t.press(8), "wait");
  c.run(499);
  assert.deepEqual(seen.shown, [0, 1]);
  c.run(1);
  assert.deepEqual(seen.shown, [0, 1, 2]);
  assert.equal(t.expect, 8);
});

test("끝까지 가면 END, 아무 키나 누르면 처음부터", () => {
  const { t, c, seen } = make();
  t.start();
  t.press(4); c.run(REACT_MS + 500);
  t.press(8); c.run(REACT_MS);
  assert.equal(t.expect, END);
  assert.equal(seen.expect.at(-1), END);
  assert.equal(t.press(1), "restart");
  assert.equal(seen.shown.at(-1), 0);
  assert.equal(t.expect, 4);
});

test("멈추면 남은 화면 바꿈 없음", () => {
  const { t, c, seen } = make();
  t.start();
  t.press(4);
  t.stop();
  c.run(5000);
  assert.deepEqual(seen.shown, [0]);
});

test("16진수 → 바이트", () => {
  assert.deepEqual(Array.from(hexBytes("80FF20")), [0x80, 0xff, 0x20]);
});

test("테스트 화면 자료: 모두 LCD 4줄, 키 값은 ESC·▲·▼·ENT 또는 0", () => {
  assert.ok(IO_TEST.length >= 10);
  assert.equal(IO_TEST[0][0], 0);
  for (const [k, wait, hex] of IO_TEST) {
    assert.ok(k === 0 || KEY_NAMES[k], `키 ${k}`);
    if (k === 0 && hex !== IO_TEST[0][2]) assert.ok(wait > 0);
    const b = hexBytes(hex);
    assert.equal(b.length, 84);
    assert.deepEqual([b[0], b[21], b[42], b[63]], [0x80, 0xC0, 0x94, 0xD4]);
  }
});

test("테스트 화면 자료: 키를 다 맞게 누르면 끝까지 가고, I/O 줄 화면이 나옴", () => {
  const { t, c } = make(IO_TEST);
  const p = new LcdParser();
  const lines = [];
  t.on.show = (b) => { p.feed(b); lines.push(p.lines()[3]); };
  t.start();
  let n = 0;
  while (t.expect !== END && n++ < 200) {
    if (t.expect) t.press(t.expect);
    c.run(5000);
  }
  assert.equal(t.expect, END);
  assert.equal(lines.length, IO_TEST.length);
  for (const name of ["INPUT_1", "INPUT_8", "OUT_1", "OUT_5", "Fr_INV1", "Fr_INV3"]) assert.ok(lines.some((l) => l.startsWith(name)), name);
});
