// FTDI 칩 직접 제어 (WebUSB) — 앱이 쓰는 usb-serial-for-android FtdiSerialDriver와 같은 설정을 보내는지
import { test } from "node:test";
import assert from "node:assert/strict";
import { baudDivisor, stripStatus, FtdiPort, chipName, formatValue, formatName, countLineErrors, errorTotal } from "../js/ftdi.js";

test("통신속도 값: FTDI 표준 값과 같음", () => {
  assert.deepEqual(pick(baudDivisor(115200)), { value: 0x001A, index: 0 });
  assert.deepEqual(pick(baudDivisor(57600)), { value: 0xC034, index: 0 });
  assert.deepEqual(pick(baudDivisor(19200)), { value: 0x809C, index: 0 });
  assert.deepEqual(pick(baudDivisor(9600)), { value: 0x4138, index: 0 });
  assert.deepEqual(pick(baudDivisor(2400)), { value: 0x04E2, index: 0 });
  assert.equal(Math.round(baudDivisor(115200).actual), 115385);
});

test("H 계열·다중 포트 칩은 index에 포트 번호", () => {
  assert.deepEqual(pick(baudDivisor(115200, { withPort: true, port: 1 })), { value: 0x001A, index: 0x0001 });
  // 소수 자리 0.375 (sub 3) → index 1비트가 포트 번호 위로 올라감
  const d = baudDivisor(289157, { withPort: true, port: 1 }); // 3MHz / 10.375
  assert.deepEqual(pick(d), { value: 10, index: 0x0101 });
});

function pick(d) {
  return { value: d.value, index: d.index };
}

test("받은 패킷마다 앞 2바이트(칩 상태)를 뺌", () => {
  const full = new Uint8Array(64).map((_, i) => (i < 2 ? 0x31 : i));
  const short = Uint8Array.from([0x01, 0x60, 0x80, 0x41]);
  const both = new Uint8Array(68);
  both.set(full, 0);
  both.set(short, 64);
  const out = stripStatus(both, 64);
  assert.equal(out.length, 62 + 2);
  assert.equal(out[0], 2);
  assert.equal(out[61], 63);
  assert.deepEqual(Array.from(out.slice(62)), [0x80, 0x41]);
  assert.equal(stripStatus(Uint8Array.from([0x01, 0x60]), 64).length, 0);
});

// 가짜 USB 기기: 보낸 설정과 데이터를 기록
function fakeDevice({ major = 6, product = 0x6001, packets = [] } = {}) {
  const log = [];
  const ep = (endpointNumber, direction) => ({ endpointNumber, direction, type: "bulk", packetSize: 64 });
  const config = {
    interfaces: [{ interfaceNumber: 0, alternate: { endpoints: [ep(1, "in"), ep(2, "out")] } }],
  };
  let closed = false;
  return {
    log,
    vendorId: 0x0403,
    productId: product,
    deviceVersionMajor: major,
    productName: "FT232R USB UART",
    configuration: null,
    async open() { log.push("open"); },
    async selectConfiguration(n) { log.push(`config ${n}`); this.configuration = config; },
    async claimInterface(n) { log.push(`claim ${n}`); },
    async releaseInterface(n) { log.push(`release ${n}`); },
    async close() { closed = true; log.push("close"); },
    async controlTransferOut(s) {
      assert.equal(s.requestType, "vendor");
      assert.equal(s.recipient, "device");
      log.push(`ctrl ${s.request} ${s.value.toString(16)} ${s.index.toString(16)}`);
      return { status: "ok" };
    },
    async transferOut(n, data) { log.push(`out ${n} ${Array.from(data).join(",")}`); return { status: "ok", bytesWritten: data.length }; },
    async transferIn(n, len) {
      assert.equal(n, 1);
      assert.ok(len >= 64);
      if (closed) throw new DOMException("closed", "NetworkError");
      const p = packets.shift();
      if (!p) { await new Promise((r) => setTimeout(r, 5)); return { status: "ok", data: new DataView(Uint8Array.from([1, 0x60]).buffer) }; }
      return { status: "ok", data: new DataView(Uint8Array.from(p).buffer) };
    },
  };
}

test("접속할 때 앱과 같은 순서·값으로 칩을 설정", async () => {
  const d = fakeDevice();
  const port = new FtdiPort(d);
  await port.open(115200);
  assert.deepEqual(d.log, [
    "open", "config 1", "claim 0",
    "ctrl 0 0 1",      // 리셋
    "ctrl 1 300 1",    // DTR·RTS 끔 (앱 기본값)
    "ctrl 2 0 1",      // 흐름 제어 없음
    "ctrl 3 1a 0",     // 115200 bps
    "ctrl 4 8 1",      // 8비트, 패리티 없음, 스톱 1
  ]);
});

test("H 계열 칩은 통신속도 index에 포트 번호를 붙임", async () => {
  const d = fakeDevice({ major: 9, product: 0x6014 });
  await new FtdiPort(d).open(115200);
  assert.ok(d.log.includes("ctrl 3 1a 1"));
});

test("받은 데이터는 상태 바이트를 빼고 넘김, 상태만 온 패킷은 무시", async () => {
  const d = fakeDevice({ packets: [[0x01, 0x60], [0x01, 0x60, 0x80, 0x41, 0x42]] });
  const port = new FtdiPort(d);
  await port.open(115200);
  const got = [];
  await new Promise((resolve) => {
    port.start((data) => { got.push(Array.from(data)); resolve(); }, () => {});
  });
  await port.close();
  assert.deepEqual(got, [[0x80, 0x41, 0x42]]);
});

test("보내기는 순서대로", async () => {
  const d = fakeDevice();
  const port = new FtdiPort(d);
  await port.open(115200);
  await Promise.all([port.write(Uint8Array.from([0x20, 0x04])), port.write(Uint8Array.from([0x00, 0x31]))]);
  assert.deepEqual(d.log.filter((l) => l.startsWith("out")), ["out 2 32,4", "out 2 0,49"]);
});

test("칩 이름", () => {
  assert.equal(chipName({ vendorId: 0x0403, productId: 0x6001 }), "FTDI");
  assert.equal(chipName({ vendorId: 0x1a86, productId: 0x7523 }), "USB 0x1A86");
});

test("통신 형식 값: 8N1 기본, 패리티·스톱 비트 자리", () => {
  assert.equal(formatValue("8N1"), 0x0008);
  assert.equal(formatValue("8E1"), 0x0208);
  assert.equal(formatValue("8O1"), 0x0108);
  assert.equal(formatValue("8N2"), 0x1008);
  assert.equal(formatValue("이상한 값"), 0x0008);
  assert.equal(formatName(undefined), "8N1");
});

test("통신 형식을 고르면 그 값으로 칩 설정", async () => {
  const d = fakeDevice();
  await new FtdiPort(d).open(115200, "8E1");
  assert.equal(d.log[d.log.length - 1], "ctrl 4 208 1");
});

test("받기 오류: 패킷마다 상태 둘째 바이트의 오류 비트를 셈", () => {
  const pk = (status, n = 4) => { const a = new Array(n).fill(0x41); a[0] = 0x01; a[1] = status; return a; };
  const data = Uint8Array.from([...pk(0x60, 64), ...pk(0x68, 64), ...pk(0x6C, 64), ...pk(0x72, 3)]);
  const e = countLineErrors(data, 64);
  assert.deepEqual(e, { fe: 2, pe: 1, oe: 1, bi: 1 });
  assert.equal(errorTotal(e), 5);
  assert.equal(errorTotal(countLineErrors(Uint8Array.from([0x01, 0x60]), 64)), 0);
});

test("받는 중 칩이 알린 오류는 포트에 쌓임 (상태만 온 패킷도)", async () => {
  const d = fakeDevice({ packets: [[0x01, 0x68], [0x01, 0x60, 0x80, 0x41]] });
  const port = new FtdiPort(d);
  await port.open(115200);
  await new Promise((resolve) => port.start(() => resolve(), () => {}));
  await port.close();
  assert.equal(port.errors.fe, 1);
  assert.equal(errorTotal(port.errors), 1);
});
