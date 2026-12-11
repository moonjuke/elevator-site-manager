// 키 시험: 직접 보낼 값 읽기, ?? 자리를 차례로 바꿔 보내기 (가짜 시계)
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHex, parseTemplate, Probe, hex, PRESETS, GAP_MS } from "../js/probe.js";

test("16진수 읽기: 띄어쓰기·붙여 쓰기·0x·쉼표", () => {
  assert.deepEqual(Array.from(parseHex("20 04")), [0x20, 0x04]);
  assert.deepEqual(Array.from(parseHex("2004")), [0x20, 0x04]);
  assert.deepEqual(Array.from(parseHex("0x20, 0x0a")), [0x20, 0x0a]);
  assert.deepEqual(Array.from(parseHex(" ff ")), [0xff]);
  assert.equal(parseHex(""), null);
  assert.equal(parseHex("204"), null); // 붙여 쓰면 두 글자씩
  assert.equal(parseHex("20 G4"), null);
  assert.equal(parseHex("123 04"), null);
});

test("누름 모양: ?? 한 개만", () => {
  assert.deepEqual(parseTemplate("20 ??"), { before: [0x20], after: [] });
  assert.deepEqual(parseTemplate("??"), { before: [], after: [] });
  assert.deepEqual(parseTemplate("02 ?? 03"), { before: [0x02], after: [0x03] });
  assert.equal(parseTemplate("20 04"), null);
  assert.equal(parseTemplate("?? ??"), null);
  assert.equal(parseTemplate("2X ??"), null);
});

test("미리 정한 모양 두 가지는 모두 읽힘", () => {
  for (const p of PRESETS) {
    assert.ok(parseTemplate(p.press), p.id);
    assert.ok(!p.release || parseHex(p.release), p.id);
  }
});

function rig(opts) {
  const sent = [];
  let t = 0;
  const pr = new Probe((bytes, note) => sent.push({ hex: hex(bytes), note, t }));
  const err = pr.start({ press: "20 ??", release: "00 31", from: 0, to: 2, pressMs: 200, ...opts }, 0);
  const run = (until) => { for (; t <= until; t += 10) pr.tick(t); };
  return { pr, sent, run, err, now: () => t };
}

test("차례로: 누름 → 누름 시간 뒤 뗌 → 쉼 → 다음 값, 끝나면 멈춤", () => {
  const { pr, sent, run, err } = rig();
  assert.equal(err, "");
  run(3000);
  assert.deepEqual(sent.map((x) => x.hex), ["20 00", "00 31", "20 01", "00 31", "20 02", "00 31"]);
  assert.equal(sent[1].t - sent[0].t, 200);
  assert.equal(sent[2].t - sent[1].t, GAP_MS);
  assert.equal(sent[0].note, "시험 1/3");
  assert.equal(pr.running, false);
  assert.equal(pr.phase, "END");
});

test("뗌을 비우면 누름만 보냄", () => {
  const { sent, run } = rig({ press: "??", release: "" });
  run(3000);
  assert.deepEqual(sent.map((x) => x.hex), ["00", "01", "02"]);
});

test("누른 채 멈추면 뗌을 보내고, 이어 가면 다음 값부터", () => {
  const { pr, sent, run } = rig();
  run(100); // 20 00 누른 중
  pr.pause();
  assert.deepEqual(sent.map((x) => x.hex), ["20 00", "00 31"]);
  assert.equal(pr.phase, "PAUSED");
  pr.resume(1000);
  run(1400);
  assert.equal(sent[2].hex, "20 01");
  assert.ok(sent[2].t >= 1000 + GAP_MS);
});

test("쉬는 중에 멈춰도 같은 값을 다시 보내지 않음", () => {
  const { pr, sent, run } = rig();
  run(300); // 20 00, 00 31 보냄, 쉬는 중
  pr.pause();
  assert.equal(sent.length, 2);
  pr.resume(400);
  run(1000);
  assert.equal(sent[2].hex, "20 01");
});

test("그만: 누른 채면 뗌 보내고 처음 상태로", () => {
  const { pr, sent, run } = rig();
  run(50);
  pr.stop();
  assert.deepEqual(sent.map((x) => x.hex), ["20 00", "00 31"]);
  assert.equal(pr.phase, "IDLE");
  assert.equal(pr.running, false);
});

test("화면이 바뀌기 전 2초 안에 보낸 값", () => {
  const { pr, run } = rig({ to: 9 });
  run(2600);
  const r = pr.recent(2600).map((x) => hex(x.bytes));
  assert.ok(r.length >= 3 && r.length <= 5, r.join());
  assert.equal(r[r.length - 1], "20 05");
  assert.deepEqual(pr.recent(99999).map((x) => hex(x.bytes)), ["20 05"]); // 오래되면 마지막 한 개
});

test("잘못 적으면 시작하지 않음", () => {
  const pr = new Probe(() => {});
  assert.match(pr.start({ press: "20 04", release: "00 31" }, 0), /\?\?/);
  assert.match(pr.start({ press: "20 ??", release: "0G" }, 0), /뗌/);
  assert.equal(pr.running, false);
});

test("시작 값부터 FF까지", () => {
  const pr = new Probe(() => {});
  pr.start({ press: "??", release: "", from: 0xFE }, 0);
  assert.equal(pr.total, 2);
  assert.deepEqual(Array.from(pr.bytesFor(0xFE)), [0xFE]);
});
