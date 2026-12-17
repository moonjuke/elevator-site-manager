// 키 → 보낼 바이트가 PC 프로그램과 같은지, 폰 자판 입력 바꿈 처리
import { test } from "node:test";
import assert from "node:assert/strict";
import { keyBytes, inputDiff, splitForSend, SendQueue, textBytes } from "../js/keys.js";

const arr = (u) => Array.from(u);

test("Enter = CR 하나, Backspace = BS, ESC = 1B, 글자는 UTF-8, 화살표는 안 보냄", () => {
  assert.deepEqual(arr(keyBytes("Enter")), [0x0d]);
  assert.deepEqual(arr(keyBytes("Backspace")), [0x08]);
  assert.deepEqual(arr(keyBytes("Escape")), [0x1b]);
  assert.deepEqual(arr(keyBytes("#")), [0x23]);
  assert.deepEqual(arr(keyBytes("한")), [0xed, 0x95, 0x9c]);
  assert.equal(keyBytes("ArrowUp"), null);
});

test("자판 입력 바꿈: 늘어난 글자만, 지운 만큼 BS, 통째로 바뀌면 지웠다 다시", () => {
  assert.deepEqual(arr(inputDiff("", "P")), [0x50]);
  assert.deepEqual(arr(inputDiff("P", "P4")), [0x34]);
  assert.deepEqual(arr(inputDiff("P40", "P4")), [0x08]);
  assert.deepEqual(arr(inputDiff("abc", "abX")), [0x08, 0x58]);
  assert.deepEqual(arr(inputDiff("teh", "the")), [0x08, 0x08, 0x68, 0x65]);
  assert.equal(inputDiff("same", "same").length, 0);
});

test("줄로 보내기: 한 글자씩 (한글 한 글자는 안 쪼갬)", () => {
  assert.deepEqual(splitForSend(textBytes("AB"), 0).map(arr), [[0x41, 0x42]]);
  assert.deepEqual(splitForSend(textBytes("A가\r"), 50).map(arr), [[0x41], [0xea, 0xb0, 0x80], [0x0d]]);
});

test("보내는 줄: 순서·간격 지킴", async () => {
  const sent = [], waits = [];
  const q = new SendQueue(async (b) => { sent.push(arr(b)); }, { sleep: async (ms) => { waits.push(ms); } });
  q.send(textBytes("P4"), 30);
  await q.send(Uint8Array.of(0x0d), 0);
  assert.deepEqual(sent, [[0x50], [0x34], [0x0d]]);
  assert.deepEqual(waits, [30]);
});
