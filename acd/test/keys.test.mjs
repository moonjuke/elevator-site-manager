// SVT 키 배치와 키 바이트
import { test } from "node:test";
import assert from "node:assert/strict";
import { KEYS, FUNCS, DEFAULT_BYTES, parseBytes, encodeKey, toHex } from "../js/keys.js";

test("교안 사진대로 4 × 4 = 16키, 왼쪽 열 Module/Function/Set/SHIFT", () => {
  assert.equal(KEYS.length, 16);
  assert.deepEqual([0, 4, 8, 12].map((i) => KEYS[i].id), ["MODULE", "FUNCTION", "SET", "SHIFT"]);
  assert.deepEqual(KEYS.slice(13).map((k) => k.id), ["0", "GO_ON", "CLEAR"]);
  for (const f of FUNCS) assert.ok(f.id in DEFAULT_BYTES, f.id);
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

test("키 → 기능과 바이트: 보통, SHIFT 기능, SHIFT 기능 값이 비었을 때", () => {
  assert.deepEqual([encodeKey("MODULE").func, toHex(encodeKey("MODULE").bytes)], ["MODULE", "4D"]);
  const ent = encodeKey("CLEAR", { shift: true });
  assert.deepEqual([ent.func, toHex(ent.bytes)], ["ENTER", "0D"]);
  const back = encodeKey("GO_ON", { shift: true });
  assert.deepEqual([back.func, toHex(back.bytes)], ["GO_BACK", "3C"]);
  const up = encodeKey("2", { shift: true, overrides: { SHIFT: "1B" } });
  assert.deepEqual([up.func, toHex(up.bytes)], ["UP", "1B 32"]); // SHIFT 바이트 + 키 바이트
  assert.equal(toHex(encodeKey("2", { shift: true, overrides: { UP: "75" } }).bytes), "75");
  assert.equal(encodeKey("MODULE", { shift: true }).func, "MODULE"); // SHIFT 기능 없는 키
});
