// LCD 에러 찾기·에러표에서 설명 찾기·나누기 글
import { test } from "node:test";
import assert from "node:assert/strict";
import { findErrors, buildIndex, resolve, lookup, exportText, parseText, mergeNotes, readTable, normName } from "../js/errors.js";

const pad = (s) => s.padEnd(20).slice(0, 20);
const screen = (...rows) => [0, 1, 2, 3].map((i) => pad(rows[i] || ""));

// 시험용 에러표 (실제 에러표는 팀 서버에만 있음)
const TABLE = [
  { c: 1, n: "ER_P24V_OFF", t: "", cond: "24V 전원 신호 없음", act: "비상 정지", check: "P24V 점검" },
  { c: 14, n: "ER_ MC1/MC3 _OFF", t: "", cond: "MC1 확인 신호 없음", act: "MC2 OFF", check: "MC1 점검" },
  { c: 29, n: "ER_RUNA OFF", t: "", cond: "RUN 신호 없음", act: "비상 정지", check: "RUNA 확인" },
  { c: 40, n: "DISABLE_AUTO", t: "", cond: "수동 작업 뒤 자동 전환", act: "에러 유지", check: "승장도어 4회" },
  { c: 89, n: "ER_DOOR BYPASS", t: "", cond: "BYPASS 감지", act: "기동 불능", check: "BYPASS 결선" },
  { c: 89, n: "ER_RDOOR INV", t: "", cond: "REAR 도어 인버터 에러", act: "기동 불능", check: "REAR 도어 인버터" },
  { c: 136, n: "ER_RMS_COMM", t: "", cond: "RMS 통신 이상", act: "에러 모니터링 용", check: "RMS DATA / COMM STATUS" },
  { c: 2, n: "ER_SAFETY", t: "", cond: "안전 회로 신호 없음", act: "비상 정지", check: "안전 회로" },
  { c: 86, n: "ER_HATCH2", t: "", cond: "HATCH 인터록 없음", act: "기동 불능", check: "HATCH" },
  { c: 148, n: "INSPECT_SWITCH_ON", t: "", cond: "수동 전환 모니터링", act: "기록용", check: "" },
];
const IDX = buildIndex(TABLE);

test("현장 기록 화면: 넷째 줄 ER_RMS_COMM [136]", () => {
  const lines = screen("▼    5(5  )06:08:19", "Auto_Drive", "RUN_DOWN", "ER_RMS_COMM    [136]");
  assert.deepEqual(findErrors(lines), [{ name: "ER_RMS_COMM", num: "136", cut: false, maybe: false, state: "" }]);
});

test("번호 앞 0은 뗌, 번호가 아직 안 왔으면 빈칸, 이름 안 띄어쓰기도 이름", () => {
  assert.deepEqual(findErrors(screen("None               0", "ER_P24V_OFF    [001]")).map((e) => [e.name, e.num]), [["ER_P24V_OFF", "1"]]);
  assert.deepEqual(findErrors(screen("", "", "", "ER_RMS_COMM")).map((e) => [e.name, e.num]), [["ER_RMS_COMM", ""]]);
  assert.deepEqual(findErrors(screen("ER_RUNA OFF    [029]")).map((e) => [e.name, e.num]), [["ER_RUNA OFF", "29"]]);
});

test("에러가 없거나 다른 낱말 안의 ER_는 무시, ER_ 없는 [번호] 줄은 maybe", () => {
  assert.deepEqual(findErrors(screen("Auto_Drive", "Door_Opening", "OVER_LOAD", "")), []);
  assert.deepEqual(findErrors(screen("ER_", "", "", "")), []);
  assert.deepEqual(findErrors(screen("DISABLE_AUTO   [040]")), [{ name: "DISABLE_AUTO", num: "40", cut: false, maybe: true, state: "" }]);
});

test("같은 에러는 한 번, 여러 에러는 화면 순서대로, 줄 끝에서 잘린 이름은 cut", () => {
  assert.deepEqual(findErrors(screen("ER_A1 [1]", "ER_B2 [2]", "ER_A1 [1]", "")).map((e) => e.name), ["ER_A1", "ER_B2"]);
  assert.equal(findErrors(screen("", "", "", "ER_VERY_LONG_NAME_XY"))[0].cut, true);
});

test("에러표: 번호로 찾고, 이름이 조금 달라도 ER_면 번호를 믿음", () => {
  assert.equal(resolve({ name: "ER_P24V_OFF", num: "1" }, IDX).cond, "24V 전원 신호 없음");
  assert.equal(resolve({ name: "ER_MC1_OFF", num: "14" }, IDX).n, "ER_ MC1/MC3 _OFF");
  assert.equal(resolve({ name: "ER_RUNA_OFF", num: "" }, IDX).c, 29); // 띄어쓰기 = '_'
  assert.equal(resolve({ name: "ER_NOPE", num: "999" }, IDX), null);
});

test("같은 번호가 둘이면 이름이 맞는 쪽", () => {
  assert.equal(resolve({ name: "ER_RDOOR INV", num: "89" }, IDX).n, "ER_RDOOR INV");
  assert.equal(resolve({ name: "ER_DOOR BYPASS", num: "89" }, IDX).n, "ER_DOOR BYPASS");
  assert.equal(resolve({ name: "ER_RDOOR", num: "89", cut: true }, IDX).n, "ER_RDOOR INV");
});

test("maybe 줄은 에러표에 이름이 맞을 때만", () => {
  assert.equal(resolve({ name: "DISABLE_AUTO", num: "40", maybe: true }, IDX).c, 40);
  assert.equal(resolve({ name: "MAX FLOOR", num: "1", maybe: true }, IDX), null);
});

test("설명 찾기: 폰에 적은 것 → 에러표, 에러표 없으면 null", () => {
  const err = { name: "ER_RMS_COMM", num: "136" };
  assert.deepEqual(lookup(err, {}, IDX).own, false);
  assert.equal(lookup(err, {}, IDX).note.cond, "RMS 통신 이상");
  const own = { ER_RMS_COMM: { cond: "내 설명", act: "", check: "" } };
  assert.equal(lookup(err, own, IDX).own, true);
  assert.equal(lookup(err, own, IDX).note.cond, "내 설명");
  assert.equal(lookup(err), null);
  // 번호로 찾은 항목 이름으로 적어 둔 것도 찾음
  const own2 = { "ER_ MC1/MC3 _OFF": { cond: "고친 설명" } };
  assert.equal(lookup({ name: "ER_MC1_OFF", num: "14" }, own2, IDX).note.cond, "고친 설명");
  // 빈 설명은 없는 것과 같음
  assert.equal(lookup(err, { ER_RMS_COMM: { cond: " " } }, IDX).own, false);
});

test("나누기 글: 내보낸 것을 다시 읽으면 같음 (여러 줄 포함)", () => {
  const notes = { ER_RMS_COMM: { cond: "원격 감시 통신 끊김", act: "운행은 계속", check: "통신선 확인\nRMS 보드 전원" } };
  const text = exportText(notes);
  assert.equal(text, "ER_RMS_COMM\n조건: 원격 감시 통신 끊김\n동작: 운행은 계속\n점검: 통신선 확인\n  RMS 보드 전원");
  assert.deepEqual(parseText(text), notes);
});

test("나누기 글: 카톡에서 붙여 넣은 모양도 읽음 (이름 안 띄어쓰기 포함)", () => {
  const got = parseText("[ER_X1] (12)\r\n조건 : 가\n나\n동작：다\n\n아무 말\nER_RUNA OFF [029]\n점검: 라");
  assert.deepEqual(got, {
    ER_X1: { cond: "가\n나", act: "다", check: "" },
    "ER_RUNA OFF": { cond: "", act: "", check: "라" },
  });
  assert.deepEqual(parseText("ER_EMPTY\n\n"), {});
});

test("합치기: 새것·바뀐 것만 세고, 에러표와 같으면 따로 안 둠", () => {
  const base = { cond: "RMS 통신 이상", act: "에러 모니터링 용", check: "RMS DATA / COMM STATUS" };
  const r1 = mergeNotes({}, { ER_RMS_COMM: base, ER_NEW: { cond: "x", act: "", check: "" } }, IDX);
  assert.deepEqual(Object.keys(r1.own), ["ER_NEW"]);
  assert.equal(r1.added, 1);
  assert.equal(r1.changed, 0);
  const r2 = mergeNotes(r1.own, { ER_NEW: { cond: "y" }, ER_RMS_COMM: { ...base, act: "고침" } }, IDX);
  assert.equal(r2.changed, 2);
  assert.equal(r2.own.ER_NEW.cond, "y");
  assert.equal(r2.own.ER_RMS_COMM.act, "고침");
  // 에러표와 같게 되돌리면 폰 설명은 지움
  const r3 = mergeNotes(r2.own, { ER_RMS_COMM: base }, IDX);
  assert.equal("ER_RMS_COMM" in r3.own, false);
});

test("저장된 에러표 읽기: 깨졌으면 null", () => {
  assert.equal(readTable(null), null);
  assert.equal(readTable("{깨짐"), null);
  assert.equal(readTable(JSON.stringify({ ver: 3, src: "WB2020", list: TABLE })).list.length, TABLE.length);
  assert.equal(normName("ER_ MC1/MC3 _OFF"), "ERMC1/MC3OFF");
});

// 2026-12-11 신풍초 현장 기록: SYSTEM MENU > FAULT ANALYSIS > FAULT HISTORY > VIEW ALL
test("고장 이력 화면: [순번]이름 다음 줄 CODE: 번호, ON/OFF", () => {
  const lines = screen(" ☰ Auto_Drive      4", "Door_Closed", "[4095]ER_HATCH2", "CODE: 86, OFF");
  assert.deepEqual(findErrors(lines), [{ name: "ER_HATCH2", num: "86", cut: false, maybe: false, state: "OFF" }]);
  assert.equal(findErrors(screen("", "", "[4083]ER_ESTOP_SW", "CODE:  7,  ON"))[0].state, "ON");
});

test("고장 이력: ER_ 없는 이름도 CODE 번호로 (INSPECTION_ON = 148 INSPECT_SWITCH_ON)", () => {
  const [e] = findErrors(screen("", "Door_Closed", "[4092]INSPECTION_ON", "CODE:148, OFF"));
  assert.deepEqual([e.name, e.num, e.maybe], ["INSPECTION_ON", "148", false]);
  assert.equal(resolve(e, IDX).n, "INSPECT_SWITCH_ON");
});

test("고장 이력: 메뉴 화면이나 순번 없는 줄의 CODE는 에러 아님", () => {
  assert.deepEqual(findErrors(screen("", "", "→[1]INVERTER MENU", " [2]SYSTEM  MENU")), []);
  assert.deepEqual(findErrors(screen("", "", "INVERTER DATA", "CODE: 22")), []);
});

test("이름과 번호가 다르면 이름을 믿음 (줄이 바뀌는 사이 이전 CODE가 남은 순간)", () => {
  const [e] = findErrors(screen("", "", "[4093]ER_SAFETY", "CODE: 86,  ON"));
  assert.equal(resolve(e, IDX).n, "ER_SAFETY");
});
