// 케이블 칩 설정 순서·값 (가짜 USB 기기로 기록) — usb-serial-for-android 드라이버와 같은 값인지
import { test } from "node:test";
import assert from "node:assert/strict";
import { ch34xBaud, driverKind, chipLabel, makeUsbPort, lineCoding, pickTransport, LoopPort, CH34X_LCR_8N1, CP210X_LINE_8N1 } from "../js/serial.js";

const ep = (endpointNumber, direction, type = "bulk", packetSize = 32) => ({ endpointNumber, direction, type, packetSize });
const iface = (n, cls, eps) => ({ interfaceNumber: n, alternate: { interfaceClass: cls, endpoints: eps } });

function fakeDevice({ vendorId, productId = 1, interfaces, deviceClass = 0, usb = [2, 0], ver = [3, 0], inFails = () => false, rx = [] }) {
  const log = [];
  const config = { interfaces };
  let opened = false;
  return {
    log, vendorId, productId, deviceClass,
    usbVersionMajor: usb[0], usbVersionMinor: usb[1], deviceVersionMajor: ver[0], deviceVersionMinor: ver[1],
    configuration: null, configurations: [config],
    async open() { opened = true; log.push(["open"]); },
    async selectConfiguration(n) { this.configuration = config; log.push(["config", n]); },
    async claimInterface(n) { log.push(["claim", n]); },
    async releaseInterface(n) { log.push(["release", n]); },
    async close() { opened = false; log.push(["close"]); },
    async controlTransferOut(s, data) {
      log.push(["out", s.requestType, s.recipient, s.request, s.value, s.index, data ? Array.from(data) : null]);
      return { status: "ok" };
    },
    async controlTransferIn(s, len) {
      log.push(["in", s.requestType, s.recipient, s.request, s.value, s.index, len]);
      if (inFails(s)) return { status: "stall" };
      return { status: "ok", data: new DataView(new Uint8Array(len).buffer) };
    },
    async transferIn(n, len) {
      if (!opened) throw new Error("closed");
      const next = rx.shift();
      if (!next) { await new Promise((r) => setTimeout(r, 5)); return { status: "ok", data: new DataView(new ArrayBuffer(0)) }; }
      return { status: "ok", data: new DataView(Uint8Array.from(next).buffer) };
    },
    async transferOut(n, bytes) { log.push(["tx", n, Array.from(bytes)]); return { status: "ok", bytesWritten: bytes.length }; },
  };
}
const outs = (log) => log.filter((x) => x[0] === "out").map((x) => x.slice(1));

test("칩 종류: 회사 번호와 CDC", () => {
  assert.equal(driverKind({ vendorId: 0x0403 }), "ftdi");
  assert.equal(driverKind({ vendorId: 0x1a86, configurations: [{ interfaces: [iface(0, 0xff, [])] }] }), "ch34x");
  assert.equal(driverKind({ vendorId: 0x1a86, configurations: [{ interfaces: [iface(0, 0x02, []), iface(1, 0x0a, [])] }] }), "cdc");
  assert.equal(driverKind({ vendorId: 0x10c4 }), "cp210x");
  assert.equal(driverKind({ vendorId: 0x067b }), "pl2303");
  assert.equal(driverKind({ vendorId: 0x1234, deviceClass: 2 }), "cdc");
  assert.equal(driverKind({ vendorId: 0x1234, configurations: [{ interfaces: [iface(0, 0xff, [])] }] }), null);
  assert.equal(chipLabel({ vendorId: 0x0403, productId: 0x6001 }), "FTDI FT232R");
  assert.equal(chipLabel({ vendorId: 0x1234, productId: 0xab, configurations: [] }), "USB 1234:00AB");
});

test("CH340 통신속도 값", () => {
  assert.deepEqual(ch34xBaud(9600), { r1312: 0xb282, r0f2c: 0x0c });
  assert.deepEqual(ch34xBaud(38400), { r1312: 0x6483, r0f2c: 0x18 });
  assert.deepEqual(ch34xBaud(115200), { r1312: 0xcc83, r0f2c: 0x08 });
  assert.equal(CH34X_LCR_8N1, 0xc3);
});

test("CH340 열기: 초기화 순서, 9600 8N1, DTR·RTS 끔", async () => {
  const d = fakeDevice({ vendorId: 0x1a86, productId: 0x7523, interfaces: [iface(0, 0xff, [ep(2, "in"), ep(2, "out"), ep(1, "in", "interrupt", 8)])] });
  const p = makeUsbPort(d);
  assert.equal(p.label, "CH340");
  await p.openCpi(9600);
  assert.deepEqual(outs(d.log), [
    ["vendor", "device", 0xa1, 0, 0, null],
    ["vendor", "device", 0x9a, 0x1312, 0xb282, null], ["vendor", "device", 0x9a, 0x0f2c, 0x0c, null],
    ["vendor", "device", 0x9a, 0x2518, 0xc3, null],
    ["vendor", "device", 0xa1, 0x501f, 0xd90a, null],
    ["vendor", "device", 0x9a, 0x1312, 0xb282, null], ["vendor", "device", 0x9a, 0x0f2c, 0x0c, null],
    ["vendor", "device", 0xa4, 0xffff, 0, null],
  ]);
  assert.equal(p.inEp, 2);
  assert.equal(p.outEp, 2);
  await p.write(Uint8Array.of(0x50, 0x0d));
  assert.deepEqual(d.log.at(-1), ["tx", 2, [0x50, 0x0d]]);
});

test("CP210x 열기: UART 켬 → DTR·RTS 끔 → 38400 → 8N1 (index = 포트)", async () => {
  const d = fakeDevice({ vendorId: 0x10c4, productId: 0xea60, interfaces: [iface(0, 0xff, [ep(1, "in", "bulk", 64), ep(1, "out", "bulk", 64)])] });
  const p = makeUsbPort(d);
  await p.openCpi(38400);
  assert.deepEqual(outs(d.log), [
    ["vendor", "interface", 0x00, 0x0001, 0, null],
    ["vendor", "interface", 0x07, 0x0300, 0, null],
    ["vendor", "interface", 0x1e, 0, 0, [0x00, 0x96, 0x00, 0x00]],
    ["vendor", "interface", 0x03, CP210X_LINE_8N1, 0, null],
  ]);
});

test("PL2303 HX 열기: 버퍼 비움 → 옛 초기화 → DTR·RTS 끔 → 9600 8N1", async () => {
  const d = fakeDevice({
    vendorId: 0x067b, productId: 0x2303, usb: [1, 1], ver: [3, 0],
    interfaces: [iface(0, 0xff, [ep(1, "in", "interrupt", 10), ep(2, "out", "bulk", 64), ep(3, "in", "bulk", 64)])],
  });
  const p = makeUsbPort(d);
  await p.openCpi(9600);
  assert.equal(p.hxn, false);
  assert.equal(p.inEp, 3);
  assert.equal(p.outEp, 2);
  assert.deepEqual(outs(d.log), [
    ["vendor", "device", 1, 8, 0, null], ["vendor", "device", 1, 9, 0, null],
    ["vendor", "device", 1, 0x0404, 0, null], ["vendor", "device", 1, 0x0404, 1, null],
    ["vendor", "device", 1, 0, 1, null], ["vendor", "device", 1, 1, 0, null], ["vendor", "device", 1, 2, 0x44, null],
    ["class", "interface", 0x22, 0, 0, null],
    ["class", "interface", 0x20, 0, 0, [0x80, 0x25, 0, 0, 0, 0, 8]],
  ]);
  assert.ok(d.log.some((x) => x[0] === "in" && x[3] === 1 && x[4] === 0x8484));
});

test("PL2303 HXN(새 칩): 0x81 읽기가 되면 옛 초기화 없이", async () => {
  const d = fakeDevice({
    vendorId: 0x067b, productId: 0x23a3, usb: [2, 0], ver: [4, 0],
    interfaces: [iface(0, 0xff, [ep(2, "out", "bulk", 64), ep(3, "in", "bulk", 64)])],
  });
  const p = makeUsbPort(d);
  await p.openCpi(38400);
  assert.equal(p.hxn, true);
  assert.deepEqual(outs(d.log), [
    ["vendor", "device", 0x80, 0x07, 0x03, null],
    ["class", "interface", 0x22, 0, 0, null],
    ["class", "interface", 0x20, 0, 0, Array.from(lineCoding(38400))],
  ]);
});

test("PL2303 HX(USB 2.0): 0x81 읽기가 막히면 옛 초기화", async () => {
  const d = fakeDevice({
    vendorId: 0x067b, productId: 0x2303, usb: [2, 0], ver: [4, 0], inFails: (s) => s.request === 0x81,
    interfaces: [iface(0, 0xff, [ep(2, "out", "bulk", 64), ep(3, "in", "bulk", 64)])],
  });
  const p = makeUsbPort(d);
  await p.openCpi(9600);
  assert.equal(p.hxn, false);
  assert.ok(outs(d.log).some((x) => x[2] === 1 && x[3] === 0x0404));
});

test("CDC: 줄 설정(SET_LINE_CODING)과 DTR·RTS 켬은 통신 인터페이스로", async () => {
  const d = fakeDevice({
    vendorId: 0x1a86, productId: 0x55d4,
    interfaces: [iface(0, 0x02, [ep(3, "in", "interrupt", 16)]), iface(1, 0x0a, [ep(2, "out", "bulk", 64), ep(2, "in", "bulk", 64)])],
  });
  const p = makeUsbPort(d);
  assert.equal(p.kind, "cdc");
  await p.openCpi(9600);
  assert.deepEqual(d.log.filter((x) => x[0] === "claim").map((x) => x[1]), [0, 1]);
  assert.deepEqual(outs(d.log), [
    ["class", "interface", 0x20, 0, 0, [0x80, 0x25, 0, 0, 0, 0, 8]],
    ["class", "interface", 0x22, 0x03, 0, null],
  ]);
});

test("FTDI는 WBVF 키패드와 같은 코드로 9600 8N1", async () => {
  const d = fakeDevice({ vendorId: 0x0403, productId: 0x6001, ver: [6, 0], interfaces: [iface(0, 0xff, [ep(1, "in", "bulk", 64), ep(2, "out", "bulk", 64)])] });
  const p = makeUsbPort(d);
  await p.openCpi(9600);
  const o = outs(d.log);
  assert.deepEqual(o.find((x) => x[2] === 3), ["vendor", "device", 3, 0x4138, 0, null]); // 9600
  assert.deepEqual(o.find((x) => x[2] === 4), ["vendor", "device", 4, 0x0008, 1, null]); // 8N1
});

test("받기: 들어온 바이트를 그대로 넘기고, 닫으면 멈춤", async () => {
  const d = fakeDevice({ vendorId: 0x10c4, interfaces: [iface(0, 0xff, [ep(1, "in", "bulk", 64), ep(1, "out", "bulk", 64)])], rx: [[0x4f, 0x4b], [0x0d, 0x0a]] });
  const p = makeUsbPort(d);
  await p.openCpi(9600);
  const got = [];
  p.start((b) => got.push(...b), () => {});
  await new Promise((r) => setTimeout(r, 30));
  await p.close();
  assert.deepEqual(got, [0x4f, 0x4b, 0x0d, 0x0a]);
  assert.ok(d.log.some((x) => x[0] === "release"));
});

test("연결 방식: 안드로이드는 USB 직접, PC는 시리얼", () => {
  const android = { usb: {}, serial: {}, userAgent: "Mozilla/5.0 (Linux; Android 15)" };
  const pc = { usb: {}, serial: {}, userAgent: "Mozilla/5.0 (Windows NT 10.0)" };
  assert.equal(pickTransport("auto", android), "usb");
  assert.equal(pickTransport("auto", pc), "serial");
  assert.equal(pickTransport("usb", pc), "usb");
  assert.equal(pickTransport("serial", { usb: {}, userAgent: "Android" }), "usb");
  assert.equal(pickTransport("auto", { userAgent: "iPhone" }), null);
});

test("체험: 보낸 글자를 되돌려 줌 (CR → CR LF)", async () => {
  const p = new LoopPort();
  const got = [];
  p.start((b) => got.push(...b));
  await p.write(Uint8Array.of(0x46, 0x0d));
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(got, [0x46, 0x0d, 0x0a]);
});
