import { test } from "node:test";
import assert from "node:assert/strict";
import { clockParts } from "../js/record.js";

// 2026-12-01 21:58:07 서울 = 12:58:07 UTC
const t = Date.UTC(2026, 11, 1, 12, 58, 7);

test("LCD 위 시계: 날짜·요일·24시간", () => {
  assert.deepEqual(clockParts(t, "Asia/Seoul"), { date: "2026.12.01 (화)", time: "21:58:07" });
});

test("오후도 24시간으로, 자정은 00시", () => {
  assert.equal(clockParts(Date.UTC(2026, 11, 6, 15, 0, 0), "Asia/Seoul").date, "2026.12.07 (월)");
  assert.equal(clockParts(Date.UTC(2026, 11, 6, 15, 0, 0), "Asia/Seoul").time, "00:00:00");
  assert.equal(clockParts(Date.UTC(2026, 11, 6, 6, 5, 9), "Asia/Seoul").time, "15:05:09");
});

test("요일 일~토", () => {
  const days = [];
  for (let d = 0; d < 7; d++) days.push(clockParts(Date.UTC(2026, 10, 29 + d, 3), "Asia/Seoul").date.slice(-2, -1));
  assert.deepEqual(days, ["일", "월", "화", "수", "목", "금", "토"]);
});
