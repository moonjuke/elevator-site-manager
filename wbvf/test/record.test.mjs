// 앱(ScreenHistoryTest.kt, FieldRecordTest.kt)과 같은 시험
import { test } from "node:test";
import assert from "node:assert/strict";
import { ScreenHistory } from "../js/history.js";
import { fileName, cleanSite, recordText } from "../js/record.js";

const idle = "   Auto_Drive      6";
const door = "Door_Closed         ";
const screen = (menu, value = "", top = idle) => [top, door, menu.padEnd(20), value.padEnd(20)];
const menus = (h, now) => h.snapshot(now).entries.map((e) => e.lines[2].trim());

test("자리 잡은 화면만 남김", () => {
  const h = new ScreenHistory();
  h.record(0, screen("→1.E/L SPEED", "60 m/m"));
  h.record(1000, screen("→2.", "60 m/m"));
  h.record(1050, screen("→2.E/L ROPING", "2"));
  h.record(2000, screen("→3.MAX RPM", "141.5 r/m"));
  assert.deepEqual(menus(h, 2100), ["→1.E/L SPEED", "→2.E/L ROPING"]);
  assert.deepEqual(menus(h, 2300), ["→1.E/L SPEED", "→2.E/L ROPING", "→3.MAX RPM"]);
});

test("기록 시각은 화면이 나타난 때", () => {
  const h = new ScreenHistory();
  h.record(500, screen("→1.E/L SPEED"));
  h.record(1500, screen("→2.E/L ROPING"));
  assert.equal(h.snapshot(1600).entries[0].timeMs, 500);
});

test("윗줄만 바뀌면 새 화면이 아님", () => {
  const h = new ScreenHistory();
  h.record(0, screen("→1.E/L SPEED", "", idle));
  h.record(300, screen("→1.E/L SPEED", "", "   Auto_Drive      7"));
  h.record(600, screen("→2.E/L ROPING"));
  const entries = h.snapshot(700).entries;
  assert.equal(entries.length, 1);
  assert.equal(entries[0].lines[0], "   Auto_Drive      7");
  assert.equal(entries[0].timeMs, 0);
});

test("잠깐 지워졌다 같은 화면이면 한 번만", () => {
  const h = new ScreenHistory();
  h.record(0, screen("→1.E/L SPEED"));
  h.record(1000, screen("→1.", ""));
  h.record(1050, screen("→1.E/L SPEED"));
  h.record(2000, screen("→2.E/L ROPING"));
  assert.deepEqual(menus(h, 2500), ["→1.E/L SPEED", "→2.E/L ROPING"]);
});

test("다시 본 화면은 다시 기록", () => {
  const h = new ScreenHistory();
  h.record(0, screen("→1.E/L SPEED"));
  h.record(1000, screen("→2.E/L ROPING"));
  h.record(2000, screen("→1.E/L SPEED"));
  assert.deepEqual(menus(h, 3000), ["→1.E/L SPEED", "→2.E/L ROPING", "→1.E/L SPEED"]);
});

test("빈 메뉴 칸은 건너뜀", () => {
  const h = new ScreenHistory();
  h.record(0, screen(""));
  h.record(1000, screen(" 1.MONITOR", " 2.PROGRAM"));
  assert.deepEqual(menus(h, 1500), ["1.MONITOR"]);
});

test("개수 제한을 넘으면 오래된 것부터 뺌", () => {
  const h = new ScreenHistory(0, 3);
  for (let i = 1; i <= 5; i++) h.record(i, screen(`→${i}.ITEM`));
  const snap = h.snapshot(100);
  assert.deepEqual(snap.entries.map((e) => e.lines[2].trim()), ["→3.ITEM", "→4.ITEM", "→5.ITEM"]);
  assert.equal(snap.dropped, 2);
});

test("끊기면 그리던 화면은 버리고 자리 잡은 화면은 남김", () => {
  const h = new ScreenHistory();
  h.record(0, screen("→1.E/L SPEED"));
  h.record(1000, screen("→2.E/L"));
  h.cut(1100);
  assert.deepEqual(menus(h, 5000), ["→1.E/L SPEED"]);
});

test("저장 뒤 처음부터", () => {
  const h = new ScreenHistory();
  h.record(0, screen("→1.E/L SPEED"));
  h.record(1000, screen("→2.E/L ROPING"));
  h.reset();
  const snap = h.snapshot(5000);
  assert.equal(snap.entries.length, 0);
  assert.equal(snap.dropped, 0);
  h.record(6000, screen("→2.E/L ROPING"));
  assert.deepEqual(menus(h, 7000), ["→2.E/L ROPING"]);
});

// ---- 기록 파일
const cur = [idle, door, "→1.E/L SPEED        ", "            60 m/m  "];

test("파일 이름 (현장 이름 있을 때·없을 때)", () => {
  assert.equal(fileName("", 0, "UTC"), "WBVF_19700101_000000.txt");
  assert.equal(fileName("   ", 0, "UTC"), "WBVF_19700101_000000.txt");
  assert.equal(fileName(" OO아파트 3호기 ", 3_723_000, "UTC"), "WBVF_OO아파트_3호기_19700101_010203.txt");
});

test("파일 이름에 못 쓰는 글자는 바꿈", () => {
  assert.equal(cleanSite('A/B:C*D?"E'), "A_B_C_D_E");
  assert.equal(cleanSite("..가나.."), "가나");
  assert.equal(cleanSite("가".repeat(50)).length, 30);
});

test("머리글·현재 화면·본 화면 기록", () => {
  const history = {
    entries: [
      { timeMs: 1000, lines: cur },
      { timeMs: 2000, lines: [cur[0], cur[1], "→2.E/L ROPING", "                 2"] },
    ],
    dropped: 0,
  };
  const t = recordText({
    site: "OO아파트 3호기", savedAt: 3_600_000, connection: "FTDI · 115200 bps · 8N1",
    appVersion: "웹 1.0", current: cur, history, log: null, timeZone: "UTC",
  });
  assert.ok(t.startsWith("WBVF 키패드 현장 기록\n현장: OO아파트 3호기\n저장: 1970-01-01 01:00:00\n"));
  assert.ok(t.includes("연결: FTDI · 115200 bps · 8N1\n앱 버전: 웹 1.0\n"));
  assert.ok(t.includes("[현재 화면]\n|   Auto_Drive      6\n|Door_Closed\n|→1.E/L SPEED\n|            60 m/m\n"));
  assert.ok(t.includes("[본 화면 기록] 2개, 00:00:01 ~ 00:00:02\n"));
  assert.ok(t.includes("\n00:00:02\n|   Auto_Drive      6\n|Door_Closed\n|→2.E/L ROPING\n|                 2\n"));
  assert.ok(!t.includes("[통신 로그]"));
});

test("통신 로그는 고를 때만", () => {
  const t = recordText({
    site: "", savedAt: 0, connection: "연결 안 됨 (설정 115200 bps)", appVersion: "웹 1.0",
    current: cur, history: { entries: [], dropped: 0 },
    log: ["15:09:27.628  TX 20 04", "15:09:27.837  TX 00 31 (뗌)"], logDropped: 5, timeZone: "UTC",
  });
  assert.ok(!t.includes("현장:"));
  assert.ok(t.includes("[본 화면 기록] 없음\n"));
  assert.ok(t.includes("[통신 로그] 2줄\n(앞쪽 5줄은 개수 제한으로 빠졌습니다)\n15:09:27.628  TX 20 04\n"));
});

test("빠진 화면 수를 알림", () => {
  const t = recordText({
    site: "", savedAt: 0, connection: "-", appVersion: "웹 1.0", current: cur,
    history: { entries: [{ timeMs: 0, lines: cur }], dropped: 7 }, log: null, timeZone: "UTC",
  });
  assert.ok(t.includes("(앞쪽 화면 7개는 개수 제한으로 빠졌습니다)"));
});

test("기록 파일에 에러표가 있었는지 남김 (설명이 안 나올 때 원인 찾기용)", () => {
  const base = { site: "", savedAt: 0, connection: "x", appVersion: "웹", current: screen("A"), history: { entries: [], dropped: 0 }, log: null, timeZone: "Asia/Seoul" };
  assert.match(recordText({ ...base, errTable: "144개 · WB2020" }), /앱 버전: 웹\n에러표: 144개 · WB2020\n/);
  assert.doesNotMatch(recordText(base), /에러표/);
});

test("설정·받기 오류 줄은 있을 때만 연결 줄 바로 아래", () => {
  const base = { site: "", savedAt: 0, connection: "FTDI · 115200 bps · 8E1", appVersion: "웹", current: cur, history: { entries: [], dropped: 0 }, log: null, timeZone: "UTC" };
  const t = recordText({ ...base, setup: "통신 형식 8E1 · 접속 신호 끔", rxErrors: "이번 접속 프레임 0 · 패리티 3 · 넘침 0 · 끊김 0" });
  assert.match(t, /연결: FTDI · 115200 bps · 8E1\n설정: 통신 형식 8E1 · 접속 신호 끔\n받기 오류: 이번 접속 프레임 0 · 패리티 3 · 넘침 0 · 끊김 0\n앱 버전: 웹\n/);
  const u = recordText(base);
  assert.ok(!u.includes("설정:") && !u.includes("받기 오류:"));
});
