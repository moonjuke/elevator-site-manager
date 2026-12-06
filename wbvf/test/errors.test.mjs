// LCD 에러 찾기·설명 찾기·나누기 글
import { test } from "node:test";
import assert from "node:assert/strict";
import { findErrors, lookup, allNotes, exportText, parseText, mergeNotes, BUILTIN } from "../js/errors.js";

const pad = (s) => s.padEnd(20).slice(0, 20);
const screen = (...rows) => [0, 1, 2, 3].map((i) => pad(rows[i] || ""));

test("현장 기록 화면: 넷째 줄 ER_RMS_COMM [136]", () => {
  const lines = screen("▼    5(5  )06:08:19", "Auto_Drive", "RUN_DOWN", "ER_RMS_COMM    [136]");
  assert.deepEqual(findErrors(lines), [{ name: "ER_RMS_COMM", num: "136", cut: false }]);
});

test("번호 앞 0은 뗌, 번호가 아직 안 왔으면 빈칸", () => {
  assert.deepEqual(findErrors(screen("None               0", "ER_P24V_OFF    [001]")), [{ name: "ER_P24V_OFF", num: "1", cut: false }]);
  assert.deepEqual(findErrors(screen("", "", "", "ER_RMS_COMM")), [{ name: "ER_RMS_COMM", num: "", cut: false }]);
});

test("에러가 없거나 다른 낱말 안의 ER_는 무시", () => {
  assert.deepEqual(findErrors(screen("Auto_Drive", "Door_Opening", "OVER_LOAD", "")), []);
  assert.deepEqual(findErrors(screen("ER_", "", "", "")), []);
});

test("같은 에러는 한 번, 여러 에러는 화면 순서대로", () => {
  const lines = screen("ER_A1 [1]", "ER_B2 [2]", "ER_A1 [1]", "");
  assert.deepEqual(findErrors(lines).map((e) => e.name), ["ER_A1", "ER_B2"]);
});

test("줄 끝에서 잘린 이름은 cut", () => {
  const [e] = findErrors(screen("", "", "", "ER_VERY_LONG_NAME_XY"));
  assert.equal(e.cut, true);
});

test("설명 찾기: 폰에 적은 것 → 기본", () => {
  const err = { name: "ER_P24V_OFF", cut: false };
  assert.equal(lookup(err).own, false);
  assert.match(lookup(err).note.cond, /24V 전원 신호 없음/);
  const own = { ER_P24V_OFF: { cond: "내 설명", act: "", check: "" } };
  assert.deepEqual(lookup(err, own), { key: "ER_P24V_OFF", note: own.ER_P24V_OFF, own: true });
  assert.equal(lookup({ name: "ER_RMS_COMM", cut: false }), null);
  // 빈 설명은 없는 것과 같음 → 기본으로
  assert.equal(lookup(err, { ER_P24V_OFF: { cond: " ", act: "", check: "" } }).own, false);
});

test("잘린 이름은 앞이 같은 것이 하나뿐일 때만", () => {
  const own = { ER_DOOR_OPEN_TIMEOUT_X: { cond: "a" }, ER_DOOR_CLOSE_TIMEOUT: { cond: "b" } };
  assert.equal(lookup({ name: "ER_DOOR_OPEN_TIMEOUT", cut: true }, own).key, "ER_DOOR_OPEN_TIMEOUT_X");
  assert.equal(lookup({ name: "ER_DOOR_", cut: true }, own), null);
  assert.equal(lookup({ name: "ER_DOOR_OPEN_TIMEOUT", cut: false }, own), null);
});

test("나누기 글: 내보낸 것을 다시 읽으면 같음 (여러 줄 포함)", () => {
  const notes = allNotes({ ER_RMS_COMM: { cond: "원격 감시 통신 끊김", act: "운행은 계속", check: "통신선 확인\nRMS 보드 전원" } });
  const text = exportText(notes);
  assert.match(text, /^ER_P24V_OFF\n조건: 24V 전원 신호 없음\n  \(감지 조건 유지 시간: 50ms\)/);
  assert.match(text, /\n\nER_RMS_COMM\n조건: 원격 감시 통신 끊김\n동작: 운행은 계속\n점검: 통신선 확인\n  RMS 보드 전원$/);
  assert.deepEqual(parseText(text), notes);
});

test("나누기 글: 카톡에서 붙여 넣은 모양도 읽음", () => {
  const got = parseText("[ER_X1] (12)\r\n조건 : 가\n나\n동작：다\n\n아무 말\nER_Y2 [003]\n점검: 라");
  assert.deepEqual(got, {
    ER_X1: { cond: "가\n나", act: "다", check: "" },
    ER_Y2: { cond: "", act: "", check: "라" },
  });
  assert.deepEqual(parseText("ER_EMPTY\n\n"), {});
});

test("받아 온 설명 합치기: 새것·바뀐 것만 세고, 기본과 같으면 따로 안 둠", () => {
  const base = { ...BUILTIN.ER_P24V_OFF };
  const r1 = mergeNotes({}, { ER_P24V_OFF: base, ER_NEW: { cond: "x", act: "", check: "" } });
  assert.deepEqual(Object.keys(r1.own), ["ER_NEW"]);
  assert.equal(r1.added, 1);
  assert.equal(r1.changed, 0);
  const r2 = mergeNotes(r1.own, { ER_NEW: { cond: "y", act: "", check: "" }, ER_P24V_OFF: { ...base, act: "고침" } });
  assert.equal(r2.changed, 2);
  assert.equal(r2.own.ER_NEW.cond, "y");
  assert.equal(r2.own.ER_P24V_OFF.act, "고침");
});
