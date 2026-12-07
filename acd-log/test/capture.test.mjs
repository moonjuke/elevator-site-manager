// 통신 기록: 덩어리 묶기, 글자 모양, 보낼 바이트 읽기, 속도 찾기 점수, 파일
import { test } from "node:test";
import assert from "node:assert/strict";
import { Capture, bytesOf, hex, ascii, rows, gap, eventLine, parseSend, withSuffix, scoreSample, rankScan, junkCount, summarize, logFileName, recordText, clock } from "../js/capture.js";

const TZ = "Asia/Seoul";
const T0 = Date.UTC(2026, 11, 6, 4, 40, 5, 123); // 13:40:05.123 KST
const B = (...a) => Uint8Array.from(a);

test("쉬는 시간이 gapMs 안이면 한 덩어리로", () => {
  const c = new Capture({ gapMs: 20 });
  assert.equal(c.rx(T0, B(0x41), "9600 8O1").isNew, true);
  assert.equal(c.rx(T0 + 10, B(0x42), "9600 8O1").isNew, false);
  assert.equal(c.rx(T0 + 50, B(0x43), "9600 8O1").isNew, true);
  assert.equal(c.length, 2);
  assert.deepEqual(Array.from(bytesOf(c.events[0])), [0x41, 0x42]);
  assert.equal(c.rxBytes, 3);
});

test("설정이 바뀌거나 보낸 뒤에는 새 덩어리", () => {
  const c = new Capture({ gapMs: 20 });
  c.rx(T0, B(1), "9600 8O1");
  c.rx(T0 + 1, B(2), "19200 8O1");
  c.tx(T0 + 2, B(0x0d), "19200 8O1");
  c.rx(T0 + 3, B(3), "19200 8O1");
  assert.equal(c.length, 4);
});

test("통로 A·B가 엇갈려 와도 각자 이어 붙음", () => {
  const c = new Capture({ gapMs: 20 });
  c.rx(T0, B(1), "9600 8O1", 0, "A");
  c.rx(T0 + 2, B(9), "9600 8O1", 0, "B");
  c.rx(T0 + 4, B(2), "9600 8O1", 0, "A");
  c.rx(T0 + 6, B(8), "9600 8O1", 0, "B");
  assert.equal(c.length, 2);
  assert.deepEqual(Array.from(bytesOf(c.events[0])), [1, 2]);
  assert.deepEqual(Array.from(bytesOf(c.events[1])), [9, 8]);
});

test("한 덩어리 최대 길이를 넘으면 새 덩어리, 크게 들어와도 다 담음", () => {
  const c = new Capture({ gapMs: 20, maxFrameBytes: 4 });
  c.rx(T0, B(1, 2, 3), "x");
  c.rx(T0 + 1, B(4, 5), "x");
  assert.equal(c.length, 2);
  const big = new Uint8Array(300).fill(7);
  const c2 = new Capture({ maxFrameBytes: 1000 });
  c2.rx(T0, big.subarray(0, 100), "x");
  c2.rx(T0 + 1, big.subarray(100), "x");
  assert.equal(c2.events[0].len, 300);
});

test("크기 제한을 넘으면 앞쪽 기록부터 빠짐", () => {
  const c = new Capture({ gapMs: 0, maxBytes: 10 });
  for (let i = 0; i < 6; i++) c.rx(T0 + i * 100, B(1, 2, 3), "x");
  assert.ok(c.storedBytes <= 10);
  assert.equal(c.dropped, 3);
  assert.equal(c.rxBytes, 18);
});

test("헥스·글자·줄 나눔", () => {
  assert.equal(hex(B(0, 0x1b, 0xff)), "00 1B FF");
  assert.equal(ascii(B(0x41, 0x0d, 0x7e, 0x80)), "A.~.");
  const r = rows(new Uint8Array(20).fill(0x30), 16);
  assert.equal(r.length, 2);
  assert.equal(r[1].ascii, "0000");
  assert.equal(gap(12.4), "+12");
  assert.equal(gap(15000), "+15.0s");
  assert.equal(gap(null), "");
  assert.equal(clock(T0, TZ), "13:40:05.123");
});

test("파일 한 줄 모양", () => {
  const c = new Capture();
  c.rx(T0, B(0x41, 0x42, 0x0d), "9600 8O1", 1);
  c.tx(T0 + 12, B(0x45), "9600 8O1", "반복");
  c.note(T0 + 30, "ENT 누름");
  assert.equal(eventLine(c.events[0], null, TZ), "13:40:05.123        RX A  9600 8O1      3B  41 42 0D  |AB.| 오류1");
  assert.equal(eventLine(c.events[1], T0, TZ), "13:40:05.135 +12    TX A  9600 8O1      1B  45  |E| (반복)");
  assert.equal(eventLine(c.events[2], T0 + 12, TZ), "13:40:05.153 +18    메모  ENT 누름");
});

test("보낼 바이트 읽기: 헥스, 0x, 붙여 쓰기, 따옴표 글자와 이스케이프", () => {
  assert.deepEqual(Array.from(parseSend("20 04")), [0x20, 0x04]);
  assert.deepEqual(Array.from(parseSend("2004,0x1B;f")), [0x20, 0x04, 0x1b, 0x0f]);
  assert.deepEqual(Array.from(parseSend('"AB\\r\\n" 03')), [0x41, 0x42, 13, 10, 3]);
  assert.deepEqual(Array.from(parseSend("'E\\x1b'")), [0x45, 0x1b]);
  assert.deepEqual(Array.from(parseSend("")), []);
  assert.throws(() => parseSend("2G"), /헥스가 아닙니다/);
  assert.throws(() => parseSend("123"), /홀수/);
  assert.throws(() => parseSend('"AB'), /닫히지/);
  assert.throws(() => parseSend('"가"'), /영문/);
});

test("끝에 붙이기", () => {
  assert.deepEqual(Array.from(withSuffix(B(0x41), "crlf")), [0x41, 13, 10]);
  assert.deepEqual(Array.from(withSuffix(B(0xf0, 0x20), "sum")), [0xf0, 0x20, 0x10]);
  assert.deepEqual(Array.from(withSuffix(B(0x0f, 0xf0), "xor")), [0x0f, 0xf0, 0xff]);
  assert.deepEqual(Array.from(withSuffix(B(1), "none")), [1]);
});

test("속도 찾기 점수: 오류 패킷·00/FF 같은 바이트가 많으면 낮음", () => {
  assert.equal(scoreSample({ bytes: 0 }), 0);
  assert.equal(scoreSample({ bytes: 100, dataPackets: 10, errPackets: 0, junk: 0 }), 100);
  assert.ok(scoreSample({ bytes: 100, dataPackets: 10, errPackets: 8, junk: 0 }) < 30);
  assert.ok(scoreSample({ bytes: 100, dataPackets: 10, errPackets: 0, junk: 90 }) < 50);
  assert.equal(junkCount(B(0, 0xff, 0x41, 0x80)), 3);
  const r = rankScan([{ line: "a", score: 10, bytes: 5 }, { line: "b", score: 90, bytes: 1 }, { line: "c", score: 90, bytes: 9 }]);
  assert.deepEqual(r.map((x) => x.line), ["c", "b", "a"]);
});

test("설정별 요약: 자주 나온 길이·첫 바이트", () => {
  const c = new Capture({ gapMs: 0 });
  c.rx(T0, B(0x02, 1, 2), "9600 8O1");
  c.rx(T0 + 10, B(0x02, 3, 4), "9600 8O1");
  c.rx(T0 + 20, B(0x06), "9600 8O1", 0, "B");
  const s = summarize(c.events);
  assert.equal(s.length, 2);
  assert.equal(s[0].line, "A 9600 8O1");
  assert.equal(s[0].lens, "3B×2");
  assert.equal(s[0].firsts, "02×2");
});

test("파일 이름과 내용", () => {
  assert.equal(logFileName("OO빌딩 1호기", T0, TZ), "ACD_LOG_OO빌딩_1호기_20261206_134005.txt");
  assert.equal(logFileName("", T0, TZ), "ACD_LOG_20261206_134005.txt");
  const c = new Capture();
  c.note(T0, "접속: FTDI FT232R", "sys");
  c.rx(T0 + 5, B(0x41), "9600 8O1");
  const text = recordText({
    capture: c, site: "OO빌딩", board: "ACD4", savedAt: T0 + 60000, device: "FTDI FT232R", line: "9600 8O1",
    appVersion: "ACD 기록 1.0", gapMs: 20, channels: "A = 보드→SVT",
    scans: [{ at: T0, dwellMs: 3000, results: [{ line: "9600 8O1", score: 100, bytes: 50, errPackets: 0, dataPackets: 5, sample: "41 42" }] }],
    timeZone: TZ,
  });
  assert.match(text, /^ACD 현장 기록/);
  assert.match(text, /현장: OO빌딩\n기종·메모: ACD4\n저장: 2026-12-06 13:41:05/);
  assert.match(text, /통로: A = 보드→SVT/);
  assert.match(text, /\[설정별 요약\]\nA 9600 8O1: 덩어리 1개, 1B/);
  assert.match(text, /\[속도 찾기 13:40:05\] 설정마다 3초\n9600 8O1 +점수 100/);
  assert.match(text, /\[기록\] 2개\n13:40:05.123        상태  접속: FTDI FT232R\n13:40:05.128 \+5     RX A/);
});
