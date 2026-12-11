// USB-RS232 케이블의 FTDI 칩을 WebUSB로 직접 다룸 (폰 크롬에는 시리얼 기능이 없어서)
// 설정 순서와 값은 앱이 쓰는 usb-serial-for-android FtdiSerialDriver와 같음:
//   리셋 → DTR·RTS 끔 → 흐름 제어 없음 → 통신속도 → 8비트·패리티 없음·스톱 1
//   (통신 형식은 키가 안 먹는 보드 시험용으로 8E1·8O1·8N2도 고를 수 있음, 기본 8N1)
// 칩이 보내는 패킷은 앞 2바이트가 칩 상태라 빼고 씀. 둘째 바이트의 받기 오류 비트는 따로 셈

export const FTDI_VENDOR_ID = 0x0403;
const PRODUCTS = { 0x6001: "FT232R", 0x6010: "FT2232", 0x6011: "FT4232", 0x6014: "FT232H", 0x6015: "FT230X" };

export const chipName = (d) =>
  d.vendorId === FTDI_VENDOR_ID ? "FTDI" : "USB 0x" + d.vendorId.toString(16).toUpperCase().padStart(4, "0");
export const chipModel = (d) => PRODUCTS[d.productId] || "";

// 통신속도 → 칩 설정 값 (기준 3MHz, 1/8 단위 나눗수)
export function baudDivisor(baud, { withPort = false, port = 1 } = {}) {
  let divisor;
  let sub;
  if (baud >= 2500000) { divisor = 0; sub = 0; }
  else if (baud >= 1750000) { divisor = 1; sub = 0; }
  else {
    let d8 = Math.floor((24000000 * 2) / baud);
    d8 = (d8 + 1) >> 1;
    sub = d8 & 7;
    divisor = d8 >> 3;
  }
  const actual = divisor === 0 && sub === 0 ? 3000000 : 24000000 / ((divisor << 3) + sub);
  // 소수 자리(1/8 단위) → value 14~15비트, index 0비트
  const fraction = [[0, 0], [0xC000, 0], [0x8000, 0], [0x0000, 1], [0x4000, 0], [0x4000, 1], [0x8000, 1], [0xC000, 1]][sub];
  let value = divisor | fraction[0];
  let index = fraction[1];
  if (withPort) index = (index << 8) | port;
  return { value, index, actual };
}

// 통신 형식 → 칩 설정 값 (0~7비트 데이터 비트 수, 8~10비트 패리티 0 없음·1 홀수·2 짝수, 11~12비트 스톱 0=1·2=2)
export const FORMATS = { "8N1": 0x0008, "8E1": 0x0208, "8O1": 0x0108, "8N2": 0x1008 };
export const formatValue = (f) => FORMATS[f] ?? FORMATS["8N1"];
export const formatName = (f) => (f in FORMATS ? f : "8N1");

// 칩 상태 둘째 바이트(받기 상태)의 오류 비트: 넘침·패리티·프레임(스톱 비트 자리가 0)·끊김(break)
export const LINE_ERR = { fe: 0x08, pe: 0x04, oe: 0x02, bi: 0x10 };
export const emptyErrors = () => ({ fe: 0, pe: 0, oe: 0, bi: 0 });
export const errorTotal = (e) => e.fe + e.pe + e.oe + e.bi;

// 패킷마다 오류 비트가 켜져 있으면 그 종류를 1씩 셈 (바이트 수가 아니라 오류 표시가 붙은 패킷 수)
export function countLineErrors(data, packetSize = 64, into = emptyErrors()) {
  for (let off = 0; off + 1 < data.length; off += packetSize) {
    const s = data[off + 1];
    for (const k in LINE_ERR) if (s & LINE_ERR[k]) into[k]++;
  }
  return into;
}

// 받은 데이터에서 패킷마다 앞 2바이트(칩 상태)를 뺌
export function stripStatus(data, packetSize = 64) {
  const out = new Uint8Array(data.length);
  let n = 0;
  for (let off = 0; off < data.length; off += packetSize) {
    const end = Math.min(off + packetSize, data.length);
    for (let i = off + 2; i < end; i++) out[n++] = data[i];
  }
  return out.slice(0, n);
}

export class FtdiPort {
  constructor(device) {
    this.device = device;
    this.chain = Promise.resolve();
    this.reading = false;
    this.errors = emptyErrors();
  }

  async ctrl(request, value, index) {
    const r = await this.device.controlTransferOut({ requestType: "vendor", recipient: "device", request, value, index });
    if (r.status !== "ok") throw new Error(`칩 설정 실패 (${request}: ${r.status})`);
  }

  async open(baud, format = "8N1") {
    const d = this.device;
    await d.open();
    if (!d.configuration) await d.selectConfiguration(1);
    const iface = d.configuration.interfaces[0]; // 첫 번째 포트
    this.ifaceNumber = iface.interfaceNumber;
    await d.claimInterface(this.ifaceNumber);
    const eps = iface.alternate.endpoints;
    const epIn = eps.find((e) => e.direction === "in" && e.type === "bulk");
    const epOut = eps.find((e) => e.direction === "out" && e.type === "bulk");
    if (!epIn || !epOut) throw new Error("케이블 칩의 통신 통로를 찾지 못했습니다");
    this.inEp = epIn.endpointNumber;
    this.outEp = epOut.endpointNumber;
    this.packetSize = epIn.packetSize || 64;

    const port = 1; // 포트 A
    const bcd = d.deviceVersionMajor; // 7, 8, 9 = H 계열 칩
    const withPort = bcd === 7 || bcd === 8 || bcd === 9 || d.configuration.interfaces.length > 1;
    await this.ctrl(0, 0x0000, port); // 리셋
    await this.ctrl(1, 0x0300, port); // DTR·RTS 끔 (앱 기본값과 같음)
    await this.ctrl(2, 0x0000, port); // 흐름 제어 없음
    const b = baudDivisor(baud, { withPort, port });
    await this.ctrl(3, b.value, b.index);
    await this.ctrl(4, formatValue(format), port); // 기본 8N1: 8비트, 패리티 없음, 스톱 1
  }

  // 받기: 데이터가 오면 onData(Uint8Array), 케이블이 빠지거나 오류면 onError(e)
  start(onData, onError) {
    this.reading = true;
    const loop = async () => {
      while (this.reading) {
        let r;
        try {
          r = await this.device.transferIn(this.inEp, this.packetSize * 8);
        } catch (e) {
          if (this.reading) { this.reading = false; onError(e); }
          return;
        }
        if (r.status === "stall") {
          try { await this.device.clearHalt("in", this.inEp); } catch (e) { /* 다음 회에 다시 */ }
          continue;
        }
        if (r.status !== "ok" || !r.data || r.data.byteLength < 2) continue;
        const raw = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
        countLineErrors(raw, this.packetSize, this.errors);
        if (raw.length <= 2) continue;
        const payload = stripStatus(raw, this.packetSize);
        if (payload.length) onData(payload);
      }
    };
    loop();
  }

  // 보내기 (순서대로 하나씩)
  write(bytes) {
    const job = this.chain.then(() => this.device.transferOut(this.outEp, bytes));
    this.chain = job.catch(() => {});
    return job;
  }

  async close() {
    this.reading = false;
    try { await this.chain; } catch (e) { /* 무시 */ }
    try { await this.device.releaseInterface(this.ifaceNumber); } catch (e) { /* 이미 빠짐 */ }
    try { await this.device.close(); } catch (e) { /* 이미 닫힘 */ }
  }
}
