// 키 보내기 순서 (앱 SerialManager 전송 루프와 같은 규칙) — 가짜 시계로 시험
import { test } from "node:test";
import assert from "node:assert/strict";
import { KeySender, KEY, keyModeOf } from "../js/sender.js";

function rig(settings = {}) {
  const sent = [];
  let t = 0;
  const s = { pulseMode: true, pulseMs: 200, pollEnabled: true, ...settings };
  const k = new KeySender((bytes, log, note = "") => sent.push({ hex: Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join(" "), log, note, t }), s);
  k.reset(0);
  const run = (until) => { for (; t <= until; t += 10) k.tick(t); };
  return { k, sent, run, now: () => t };
}

const at = (sent) => sent.map((x) => x.hex);

test("한 번 누르면: 키 → 누름 시간 뒤 00 31 (한 칸)", () => {
  const { k, sent, run } = rig();
  k.keyDown(KEY.DOWN, 0);
  k.keyUp(KEY.DOWN);
  run(500);
  assert.deepEqual(at(sent), ["20 04", "00 31"]);
  assert.equal(sent[1].note, "뗌");
});

test("누름 시간은 설정값", () => {
  const { k, sent, run } = rig({ pulseMs: 300 });
  const times = [];
  k.send = ((orig) => (b, l, n) => { times.push(rigNow()); orig(b, l, n); })(k.send);
  let now = 0;
  const rigNow = () => now;
  k.keyDown(KEY.UP, 0);
  k.keyUp(KEY.UP);
  for (now = 0; now <= 600; now += 10) k.tick(now);
  assert.deepEqual(at(sent).slice(0, 2), ["20 02", "00 31"]);
  assert.ok(times[1] - times[0] >= 300 && times[1] - times[0] < 320);
});

test("가만히 있으면 1초마다 접속 신호 (로그에는 안 남김)", () => {
  const { sent, run } = rig();
  run(2050);
  assert.deepEqual(at(sent), ["00 31", "00 31"]);
  assert.ok(sent.every((x) => !x.log));
});

test("접속 신호를 끄면 안 보냄", () => {
  const { sent, run } = rig({ pollEnabled: false });
  run(3000);
  assert.deepEqual(sent, []);
});

test("길게 누르면 0.12초마다 키를 다시 보내고, 떼면 바로 00 31", () => {
  const { k, sent, run } = rig({ pollEnabled: false });
  k.keyDown(KEY.UP, 0);
  run(1000);
  const before = at(sent);
  assert.deepEqual(before.slice(0, 3), ["20 02", "00 31", "20 02"]); // 한 칸 → 0.6초 뒤 길게
  assert.equal(sent[2].note, "길게");
  assert.ok(sent[2].t >= 600 && sent[2].t < 620, `길게 누름 시작 ${sent[2].t}ms`);
  assert.ok(sent[3].t - sent[2].t >= 120 && sent[3].t - sent[2].t < 140, "재전송 간격");
  assert.ok(before.length >= 5); // 재전송 중
  k.keyUp(KEY.UP);
  run(1100);
  assert.equal(at(sent).at(-1), "00 31");
  const n = sent.length;
  run(2000);
  assert.equal(sent.length, n); // 뗀 뒤로는 조용
});

test("연타는 두 번까지만 쌓음", () => {
  const { k, sent, run } = rig({ pollEnabled: false });
  for (let i = 0; i < 4; i++) { k.keyDown(KEY.DOWN, 0); k.keyUp(KEY.DOWN); }
  run(2000);
  assert.deepEqual(at(sent), ["20 04", "00 31", "20 04", "00 31"]);
});

test("기존 앱 방식: 키만 보내고 다음 접속 신호가 뗌 역할", () => {
  const { k, sent, run } = rig({ pulseMode: false });
  k.keyDown(KEY.ENT, 0);
  k.keyUp(KEY.ENT);
  run(1200);
  assert.deepEqual(at(sent), ["20 08", "00 31"]);
  assert.equal(sent[1].log, false);
});

test("제어반이 키를 눌린 상태로 알고 있는지", () => {
  const { k, run } = rig({ pollEnabled: false });
  k.keyDown(KEY.ESC, 0);
  run(50);
  assert.equal(k.keyOnBoard, true);
  run(400);
  assert.equal(k.keyOnBoard, false);
});

test("조합 키: ESC+ENT는 20 09, ▲+ENT는 20 0A 한 번에 보내고 떼기", () => {
  const { k, sent, run } = rig();
  k.keyDown(KEY.ESC_ENT, 0);
  k.keyUp(KEY.ESC_ENT);
  run(500);
  k.keyDown(KEY.UP_ENT, 500);
  k.keyUp(KEY.UP_ENT);
  run(1000);
  assert.deepEqual(at(sent), ["20 09", "00 31", "20 0a", "00 31"]);
});

test("조합 키도 길게 누르면 계속 누름", () => {
  const { k, sent, run } = rig({ pollEnabled: false });
  k.keyDown(KEY.UP_ENT, 0);
  run(1000);
  k.keyUp(KEY.UP_ENT);
  run(1300);
  const hex = at(sent);
  assert.equal(hex[0], "20 0a");
  assert.ok(hex.filter((h) => h === "20 0a").length >= 3);
  assert.equal(hex.at(-1), "00 31");
});

test("한 바이트 방식: 키는 xx 하나, 뗌·접속 신호는 00", () => {
  const { k, sent, run } = rig({ keyMode: "byte" });
  k.keyDown(KEY.DOWN, 0);
  k.keyUp(KEY.DOWN);
  run(1500);
  assert.deepEqual(at(sent).slice(0, 2), ["04", "00"]);
  assert.equal(sent[1].note, "뗌");
  assert.ok(at(sent).slice(2).every((h) => h === "00")); // 그 뒤 1초마다 접속 신호 00
  assert.ok(sent.length >= 3);
});

test("한 바이트 방식 길게 누르기: xx 를 다시 보내고 손 떼면 00", () => {
  const { k, sent, run } = rig({ keyMode: "byte" });
  k.keyDown(KEY.ENT, 0);
  run(1000);
  k.keyUp(KEY.ENT);
  run(1300);
  const hex = at(sent);
  assert.deepEqual(hex.slice(0, 3), ["08", "00", "08"]); // 한 칸 → 0.6초 뒤 길게
  assert.equal(sent[2].note, "길게");
  assert.ok(hex.filter((h) => h === "08").length >= 4);
  const up = sent.findIndex((x) => x.t >= 1000 && x.hex === "00");
  assert.equal(sent[up].note, "뗌"); // 손 떼면 바로 00
  assert.ok(sent[up].t < 1020);
});

test("보낸 키 값을 넷째 인자로 알려 줌 (뗌·접속 신호는 0)", () => {
  const codes = [];
  let t = 0;
  const k = new KeySender((b, log, note, code) => codes.push(code), { pulseMode: true, pulseMs: 200, pollEnabled: true, keyMode: "byte" });
  k.reset(0);
  k.keyDown(KEY.UP, 0);
  k.keyUp(KEY.UP);
  for (; t <= 500; t += 10) k.tick(t);
  assert.deepEqual(codes.slice(0, 2), [KEY.UP, 0]);
});

test("방식 고르기: 자동은 도어 보드면 한 바이트, 아니면 제어반 / 직접 고르면 그대로", () => {
  assert.equal(keyModeOf("auto", "door"), "byte");
  assert.equal(keyModeOf("auto", ""), "panel");
  assert.equal(keyModeOf(undefined, "door"), "byte");
  assert.equal(keyModeOf("panel", "door"), "panel");
  assert.equal(keyModeOf("byte", ""), "byte");
});

test("자동 방식: 도어 보드 화면이면 키 xx 하나, 뗌·접속 신호 00 (20 xx 의 앞 바이트만 읽혀 키를 놓치는 일 없게)", () => {
  const { k, sent, run } = rig({ keyMode: "auto" });
  k.board = "door";
  k.keyDown(KEY.ENT, 0);
  k.keyUp(KEY.ENT);
  run(1500);
  const hex = at(sent);
  assert.deepEqual(hex.slice(0, 2), ["08", "00"]);
  assert.ok(hex.every((h) => !h.includes(" "))); // 두 바이트 묶음(20 xx, 00 31)은 하나도 없음
  assert.ok(!hex.includes("31")); // ESC 비트가 든 31 을 보내지 않음
});

test("자동 방식: 제어반이면 그대로 20 xx / 00 31", () => {
  const { k, sent, run } = rig({ keyMode: "auto" });
  k.keyDown(KEY.DOWN, 0);
  k.keyUp(KEY.DOWN);
  run(500);
  assert.deepEqual(at(sent).slice(0, 2), ["20 04", "00 31"]);
});

test("자동 방식: 보드가 바뀌면 다음 보내기부터 바로 반영", () => {
  const { k, sent, run } = rig({ keyMode: "auto", pollEnabled: false });
  k.keyDown(KEY.UP, 0);
  k.keyUp(KEY.UP);
  run(500);
  k.board = "door";
  k.keyDown(KEY.UP, 510);
  k.keyUp(KEY.UP);
  run(1000);
  assert.deepEqual(at(sent), ["20 02", "00 31", "02", "00"]);
  assert.equal(k.mode(), "byte");
});
