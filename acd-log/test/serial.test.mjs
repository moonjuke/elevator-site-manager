// ACD 기록용 FTDI 포트: 형식 값, 오류 표시 세기, 끊지 않고 속도 바꾸기, 다중 포트
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineValue, splitPackets, parseFormat, formatName, lineName, AcdPort, DEFAULT_LINE } from "../js/serial.js";

test("형식 값: FTDI SET_DATA (데이터비트 | 패리티<<8 | 정지<<11)", () => {
  assert.equal(lineValue({ dataBits: 8, parity: "N", stopBits: 1 }), 0x0008);
  assert.equal(lineValue({ dataBits: 8, parity: "O", stopBits: 1 }), 0x0108);
  assert.equal(lineValue({ dataBits: 8, parity: "E", stopBits: 1 }), 0x0208);
  assert.equal(lineValue({ dataBits: 7, parity: "E", stopBits: 2 }), 0x1207);
  assert.equal(lineValue({ dataBits: 8, parity: "S", stopBits: 1.5 }), 0x0c08);
  assert.throws(() => lineValue({ dataBits: 9 }));
});

test("기본값은 공개 단서대로 9600 8O1", () => {
  assert.equal(lineName(DEFAULT_LINE), "9600 8O1");
});

test("형식 이름 읽기·쓰기", () => {
  assert.deepEqual(parseFormat("8e1"), { dataBits: 8, parity: "E", stopBits: 1 });
  assert.deepEqual(parseFormat("7O2"), { dataBits: 7, parity: "O", stopBits: 2 });
  assert.equal(parseFormat("9N1"), null);
  assert.equal(formatName({ dataBits: 8, parity: "N", stopBits: 1 }), "8N1");
});

test("패킷 앞 2바이트를 빼고, 줄 상태의 오류 표시를 셈", () => {
  const p1 = new Uint8Array(64).map((_, i) => (i === 0 ? 0x01 : i === 1 ? 0x60 : i));
  const p2 = Uint8Array.from([0x11, 0x68, 0x41, 0x42]); // 프레이밍 오류, CTS
  const both = new Uint8Array(68);
  both.set(p1, 0);
  both.set(p2, 64);
  const { payload, err, modem } = splitPackets(both, 64);
  assert.equal(payload.length, 62 + 2);
  assert.deepEqual(Array.from(payload.slice(62)), [0x41, 0x42]);
  assert.equal(err.packets, 2);
  assert.equal(err.dataPackets, 2);
  assert.equal(err.errPackets, 1);
  assert.equal(err.fe, 1);
  assert.equal(err.pe, 0);
  assert.equal(modem, 0x11);
  const pe = splitPackets(Uint8Array.from([0x01, 0x64, 0x30]), 64);
  assert.equal(pe.err.pe, 1);
  const idle = splitPackets(Uint8Array.from([0x01, 0x60]), 64);
  assert.equal(idle.payload.length, 0);
  assert.equal(idle.err.errPackets, 0);
  assert.equal(idle.err.dataPackets, 0);
});

// 가짜 USB 기기
function fakeDevice({ major = 6, product = 0x6001, ports = 1, packets = [] } = {}) {
  const log = [];
  const ep = (endpointNumber, direction) => ({ endpointNumber, direction, type: "bulk", packetSize: 64 });
  const interfaces = [];
  for (let i = 0; i < ports; i++) interfaces.push({ interfaceNumber: i, alternate: { endpoints: [ep(1 + i * 2, "in"), ep(2 + i * 2, "out")] } });
  let closed = false;
  return {
    log, vendorId: 0x0403, productId: product, deviceVersionMajor: major, opened: false, configuration: null,
    async open() { log.push("open"); this.opened = true; },
    async selectConfiguration(n) { log.push(`config ${n}`); this.configuration = { interfaces }; },
    async claimInterface(n) { log.push(`claim ${n}`); },
    async releaseInterface(n) { log.push(`release ${n}`); },
    async close() { closed = true; log.push("close"); },
    async controlTransferOut(s) { log.push(`ctrl ${s.request} ${s.value.toString(16)} ${s.index.toString(16)}`); return { status: "ok" }; },
    async transferOut(n, data) { log.push(`out ${n} ${Array.from(data).join(",")}`); return { status: "ok" }; },
    async transferIn() {
      if (closed) throw new DOMException("closed", "NetworkError");
      const p = packets.shift();
      await new Promise((r) => setTimeout(r, 2));
      return { status: "ok", data: new DataView(Uint8Array.from(p || [1, 0x60]).buffer) };
    },
  };
}

test("접속: WBVF와 같은 순서 + 고른 형식(8O1) + 지연 타이머", async () => {
  const d = fakeDevice();
  const port = new AcdPort(d);
  await port.open({ baud: 9600, dataBits: 8, parity: "O", stopBits: 1 }, { latencyMs: 4 });
  assert.deepEqual(d.log, [
    "open", "config 1", "claim 0",
    "ctrl 0 0 1", "ctrl 1 300 1", "ctrl 2 0 1",
    "ctrl 3 4138 0",   // 9600 bps
    "ctrl 4 108 1",    // 8비트, 홀수 패리티, 정지 1
    "ctrl 9 4 1",      // 지연 타이머 4ms
  ]);
});

test("끊지 않고 속도·형식 바꾸기: 속도 → 형식 → 받기 버퍼 비움", async () => {
  const d = fakeDevice();
  const port = new AcdPort(d);
  await port.open(DEFAULT_LINE);
  d.log.length = 0;
  const actual = await port.setLine({ baud: 19200, dataBits: 7, parity: "E", stopBits: 1 });
  assert.deepEqual(d.log, ["ctrl 3 809c 0", "ctrl 4 207 1", "ctrl 0 1 1"]);
  assert.equal(Math.round(actual), 19200);
  assert.equal(lineName(port.line), "19200 7E1");
});

test("DTR·RTS", async () => {
  const d = fakeDevice();
  const port = new AcdPort(d);
  await port.open(DEFAULT_LINE);
  d.log.length = 0;
  await port.setModem({ dtr: true, rts: false });
  assert.deepEqual(d.log, ["ctrl 1 101 1", "ctrl 1 200 1"]);
});

test("FT2232의 B 포트: 두 번째 통로, index에 포트 번호 2", async () => {
  const d = fakeDevice({ major: 7, product: 0x6010, ports: 2 });
  const a = new AcdPort(d);
  await a.open(DEFAULT_LINE, { iface: 0 });
  const b = new AcdPort(d);
  await b.open(DEFAULT_LINE, { iface: 1 });
  assert.equal(AcdPort.portCount(d), 2);
  assert.equal(d.log.filter((l) => l === "open").length, 1); // 칩은 한 번만 엶
  assert.ok(d.log.includes("claim 1"));
  assert.ok(d.log.includes("ctrl 3 4138 2"));
  assert.ok(d.log.includes("ctrl 4 108 2"));
  assert.equal(b.inEp, 3);
  assert.equal(b.outEp, 4);
});

test("받기: 데이터와 오류 표시를 함께 넘김, 상태만 온 패킷은 무시", async () => {
  const d = fakeDevice({ packets: [[1, 0x60], [1, 0x68, 0x41]] });
  const port = new AcdPort(d);
  await port.open(DEFAULT_LINE);
  const got = await new Promise((resolve) => port.start((data, err) => resolve({ data: Array.from(data), fe: err.fe }), () => {}));
  await port.close();
  assert.deepEqual(got, { data: [0x41], fe: 1 });
});
