// USB-RS232 케이블의 FTDI 칩을 WebUSB로 직접 다룸 (폰 크롬에는 시리얼 기능이 없어서)
// 설정 순서와 값은 앱이 쓰는 usb-serial-for-android FtdiSerialDriver와 같음:
//   리셋 → DTR·RTS 끔 → 흐름 제어 없음 → 통신속도 → 8비트·패리티 없음·스톱 1
// 칩이 보내는 패킷은 앞 2바이트가 칩 상태라 빼고 씀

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
  }

  async ctrl(request, value, index) {
    const r = await this.device.controlTransferOut({ requestType: "vendor", recipient: "device", request, value, index });
    if (r.status !== "ok") throw new Error(`칩 설정 실패 (${request}: ${r.status})`);
  }

  async open(baud) {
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
    await this.ctrl(4, 0x0008, port); // 8비트, 패리티 없음, 스톱 1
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
        if (r.status !== "ok" || !r.data || r.data.byteLength <= 2) continue;
        const raw = new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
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
