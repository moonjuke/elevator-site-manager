// SVT 키 배치와 키 바이트
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEYS, DEFAULT_BYTES, parseBytes, encodeKey, toHex } from "../js/keys.js";

test("키 19개, 4칸 × 5줄을 꼭 채움 (ENTER는 2칸)", () => {
  assert.equal(KEYS.length, 19);
  assert.equal(KEYS.reduce((n, k) => n + (k.span || 1), 0), 20);
  for (const k of KEYS) assert.ok(k.id in DEFAULT_BYTES, k.id);
});

test("바이트 글 읽기", () => {
  assert.deepEqual([...parseBytes("4D 0D")], [0x4D, 0x0D]);
  assert.deepEqual([...parseBytes("0x1b,0x4d")], [0x1B, 0x4D]);
  assert.deepEqual([...parseBytes("1B4D")], [0x1B, 0x4D]);
  assert.deepEqual([...parseBytes("'M'")], [0x4D]);
  assert.equal(parseBytes("").length, 0);
  assert.equal(parseBytes("4G"), null);
  assert.equal(parseBytes("ABC"), null);
});

test("키 → 보낼 바이트: 기본값, 바꾼 값, SHIFT 다음 키", () => {
  assert.equal(toHex(encodeKey("MODULE")), "4D");
  assert.equal(toHex(encodeKey("7")), "37");
  assert.equal(encodeKey("SHIFT").length, 0);
  assert.equal(toHex(encodeKey("ENTER", { overrides: { ENTER: "0D 0A" } })), "0D 0A");
  assert.equal(toHex(encodeKey("1", { shift: true, overrides: { SHIFT_1: "21" } })), "21");
  assert.equal(toHex(encodeKey("2", { shift: true })), "32");
});
