// CPI 터미널 통신: PC 프로그램과 같은 8N1(8비트·패리티 없음·스톱 1), 흐름 제어 없음
//  - 폰(안드로이드 크롬): WebUSB로 케이블 칩을 직접 다룸 (폰 크롬은 COM 포트가 없어서)
//      FTDI(WBVF 키패드와 같은 코드), CH340/CH341, CP210x, PL2303, USB CDC(가상 COM)
//      칩 설정 순서와 값은 안드로이드 앱들이 쓰는 usb-serial-for-android 드라이버와 같게
//  - PC 크롬·엣지: Web Serial (윈도 COM 포트 그대로)
// 모든 포트는 open(baud) / start(onData, onError) / write(bytes) / close() 를 가짐
import { FtdiPort, FTDI_VENDOR_ID, chipModel as ftdiModel } from "../../wbvf/js/ftdi.js";

export const VID = { FTDI: FTDI_VENDOR_ID, WCH: 0x1a86, SILABS: 0x10c4, PROLIFIC: 0x067b };
// 크롬 USB 고르기 창에 보일 기기 (칩 회사 + CDC 가상 COM)
export const USB_FILTERS = [
  { vendorId: VID.FTDI }, { vendorId: VID.WCH }, { vendorId: VID.SILABS }, { vendorId: VID.PROLIFIC },
  { classCode: 0x02 },
];

const hex4 = (n) => (n ?? 0).toString(16).toUpperCase().padStart(4, "0");

function interfacesOf(d) {
  const c = d.configuration || (d.configurations && d.configurations[0]);
  return c ? c.interfaces : [];
}
const ifaceClass = (i) => (i.alternate || (i.alternates && i.alternates[0]) || {}).interfaceClass;
export const hasCdc = (d) => interfacesOf(d).some((i) => ifaceClass(i) === 0x02 || ifaceClass(i) === 0x0a);

// 칩 종류 고르기
export function driverKind(d) {
  if (d.vendorId === VID.FTDI) return "ftdi";
  if (d.vendorId === VID.SILABS) return "cp210x";
  if (d.vendorId === VID.PROLIFIC) return "pl2303";
  if (d.deviceClass === 0x02 || hasCdc(d)) return "cdc"; // CH9102·CH343 같은 새 칩도 CDC
  if (d.vendorId === VID.WCH) return "ch34x";
  return null;
}

const KIND_NAME = { ftdi: "FTDI", ch34x: "CH340", cp210x: "CP210x", pl2303: "PL2303", cdc: "USB CDC" };
export function chipLabel(d) {
  const k = driverKind(d);
  if (k === "ftdi") return ["FTDI", ftdiModel(d)].filter(Boolean).join(" ");
  if (k) return KIND_NAME[k];
  return `USB ${hex4(d.vendorId)}:${hex4(d.productId)}`;
}

export function makeUsbPort(d) {
  const k = driverKind(d);
  if (k === "ftdi") return Object.assign(new FtdiPort(d), { kind: k, label: chipLabel(d), openCpi(b) { return this.open(b, "8N1"); } });
  const C = { ch34x: Ch34xPort, cp210x: Cp210xPort, pl2303: Pl2303Port, cdc: CdcPort }[k];
  if (!C) throw new Error(`모르는 케이블 칩입니다 (USB ${hex4(d.vendorId)}:${hex4(d.productId)})`);
  const p = new C(d);
  p.kind = k;
  p.label = chipLabel(d);
  return p;
}

// ── WebUSB 공통: 장치 열기, 통로(bulk) 찾기, 받기 반복, 순서대로 보내기 ──
class UsbBulkPort {
  constructor(device) {
    this.device = device;
    this.chain = Promise.resolve();
    this.reading = false;
    this.claimed = [];
  }

  async openDevice() {
    const d = this.device;
    await d.open();
    if (!d.configuration) await d.selectConfiguration(1);
  }

  async claim(n) {
    await this.device.claimInterface(n);
    this.claimed.push(n);
  }

  useBulk(iface) {
    const eps = (iface.alternate || iface.alternates[0]).endpoints;
    const epIn = eps.find((e) => e.direction === "in" && e.type === "bulk");
    const epOut = eps.find((e) => e.direction === "out" && e.type === "bulk");
    if (!epIn || !epOut) throw new Error("케이블 칩의 통신 통로를 찾지 못했습니다");
    this.inEp = epIn.endpointNumber;
    this.outEp = epOut.endpointNumber;
    this.readSize = Math.max(64, epIn.packetSize || 64) * 4;
  }

  async ctrlOut(setup, data) {
    const r = await this.device.controlTransferOut(setup, data);
    if (r.status !== "ok") throw new Error(`칩 설정 실패 (${setup.request.toString(16)}: ${r.status})`);
  }

  async ctrlIn(setup, length) {
    const r = await this.device.controlTransferIn(setup, length);
    if (r.status !== "ok") throw new Error(`칩 읽기 실패 (${setup.request.toString(16)}: ${r.status})`);
    return r.data ? new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength) : new Uint8Array(0);
  }

  // 칩 상태 읽기: 값이 기대와 달라도 멈추지 않음 (복제 칩이 많아서)
  async peek(setup, length) {
    try { return await this.ctrlIn(setup, length); } catch (e) { return null; }
  }

  start(onData, onError) {
    this.reading = true;
    const loop = async () => {
      while (this.reading) {
        let r;
        try {
          r = await this.device.transferIn(this.inEp, this.readSize);
        } catch (e) {
          if (this.reading) { this.reading = false; onError(e); }
          return;
        }
        if (r.status === "stall") {
          try { await this.device.clearHalt("in", this.inEp); } catch (e) { /* 다음 회에 다시 */ }
          continue;
        }
        if (r.status !== "ok" || !r.data || !r.data.byteLength) continue;
        onData(new Uint8Array(r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength)));
      }
    };
    loop();
  }

  write(bytes) {
    const job = this.chain.then(() => this.device.transferOut(this.outEp, bytes));
    this.chain = job.catch(() => {});
    return job;
  }

  async close() {
    this.reading = false;
    try { await this.chain; } catch (e) { /* 무시 */ }
    for (const n of this.claimed.reverse()) {
      try { await this.device.releaseInterface(n); } catch (e) { /* 이미 빠짐 */ }
    }
    this.claimed = [];
    try { await this.device.close(); } catch (e) { /* 이미 닫힘 */ }
  }
}

// ── CH340/CH341 (WCH) ── usb-serial-for-android Ch34xSerialDriver 순서
// 통신속도 값: 기준 1532620800 / 속도, 0xfff0 아래가 될 때까지 1/8씩 (나눗수 3→0)
export function ch34xBaud(baud) {
  let factor;
  let divisor;
  if (baud === 921600) { divisor = 7; factor = 0xf300; }
  else {
    factor = Math.floor(1532620800 / baud);
    divisor = 3;
    while (factor > 0xfff0 && divisor > 0) { factor >>= 3; divisor--; }
    if (factor > 0xfff0) throw new Error(`CH340이 못 쓰는 통신속도: ${baud}`);
    factor = 0x10000 - factor;
  }
  divisor |= 0x80; // CH341A가 버퍼가 찰 때까지 기다리지 않게
  return { r1312: (factor & 0xff00) | divisor, r0f2c: factor & 0xff };
}
export const CH34X_LCR_8N1 = 0x80 | 0x40 | 0x03; // 받기 켬 | 보내기 켬 | 8비트 (패리티 없음, 스톱 1)

class Ch34xPort extends UsbBulkPort {
  vout(request, value, index) {
    return this.ctrlOut({ requestType: "vendor", recipient: "device", request, value, index });
  }
  vin(request, value, index, length) {
    return this.peek({ requestType: "vendor", recipient: "device", request, value, index }, length);
  }
  async setBaud(baud) {
    const b = ch34xBaud(baud);
    await this.vout(0x9a, 0x1312, b.r1312);
    await this.vout(0x9a, 0x0f2c, b.r0f2c);
  }
  async openCpi(baud) {
    await this.openDevice();
    const ifs = this.device.configuration.interfaces;
    for (const i of ifs) await this.claim(i.interfaceNumber);
    this.useBulk(ifs[ifs.length - 1]);
    await this.vin(0x5f, 0, 0, 2);          // 칩 버전
    await this.vout(0xa1, 0, 0);            // 초기화
    await this.setBaud(baud);
    await this.vin(0x95, 0x2518, 0, 2);
    await this.vout(0x9a, 0x2518, CH34X_LCR_8N1);
    await this.vin(0x95, 0x0706, 0, 2);
    await this.vout(0xa1, 0x501f, 0xd90a);
    await this.setBaud(baud);
    await this.vout(0xa4, 0xffff, 0);       // DTR·RTS 끔 (값은 반전해서 보냄)
    await this.vin(0x95, 0x0706, 0, 2);
  }
}

// ── CP210x (Silicon Labs) ── usb-serial-for-android Cp21xxSerialDriver
export const CP210X_LINE_8N1 = 0x0800; // 8비트(8~11비트), 패리티 없음(4~7비트 0), 스톱 1(0~3비트 0)
class Cp210xPort extends UsbBulkPort {
  cfg(request, value, data) {
    return this.ctrlOut({ requestType: "vendor", recipient: "interface", request, value, index: this.port }, data);
  }
  async openCpi(baud) {
    await this.openDevice();
    const iface = this.device.configuration.interfaces[0];
    this.port = iface.interfaceNumber;
    await this.claim(this.port);
    this.useBulk(iface);
    await this.cfg(0x00, 0x0001);                 // UART 켬
    await this.cfg(0x07, 0x0300);                 // DTR·RTS 끔 (쓰기 표시 0x0100·0x0200, 값 0)
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, baud, true);
    await this.cfg(0x1e, 0, b);                   // 통신속도
    await this.cfg(0x03, CP210X_LINE_8N1);        // 8N1
  }
}

// ── PL2303 (Prolific) ── usb-serial-for-android ProlificSerialDriver
// 새 칩(PL2303GC·GS 등 HXN)은 0x81 읽기가 되면 HXN으로 보고 옛 초기화를 건너뜀
export function lineCoding(baud) {
  const b = new Uint8Array(7);
  new DataView(b.buffer).setUint32(0, baud, true);
  b[4] = 0; // 스톱 1
  b[5] = 0; // 패리티 없음
  b[6] = 8; // 8비트
  return b;
}
class Pl2303Port extends UsbBulkPort {
  vout(value, index) {
    return this.ctrlOut({ requestType: "vendor", recipient: "device", request: this.hxn ? 0x80 : 0x01, value, index });
  }
  vin(value, index, length) {
    return this.peek({ requestType: "vendor", recipient: "device", request: 0x01, value, index }, length);
  }
  classOut(request, value, data) {
    return this.ctrlOut({ requestType: "class", recipient: "interface", request, value, index: 0 }, data);
  }
  async openCpi(baud) {
    await this.openDevice();
    const iface = this.device.configuration.interfaces[0];
    await this.claim(iface.interfaceNumber);
    this.useBulk(iface);
    // 칩 종류: USB 2.0이고 TA·TB(기기 버전 3.00·5.00 + 상태 읽기 됨)가 아니면 HXN 읽기(0x81)를 해 봄
    const d = this.device;
    this.hxn = false;
    if (d.deviceClass !== 0x02 && d.usbVersionMajor === 2 && d.usbVersionMinor === 0) {
      const t = (d.deviceVersionMajor === 3 || d.deviceVersionMajor === 5) && d.deviceVersionMinor === 0
        && (await this.vin(0x8080, 0, 1)) !== null;
      if (!t) this.hxn = (await this.peek({ requestType: "vendor", recipient: "device", request: 0x81, value: 0x0080, index: 0 }, 1)) !== null;
    }
    if (this.hxn) {
      await this.vout(0x07, 0x03);                // 받기·보내기 버퍼 비움
    } else {
      await this.vout(8, 0);                      // 버퍼 비움
      await this.vout(9, 0);
      const type01 = this.device.deviceClass === 0x02;
      await this.vin(0x8484, 0, 1);
      await this.vout(0x0404, 0);
      await this.vin(0x8484, 0, 1);
      await this.vin(0x8383, 0, 1);
      await this.vin(0x8484, 0, 1);
      await this.vout(0x0404, 1);
      await this.vin(0x8484, 0, 1);
      await this.vin(0x8383, 0, 1);
      await this.vout(0, 1);
      await this.vout(1, 0);
      await this.vout(2, type01 ? 0x24 : 0x44);
    }
    await this.classOut(0x22, 0);                 // DTR·RTS 끔
    await this.classOut(0x20, 0, lineCoding(baud)); // 9600/38400 8N1
  }
}

// ── USB CDC (가상 COM: CH9102·CH343·마이컴 USB 등) ──
class CdcPort extends UsbBulkPort {
  async openCpi(baud) {
    await this.openDevice();
    const ifs = this.device.configuration.interfaces;
    const comm = ifs.find((i) => ifaceClass(i) === 0x02);
    const data = ifs.find((i) => ifaceClass(i) === 0x0a) || ifs.find((i) => {
      const eps = (i.alternate || i.alternates[0]).endpoints;
      return eps.some((e) => e.type === "bulk" && e.direction === "in") && eps.some((e) => e.type === "bulk" && e.direction === "out");
    });
    if (!data) throw new Error("케이블의 통신 통로를 찾지 못했습니다");
    if (comm) { try { await this.claim(comm.interfaceNumber); } catch (e) { /* 설정 통로를 못 잡아도 데이터는 됨 */ } }
    if (!comm || comm.interfaceNumber !== data.interfaceNumber) await this.claim(data.interfaceNumber);
    this.useBulk(data);
    const index = (comm || data).interfaceNumber;
    await this.ctrlOut({ requestType: "class", recipient: "interface", request: 0x20, value: 0, index }, lineCoding(baud));
    await this.ctrlOut({ requestType: "class", recipient: "interface", request: 0x22, value: 0x03, index }); // DTR·RTS 켬 (CDC 기기는 켜야 보내는 것이 많음)
  }
}

// ── PC 크롬·엣지: Web Serial ──
export class WebSerialPort {
  constructor(port) {
    this.port = port;
    this.kind = "serial";
    const i = port.getInfo ? port.getInfo() : {};
    this.label = i.usbVendorId ? chipLabel({ vendorId: i.usbVendorId, productId: i.usbProductId, configurations: [] }) : "시리얼 포트";
    this.chain = Promise.resolve();
    this.reading = false;
  }

  async openCpi(baud) {
    await this.port.open({ baudRate: baud, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none", bufferSize: 65536 });
    this.writer = this.port.writable.getWriter();
  }

  start(onData, onError) {
    this.reading = true;
    const loop = async () => {
      while (this.reading && this.port.readable) {
        this.reader = this.port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value && value.length) onData(value);
          }
        } catch (e) {
          if (this.reading) { this.reading = false; onError(e); }
          return;
        } finally {
          try { this.reader.releaseLock(); } catch (e) { /* 무시 */ }
        }
      }
    };
    loop();
  }

  write(bytes) {
    const job = this.chain.then(() => this.writer.write(bytes));
    this.chain = job.catch(() => {});
    return job;
  }

  async close() {
    this.reading = false;
    try { await this.chain; } catch (e) { /* 무시 */ }
    try { await this.reader?.cancel(); } catch (e) { /* 무시 */ }
    try { this.writer?.releaseLock(); } catch (e) { /* 무시 */ }
    try { await this.port.close(); } catch (e) { /* 이미 닫힘 */ }
  }
}

// 체험: 케이블 없이 화면·키 확인용. 보낸 글자를 그대로 되돌려 줌(CR은 CR LF로). 실제 CPI 응답이 아님
export class LoopPort {
  constructor() { this.kind = "loop"; this.label = "체험"; }
  async openCpi() {}
  start(onData) { this.onData = onData; }
  write(bytes) {
    const out = [];
    for (const b of bytes) { out.push(b); if (b === 0x0d) out.push(0x0a); }
    setTimeout(() => this.onData && this.onData(Uint8Array.from(out)), 15);
    return Promise.resolve();
  }
  async close() { this.onData = null; }
}

// 어떤 방식으로 연결할지: 안드로이드는 USB 직접, PC는 시리얼
export function pickTransport(pref, nav = globalThis.navigator) {
  const usb = !!(nav && nav.usb), serial = !!(nav && nav.serial);
  const android = /Android/i.test((nav && nav.userAgent) || "");
  if (pref === "usb" && usb) return "usb";
  if (pref === "serial" && serial) return "serial";
  if (android && usb) return "usb";
  if (serial) return "serial";
  if (usb) return "usb";
  return null;
}
