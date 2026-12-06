// 체험용 가짜 케이블: FT2232(포트 2개)처럼 동작하는 WebUSB 기기 흉내
//  A = 보드 → 단말기 (화면 줄을 0.3초마다), B = 단말기 → 보드 (가끔 키 글자)
//  '진짜' 설정은 9600 8O1로 정해 두고, 다른 설정이면 깨진 바이트와 칩 오류 표시를 냄
//  실제 ACD 통신 규격이 아님 — 화면과 속도 찾기를 미리 보는 용도
import { baudDivisor } from "../../wbvf/js/ftdi.js";

const TRUE_LINE = { baud: 9600, dataBits: 8, parity: "O", stopBits: 1 };
const BAUDS = [300, 600, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 115200, 230400];
const PAR = ["N", "O", "E", "M", "S"];
const SCREENS = [
  ["  OTIS  ACD4  SVT   ", "MODE: NORMAL        ", "CAR 1  FLOOR 03  ^ ", "DOOR CLOSED  IDLE   "],
  ["  OTIS  ACD4  SVT   ", "MODE: NORMAL        ", "CAR 1  FLOOR 04  ^ ", "DOOR CLOSED  RUN    "],
  ["MENU 1-1 MONITOR    ", "> CAR STATUS        ", "  EVENT LOG         ", "  SETUP             "],
];
const KEYS = ["U", "D", "E", "C", "M"];

export function fakeDevice() {
  const ports = [0, 1].map(() => ({ line: { baud: 9600, dataBits: 8, parity: "N", stopBits: 1 }, queue: [], errFlag: false, budget: 0 }));
  let seed = 12345;
  const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let opened = false;
  let timer = 0;
  let screen = 0;
  let row = 0;
  let last = performance.now();

  const same = (l) => l.baud === TRUE_LINE.baud && l.dataBits === TRUE_LINE.dataBits && l.parity === TRUE_LINE.parity && l.stopBits === TRUE_LINE.stopBits;
  // 보드가 보낸 바이트를 이 포트 설정으로 받았을 때 모양
  function deliver(p, bytes) {
    const port = ports[p];
    if (same(port.line)) { port.queue.push(...bytes); port.errFlag = false; return; }
    const ratio = port.line.baud / TRUE_LINE.baud;
    const n = Math.max(0, Math.round(bytes.length * Math.min(ratio, 3) * (0.6 + rand() * 0.4)));
    const nearBaud = port.line.baud === TRUE_LINE.baud;
    for (let i = 0; i < n; i++) {
      const src = bytes[Math.floor(i / Math.max(ratio, 0.01)) % bytes.length];
      // 속도는 맞고 형식만 다르면 가끔만 깨짐 (패리티 오류), 속도가 다르면 대부분 깨짐
      if (nearBaud && rand() < 0.6) port.queue.push(port.line.dataBits === 7 ? src & 0x7f : src);
      else port.queue.push([0x00, 0xff, 0x80, 0xf8, 0xe0][Math.floor(rand() * 5)] ^ (rand() < 0.3 ? src & 0x0f : 0));
    }
    port.errFlag = n > 0;
  }

  function tick() {
    const now = performance.now();
    if (now - last < 300) return;
    last = now;
    // A: 화면 한 줄 = 1B 'L' 줄번호 글자20 0D
    const text = SCREENS[screen][row];
    deliver(0, [0x1b, 0x4c, 0x30 + row, ...Array.from(text, (c) => c.charCodeAt(0)), 0x0d]);
    row = (row + 1) % 4;
    if (row === 0 && rand() < 0.3) screen = (screen + 1) % SCREENS.length;
    // B: 1초쯤마다 단말기 응답 06, 가끔 키 글자
    if (rand() < 0.3) deliver(1, [0x06]);
    if (rand() < 0.12) deliver(1, [KEYS[Math.floor(rand() * KEYS.length)].charCodeAt(0)]);
  }

  const ep = (endpointNumber, direction) => ({ endpointNumber, direction, type: "bulk", packetSize: 64 });
  const configuration = {
    interfaces: [
      { interfaceNumber: 0, alternate: { endpoints: [ep(1, "in"), ep(2, "out")] } },
      { interfaceNumber: 1, alternate: { endpoints: [ep(3, "in"), ep(4, "out")] } },
    ],
  };

  return {
    fake: true,
    vendorId: 0x0403,
    productId: 0x6010,
    deviceVersionMajor: 7,
    productName: "체험용 가짜 케이블",
    configuration: null,
    get opened() { return opened; },
    async open() { opened = true; clearInterval(timer); timer = setInterval(tick, 20); },
    async selectConfiguration() { this.configuration = configuration; },
    async claimInterface() {},
    async releaseInterface() {},
    async close() { opened = false; clearInterval(timer); },
    async clearHalt() {},
    async controlTransferOut(s) {
      const p = (s.index & 0xff) - 1;
      const port = ports[p] || ports[0];
      if (s.request === 3) {
        const b = BAUDS.find((x) => { const d = baudDivisor(x, { withPort: true, port: p + 1 }); return d.value === s.value && d.index === s.index; });
        port.line = { ...port.line, baud: b || 0 };
      } else if (s.request === 4) {
        const stop = (s.value >> 11) & 7;
        port.line = { ...port.line, dataBits: s.value & 0xff, parity: PAR[(s.value >> 8) & 7] || "N", stopBits: stop === 2 ? 2 : stop === 1 ? 1.5 : 1 };
      } else if (s.request === 0 && s.value === 1) {
        port.queue.length = 0;
      }
      return { status: "ok" };
    },
    async transferOut(n, data) { return { status: "ok", bytesWritten: data.length }; },
    async transferIn(n) {
      if (!opened) throw new DOMException("기기가 닫혔습니다", "NetworkError");
      await new Promise((r) => setTimeout(r, 4));
      if (!opened) throw new DOMException("기기가 닫혔습니다", "NetworkError");
      const port = ports[n === 3 ? 1 : 0];
      // 속도에 맞게 조금씩 내보냄 (한 바이트 = 10~12비트)
      port.budget = Math.min(port.budget + (port.line.baud / 11) * 0.004, 62);
      const take = Math.min(port.queue.length, Math.floor(port.budget));
      port.budget -= take;
      const payload = port.queue.splice(0, take);
      const ls = 0x60 | (take && port.errFlag ? (same(port.line) ? 0 : 0x08) | (port.line.baud === TRUE_LINE.baud ? 0x04 : 0) : 0);
      return { status: "ok", data: new DataView(Uint8Array.from([0x01, ls, ...payload]).buffer) };
    },
  };
}
