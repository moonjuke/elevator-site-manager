// 터미널 화면 처리가 PC 프로그램(CPIx Serial Terminal)과 같은지
import { test } from "node:test";
import assert from "node:assert/strict";
import { Terminal, BlankLineFilter } from "../js/term.js";

test("CR은 줄 처음으로, 다음 글자가 덮어씀", () => {
  const t = new Terminal();
  t.write("ABCDE\rxy");
  assert.deepEqual(t.lines, ["xyCDE"]);
  assert.equal(t.col, 2);
});

test("LF는 다음 줄 처음으로, CRLF도 한 줄", () => {
  const t = new Terminal();
  t.write("one\r\ntwo\nthree");
  assert.deepEqual(t.lines, ["one", "two", "three"]);
  assert.equal(t.text(), "one\ntwo\nthree");
});

test("BS는 한 칸 뒤로 가며 빈칸으로 (줄 처음에서는 그대로)", () => {
  const t = new Terminal();
  t.write("P40\b\b");
  assert.deepEqual(t.lines, ["P  "]);
  assert.equal(t.col, 1);
  t.write("1");
  assert.deepEqual(t.lines, ["P1 "]);
  const u = new Terminal();
  u.write("\b\bA");
  assert.deepEqual(u.lines, ["A"]);
});

test("줄 끝보다 뒤에 쓰면 빈칸으로 채움, 그 밖의 제어 문자는 버림", () => {
  const t = new Terminal();
  t.write("AB\rABCD\x07\x1b\x00E");
  assert.deepEqual(t.lines, ["ABCDE"]);
  const u = new Terminal();
  u.write("\tX");
  assert.deepEqual(u.lines, ["\tX"]);
});

test("한글도 한 칸", () => {
  const t = new Terminal();
  t.write("모터 확인\r모");
  assert.deepEqual(t.lines, ["모터 확인"]);
  t.write("\b");
  assert.deepEqual(t.lines, [" 터 확인"]);
});

test("최대 줄 수를 넘으면 앞 줄부터 버림", () => {
  const t = new Terminal(3);
  t.write("a\nb\nc\nd\ne");
  assert.deepEqual(t.lines, ["c", "d", "e"]);
  assert.equal(t.row, 2);
  assert.equal(t.dropped, 2);
});

test("지우기", () => {
  const t = new Terminal();
  t.write("x\ny");
  t.clear();
  assert.deepEqual(t.lines, [""]);
  assert.equal(t.text(), "");
});

test("빈 줄 겹침: 줄바꿈뿐인 덩어리가 0.1초 안에 또 오면 버림", () => {
  const f = new BlankLineFilter();
  assert.equal(f.pass("\r\n", 1000), true);
  assert.equal(f.pass("\r\n", 1050), false);
  assert.equal(f.pass("\n", 1099), false);
  assert.equal(f.pass("\r\n", 1100), true);   // 0.1초 지남
  assert.equal(f.pass("OK\r\n", 1110), true); // 글자가 있으면 늘 씀, 기록 지움
  assert.equal(f.pass("\r\n", 1120), true);
  assert.equal(f.pass("", 1130), false);
});
