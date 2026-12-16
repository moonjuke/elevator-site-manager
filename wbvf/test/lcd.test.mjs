// 앱(LcdParserTest.kt)과 같은 시험을 웹 버전에도 그대로 적용
import { test } from "node:test";
import assert from "node:assert/strict";
import { LcdParser, positionOf, levelMask, isIcon, toHex } from "../js/lcd.js";

const bytes = (...v) => Uint8Array.from(v);
const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const cat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const blank = " ".repeat(20);

test("위치 바이트 → 줄·칸", () => {
  assert.deepEqual(positionOf(0x80), [0, 0]);
  assert.deepEqual(positionOf(0x93), [0, 19]);
  assert.deepEqual(positionOf(0xC5), [1, 5]);
  assert.deepEqual(positionOf(0x94), [2, 0]);
  assert.deepEqual(positionOf(0xE7), [3, 19]);
  assert.equal(positionOf(0x41), null);
  assert.equal(positionOf(0xA8), null);
});

test("글자는 위치 바이트 자리에 씀", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0xC5), text("FLOOR")));
  assert.equal(p.lines()[1], "     FLOOR          ");
  assert.equal(p.lines()[0], blank);
});

test("나뉘어 온 조각은 커서에서 이어 씀", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0x80), text("SPE")));
  p.feed(text("ED 60"));
  assert.equal(p.lines()[0], "SPEED 60            ");
});

test("네 줄이 한 번에 와도 됨", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0x80), text("LINE1"), bytes(0xC0), text("LINE2"), bytes(0x94), text("LINE3"), bytes(0xD4), text("LINE4")));
  assert.deepEqual(p.lines().map((l) => l.trim()), ["LINE1", "LINE2", "LINE3", "LINE4"]);
});

test("화살표·제어 바이트", () => {
  const p = new LcdParser();
  p.feed(bytes(0x80, 0x7E, 0x00, 0x41, 0x7F, 0xFF));
  assert.equal(p.lines()[0].trimEnd(), "→⓪A←█");
});

test("20칸을 넘는 글자는 버림", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0x92), text("ABCD")));
  assert.equal(p.lines()[0].substring(18), "AB");
});

test("위치 바이트 전의 글자는 무시", () => {
  const p = new LcdParser();
  p.feed(text("NOISE"));
  for (const l of p.lines()) assert.equal(l, blank);
});

// 보드가 수시로 보내는 윗줄 상태 갱신 (현장 영상의 실제 바이트)
const statusBlock = () => cat(
  bytes(0x80, 0x20, 0x81, 0x07, 0x91, 0x20, 0x20, 0x36),
  bytes(0x83), text("Auto_Drive    "),
  bytes(0xC0), text("Door_Closed         "),
);

test("끼어든 상태 갱신 뒤 항목 번호를 이어 씀", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0x94, 0x7E), text("8."), bytes(0x97), text("FLR INIT DRV MPM")));
  p.feed(cat(bytes(0xE4), text(" m/m"), bytes(0xD8), text("        30.0"), bytes(0xD4, 0x95)));
  p.feed(statusBlock());
  p.feed(cat(text("9."), bytes(0x97), text("SPECIAL DRV MPM ")));
  assert.equal(p.lines()[2], "→9.SPECIAL DRV MPM  ");
  assert.equal(p.lines()[0], " ☰ Auto_Drive      6");
  assert.equal(p.lines()[1], "Door_Closed         ");
  assert.equal(p.lines()[3], "            30.0 m/m");
});

test("끼어든 상태 갱신 뒤 항목 이름을 이어 씀", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0x94), text(blank), bytes(0xD4), text(blank)));
  p.feed(bytes(0x97));
  p.feed(statusBlock());
  p.feed(cat(text("E/L SPEED       "), bytes(0xD4), text("    "), bytes(0x94, 0x7E), text("1.")));
  assert.equal(p.lines()[2], "→1.E/L SPEED        ");
  assert.equal(p.lines()[1], "Door_Closed         ");
});

test("한 바이트씩 잘려 와도 같음", () => {
  const p = new LcdParser();
  for (const b of cat(bytes(0x97), statusBlock(), text("E/L SPEED"))) p.feed(bytes(b));
  assert.equal(p.lines()[2], "   E/L SPEED        ");
});

test("오래된 끊긴 위치는 잊음", () => {
  const p = new LcdParser();
  p.feed(bytes(0x95));
  for (let i = 0; i < 12; i++) p.feed(cat(bytes(0x80), text("ABCDEFGHIJ")));
  p.feed(cat(bytes(0x92), text("XYZW")));
  assert.equal(p.lines()[2], blank);
  assert.equal(p.lines()[0].substring(18), "XY");
});

test("지우면 끊긴 위치도 잊음", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0x97, 0x80), text("A")));
  p.clear();
  p.feed(cat(bytes(0x92), text("XYZ")));
  assert.equal(p.lines()[2], blank);
});

test("운행 방향과 레벨 아이콘", () => {
  const p = new LcdParser();
  p.feed(bytes(0x80, 0x01, 0x81, 0x20));
  assert.equal(p.lines()[0].substring(0, 2), "▲ ");
  p.feed(bytes(0x80, 0x20, 0x81, 0x07));
  assert.equal(p.lines()[0].substring(0, 2), " ☰");
  p.feed(bytes(0x80, 0x02));
  assert.equal(p.lines()[0].substring(0, 2), "▼☰");
});

test("착상 센서 일부만 켜짐 (현장 기록 06:16:39)", () => {
  const p = new LcdParser();
  p.feed(bytes(0x80, 0x02, 0x81, 0x03));
  assert.equal(p.lines()[0][1], "☱");
  p.feed(bytes(0x81, 0x06));
  assert.equal(p.lines()[0][1], "☴");
  p.feed(bytes(0x81, 0x04));
  assert.equal(p.lines()[0][1], "☶");
});

test("착상 칸의 밑줄은 아래 센서만 켜짐", () => {
  const p = new LcdParser();
  p.feed(bytes(0x80, 0x02, 0x81));
  p.feed(bytes(0x5F, 0x83, 0x20, 0x20, 0x33));
  assert.equal(p.lines()[0].substring(0, 6), "▼☳   3");
});

test("다른 칸의 밑줄은 그대로", () => {
  const p = new LcdParser();
  p.feed(cat(bytes(0x80, 0x20, 0x81, 0x20, 0x82, 0x5F), bytes(0xC0), text("Mroom_Drive")));
  assert.equal(p.lines()[0].substring(0, 3), "  _");
  assert.equal(p.lines()[1].trimEnd(), "Mroom_Drive");
});

test("켤 막대 비트", () => {
  assert.equal(levelMask("☰"), 7);
  assert.equal(levelMask("☱"), 3);
  assert.equal(levelMask("☳"), 1);
  assert.equal(levelMask("☴"), 6);
  assert.equal(levelMask("☶"), 4);
  assert.equal(levelMask("_"), null);
  assert.equal(levelMask("▲"), null);
  assert.equal(levelMask("A"), null);
});

test("모르는 아이콘은 번호로", () => {
  const p = new LcdParser();
  p.feed(bytes(0x82, 0x00, 0x05, 0x08, 0x1F));
  assert.equal(p.lines()[0].substring(2, 6), "⓪⑤  ");
});

test("직접 그리는 아이콘인지", () => {
  assert.equal(isIcon("▲"), true);
  assert.equal(isIcon("▼"), true);
  for (const ch of "☰☱☳☴☶") assert.equal(isIcon(ch), true, ch);
  assert.equal(isIcon("A"), false);
  assert.equal(isIcon("_"), false);
  assert.equal(isIcon("⑤"), false);
});

test("16진수 표시", () => {
  assert.equal(toHex(bytes(0x00, 0x31, 0xC5)), "00 31 C5");
});

test("글자가 바뀔 때만 true", () => {
  const p = new LcdParser();
  assert.equal(p.feed(cat(bytes(0x80), text("A"))), true);
  assert.equal(p.feed(cat(bytes(0x80), text("A"))), false);
});

test("markWrites 뒤로 글자를 쓴 줄과 ← (0x7F) 를 쓴 줄", () => {
  const p = new LcdParser();
  p.feed([0x80, 0x41, 0x94, 0x42, 0x7F]);
  assert.equal(p.wroteRows, 0b0101);
  assert.equal(p.wroteCursorRows, 0b0100);
  p.markWrites();
  assert.equal(p.wroteRows, 0);
  assert.equal(p.wroteCursorRows, 0);
  p.feed([0x80, 0x41]); // 같은 글자를 다시 써도 셈
  assert.equal(p.wroteRows, 0b0001);
  p.feed([0xA0, 0x7F]); // 3줄 가운데(A0)
  assert.equal(p.wroteCursorRows, 0b0100);
  p.clear();
  assert.equal(p.wroteRows, 0);
});
