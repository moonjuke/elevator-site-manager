// I/O 표 줄 찾기·비트 칸 읽기·다른 쪽 표와 다른 칸·에러표에서 신호가 나오는 곳
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIo, findIo, cellOf, diffBits, termOf, mentions, ioKey, EMPTY_IO } from "../js/io.js";
import { readTable } from "../js/errors.js";

const pad = (s) => s.padEnd(20).slice(0, 20);
const screen = (...rows) => [0, 1, 2, 3].map((i) => pad(rows[i] || ""));

// 시험용 신호표 (실제 신호표는 팀 서버에만 있음 — 이름은 지어낸 것)
const IO = {
  src: "시험",
  legend: "(1) 켜짐 · (0) 꺼짐",
  rows: [
    { k: "INPUT_1", g: "입력", p: 1, b: ["AA(1)", "BB(0)", "CC(1)", "DD(1)", "EE(1)", "FF(1)", "GG(0)", "HH(0)"] },
    { k: "INPUT_4", g: "입력", p: 1, b: ["AA(0)", "XA(0)", "", "", "", "", "", ""], alt: { p: 9, b: ["AA(0)", "XB(1)", "-", "", "", "", "", ""] } },
    { k: "INPUT_7", g: "입력", p: 1, b: ["", "", "CN9-2 (CN8-2)", "CN9-1 (CN8-1)", "", "", "", ""] },
    { k: "OUT_3", g: "출력", p: 2, b: ["", "", "", "", "", "", "", ""] },
    { k: "Fr_INV3", g: "인버터", p: 3, b: ["", "", "", "", "", "ZZ", "", ""] },
    { k: "To_INV2", g: "인버터", p: 3, b: ["", "ZZ", "", "", "", "", "", ""] },
    { k: "MAX SPEED", g: "값", p: 3, d: "최고 속도" },
    { k: "LOAD(%)", g: "값", p: 3, d: "부하" },
    { k: "CALL_FLR", g: "값", p: 3, d: "목적 층", alt: { p: 9, d: "고장 순간 목적 층" } },
    { k: "BROKEN", b: ["A"] },
  ],
  terms: { "CN9-1": { p: 1, o: "B보드 CN8-1", d: "단자 하나" } },
};
const IDX = buildIo(IO);

test("신호표 읽기: 8칸이 아닌 줄은 뺌, 이름은 대소문자·띄어쓰기·'_' 상관없이", () => {
  assert.equal(IDX.size, 9);
  assert.equal(ioKey("MAX SPEED"), ioKey("MAX_SPEED"));
  assert.equal(ioKey("LOAD(%)"), "LOAD%");
  assert.equal(ioKey("Fr_INV1"), ioKey("FR_INV1"));
  assert.equal(EMPTY_IO.size, 0);
  assert.equal(buildIo({ rows: "x" }).size, 0);
});

test("GPIO 화면 넷째 줄 INPUT_1: 11010000 → 왼쪽이 8번", () => {
  const got = findIo(screen("   None            3", "ER_SAFETY      [002]", " 1.GPIO DATA", "INPUT_1: 11010000"), IDX);
  assert.equal(got.length, 1);
  assert.equal(got[0].k, "INPUT_1");
  assert.equal(got[0].bits, "11010000");
  assert.equal(got[0].line, 3);
  assert.equal(got[0].row.b[0], "AA(1)");
});

test("고장 이력 화면 속 표·띄어 쓴 비트·화살표 줄", () => {
  assert.equal(findIo(screen("", "", "[4095]ER_HATCH2", "OUT_3  : 00000000"), IDX)[0].bits, "00000000");
  assert.equal(findIo(["", "", "", "INPUT_1 : 0 0 0 0 0 0 1 1"], IDX)[0].bits, "00000011"); // 매뉴얼 그림 모양
  assert.equal(findIo(screen("", "", "", "→Fr_INV3: 00000100"), IDX)[0].k, "Fr_INV3");
});

test("값 줄: MAX SPEED :  60mpm, LOAD(%) :   2, CALL_FLR :   0", () => {
  const a = findIo(screen("", "", "[4095]ER_HATCH2", "MAX SPEED :  60mpm"), IDX)[0];
  assert.deepEqual([a.k, a.value, a.unit, a.row.d], ["MAX SPEED", "60", "mpm", "최고 속도"]);
  const b = findIo(screen("", "", "", "LOAD(%) :   2"), IDX)[0];
  assert.deepEqual([b.value, b.unit], ["2", ""]);
  assert.equal(findIo(screen("", "", "", "CALL_FLR :   0"), IDX)[0].row.alt.d, "고장 순간 목적 층");
});

test("표에 없는 줄·모양이 다른 줄은 무시: CODE, 시각, 7자리 비트, 표 없음", () => {
  assert.deepEqual(findIo(screen("", "", "[4095]ER_HATCH2", "CODE: 86, OFF"), IDX), []);
  assert.deepEqual(findIo(screen("", "", "", "26.12.11/08:43:42.14"), IDX), []);
  assert.deepEqual(findIo(screen("", "", "", "INPUT_1: 1101000"), IDX), []);
  assert.deepEqual(findIo(screen("", "", "", "INPUT_1: 12"), IDX), []);
  assert.deepEqual(findIo(screen("", "", "", "MAX SPEED : 6x0mpm"), IDX), []);
  assert.deepEqual(findIo(screen("", "", "", "INPUT_1: 11010000"), EMPTY_IO), []);
  assert.deepEqual(findIo(screen("  4(4  )10:04:59", "Auto_Drive"), IDX), []);
});

test("칸 읽기: 이름(1)·이름(0)·단자(다른 보드)·빈칸·'-'", () => {
  assert.deepEqual(cellOf("AA(1)"), { name: "AA", act: "1", sub: "" });
  assert.deepEqual(cellOf("BB (0)"), { name: "BB", act: "0", sub: "" });
  assert.deepEqual(cellOf("CN9-2 (CN8-2)"), { name: "CN9-2", act: "", sub: "CN8-2" });
  assert.deepEqual(cellOf("BUF TEST FEEDBACK"), { name: "BUF TEST FEEDBACK", act: "", sub: "" });
  assert.deepEqual(cellOf("-"), { name: "", act: "", sub: "" });
  assert.deepEqual(cellOf(""), { name: "", act: "", sub: "" });
});

test("다른 쪽 표와 다른 칸만: 빈칸과 '-'는 같은 것으로", () => {
  assert.deepEqual(diffBits(IDX.rows.get(ioKey("INPUT_4"))), [{ bit: 7, alt: "XB(1)" }]);
  assert.deepEqual(diffBits(IDX.rows.get(ioKey("INPUT_1"))), []);
  assert.deepEqual(diffBits(IDX.rows.get(ioKey("CALL_FLR"))), []);
});

test("단자 칸 설명", () => {
  assert.equal(termOf("CN9-1", IO.terms).d, "단자 하나");
  assert.equal(termOf("CN9-2", IO.terms), null);
  assert.equal(termOf("AA", IO.terms), null);
});

test("에러표에서 신호가 나오는 곳: 낱말 단위, 다른 표 줄 이름만 있으면 뺌", () => {
  const list = [
    { c: 1, n: "ER_ONE", t: "", cond: "AA 신호 없음", act: "", check: "INPUT_1 의 AA 비트 확인\nAAB 는 다른 것" },
    { c: 2, n: "ER_TWO", t: "관통일때", cond: "", act: "", check: "XAA 와 AA_1 은 아님" },
    { c: 3, n: "ER_THREE", t: "", cond: "", act: "", check: "Fr_INV3 의 ZZ 비트 변화 확인" },
  ];
  const keys = IO.rows.map((r) => r.k);
  const a = mentions("AA", "INPUT_1", list, keys);
  assert.deepEqual(a, [{ c: 1, n: "ER_ONE", t: "", lines: ["AA 신호 없음", "INPUT_1 의 AA 비트 확인"] }]);
  assert.deepEqual(mentions("ZZ", "Fr_INV3", list, keys).map((h) => h.c), [3]);
  assert.deepEqual(mentions("ZZ", "To_INV2", list, keys), []);
  assert.deepEqual(mentions("A", "INPUT_1", list, keys), []);
  assert.deepEqual(mentions("AA", "INPUT_1", null, keys), []);
});

test("에러표 파일에 신호표가 같이 들어오면 readTable 이 넘겨 줌", () => {
  const t = readTable(JSON.stringify({ ver: 3, src: "s", list: [], io: IO }));
  assert.equal(buildIo(t.io).size, 9);
  assert.equal(readTable(JSON.stringify({ list: [] })).io, null);
});
