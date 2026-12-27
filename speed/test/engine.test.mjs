// 정답을 아는 모의 운행으로 속도·거리 계산을 확인 (index.html 안의 계산부를 그대로 꺼내 씀)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const Lift = new Function(html.match(/<script id="engine">([\s\S]*?)<\/script>/)[1] + ";return Lift")();

function ride(o) {
  const { samples, truth } = Lift.simulate({ tail: 6, ...o }), rides = [];
  const m = new Lift.Meter({ onRide: (r) => rides.push(r) });
  for (const s of samples) m.push(...s);
  assert.equal(rides.length, 1, "운행 한 번이 한 번으로 잡혀야 함");
  return { r: rides[0], truth };
}

for (const [mpm, dist] of [[30, 15], [60, 30], [105, 45], [150, 90], [240, 180], [300, 200]])
  test(`정격 ${mpm} m/min: 정속 1%, 거리 1% 이내`, () => {
    const { r, truth } = ride({ v: mpm / 60, dist, acc: mpm > 100 ? 1 : 0.6, jerk: 1 });
    assert.ok(Math.abs(r.vst / truth.v - 1) < 0.01, `정속 ${r.vst * 60}`);
    assert.ok(Math.abs(r.dist / dist - 1) < 0.01, `거리 ${r.dist}`);
  });

test("하강, 아이폰 부호, 폰 기울임, 폰 세움", () => {
  for (const o of [{ dir: -1 }, { sign: -1 }, { down: [0.3, -0.2, 0.9] }, { down: [0.1, 1, 0.1] }]) {
    const { r } = ride({ v: 1, dist: 30, ...o });
    assert.ok(Math.abs(r.vst - 1) < 0.01);
    assert.equal(r.dir, o.dir ?? 1);
  }
});

test("착상 전 저속(교류 2단): 저속 구간을 도착으로 착각하지 않음", () => {
  const { r } = ride({ v: 1, dist: 30, creep: 0.25 });
  assert.ok(Math.abs(r.dist / 30 - 1) < 0.02, `거리 ${r.dist}`);
});

test("영점이 0.01 m/s² 틀려도 보정 후 정속 2% 이내", () => {
  const { r } = ride({ v: 1, dist: 30, bias: 0.01 });
  assert.ok(Math.abs(r.vst - 1) < 0.02, `정속 ${r.vst * 60}`);
});
