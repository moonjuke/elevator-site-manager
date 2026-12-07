// ACD 기록용 FTDI 포트: WBVF의 FtdiPort(WebUSB)에
//  - 데이터비트·패리티·정지비트 고르기
//  - 끊지 않고 통신속도·형식 바꾸기 (빠른 전환, 속도 찾기)
//  - 칩이 알려 주는 수신 오류(프레이밍·패리티·오버런·브레이크) 세기
//  - 지연 타이머 줄이기 (기본 16ms → 4ms, 받은 시각을 더 정확하게)
//  - DTR·RTS 켜고 끄기
//  - 다중 포트 칩(FT2232·FT4232)의 B·C·D 포트
// 를 더함
import { FtdiPort, baudDivisor } from "../../wbvf/js/ftdi.js";

export const PARITIES = ["N", "E", "O", "M", "S"]; // 없음, 짝수, 홀수, 1 고정, 0 고정
const PARITY_CODE = { N: 0, O: 1, E: 2, M: 3, S: 4 };

// 공개 단서(옛 LCB·SVT 자료): 9600bps, 8비트, 홀수 패리티 — 아직 현장 확인 전
export const DEFAULT_LINE = { baud: 9600, dataBits: 8, parity: "O", stopBits: 1 };

// 예: 8N1, 7E1
export const formatName = (c) => `${c.dataBits}${c.parity}${c.stopBits}`;
export const lineName = (c) => `${c.baud} ${formatName(c)}`;

// "8E1" → { dataBits: 8, parity: "E", stopBits: 1 }
export function parseFormat(s) {
  const m = /^([5-8])([NEOMS])(1|1\.5|2)$/.exec(String(s).trim().toUpperCase());
  if (!m) return null;
  return { dataBits: +m[1], parity: m[2], stopBits: +m[3] };
}

// FTDI SET_DATA 값: 0~7비트 데이터비트, 8~10비트 패리티, 11~13비트 정지비트
export function lineValue({ dataBits = 8, parity = "N", stopBits = 1 } = {}) {
  if (!(dataBits >= 5 && dataBits <= 8)) throw new Error("데이터비트는 5~8");
  if (!(parity in PARITY_CODE)) throw new Error("패리티는 N, E, O, M, S");
  const stop = stopBits === 2 ? 2 : stopBits === 1.5 ? 1 : 0;
  return dataBits | (PARITY_CODE[parity] << 8) | (stop << 11);
}

// 받은 패킷마다 앞 2바이트(칩 상태)를 빼면서, 두 번째 바이트(줄 상태)의 오류 표시를 셈
//  bit1 오버런, bit2 패리티 오류, bit3 프레이밍 오류, bit4 브레이크
//  modem: 마지막 패킷 첫 바이트(CTS 0x10, DSR 0x20, RI 0x40, DCD 0x80)
export function splitPackets(data, packetSize = 64) {
  const payload = new Uint8Array(data.length);
  let n = 0;
  const err = { packets: 0, dataPackets: 0, errPackets: 0, oe: 0, pe: 0, fe: 0, bi: 0 };
  let modem = null;
  for (let off = 0; off + 2 <= data.length; off += packetSize) {
    const end = Math.min(off + packetSize, data.length);
    modem = data[off];
    const ls = data[off + 1];
    err.packets++;
    if (end > off + 2) err.dataPackets++;
    const e = ls & 0x1e;
    if (e) {
      err.errPackets++;
      if (ls & 0x02) err.oe++;
      if (ls & 0x04) err.pe++;
      if (ls & 0x08) err.fe++;
      if (ls & 0x10) err.bi++;
    }
    for (let i = off + 2; i < end; i++) payload[n++] = data[i];
  }
  return { payload: payload.slice(0, n), err, modem };
}

export class AcdPort extends FtdiPort {
  // 칩에 있는 포트 수 (FT2232 = 2, FT4232 = 4, 나머지 1)
  static portCount(device) {
    const c = device.configuration || (device.configurations && device.configurations[0]);
    return c ? c.interfaces.length : 1;
  }

  // line: { baud, dataBits, parity, stopBits }
  // iface: 다중 포트 칩(FT2232 등)에서 쓸 포트 (0 = A, 1 = B ...)
  // 순서는 WBVF와 같음: 리셋 → DTR·RTS 끔 → 흐름 제어 없음 → 속도 → 형식, 그리고 지연 타이머
  async open(line, { latencyMs = 4, iface = 0, claimed = false } = {}) {
    const d = this.device;
    if (!d.opened) await d.open();
    if (!d.configuration) await d.selectConfiguration(1);
    const itf = d.configuration.interfaces[iface];
    if (!itf) throw new Error("케이블 칩에 그 포트가 없습니다");
    this.ifaceNumber = itf.interfaceNumber;
    if (!claimed) await d.claimInterface(this.ifaceNumber);
    const eps = itf.alternate.endpoints;
    const epIn = eps.find((e) => e.direction === "in" && e.type === "bulk");
    const epOut = eps.find((e) => e.direction === "out" && e.type === "bulk");
    if (!epIn || !epOut) throw new Error("케이블 칩의 통신 통로를 찾지 못했습니다");
    this.inEp = epIn.endpointNumber;
    this.outEp = epOut.endpointNumber;
    this.packetSize = epIn.packetSize || 64;

    this.portIndex = iface + 1;
    const bcd = d.deviceVersionMajor; // 7, 8, 9 = H 계열 칩
    this.withPort = bcd === 7 || bcd === 8 || bcd === 9 || d.configuration.interfaces.length > 1;
    const p = this.portIndex;
    await this.ctrl(0, 0x0000, p); // 리셋
    await this.ctrl(1, 0x0300, p); // DTR·RTS 끔
    await this.ctrl(2, 0x0000, p); // 흐름 제어 없음
    const b = baudDivisor(line.baud, { withPort: this.withPort, port: p });
    await this.ctrl(3, b.value, b.index);
    await this.ctrl(4, lineValue(line), p);
    // 지연 타이머: 칩이 데이터를 모았다 보내는 최대 시간. 기본 16ms면 받은 시각이 뭉침
    this.latencyMs = Math.max(1, Math.min(255, Math.round(latencyMs)));
    await this.ctrl(9, this.latencyMs, p);
    this.line = { ...line };
  }

  // 같은 칩의 다른 포트만 닫을 때: 칩 자체는 닫지 않음
  async closePortOnly() {
    this.reading = false;
    try { await this.chain; } catch (e) { /* 무시 */ }
    try { await this.device.releaseInterface(this.ifaceNumber); } catch (e) { /* 이미 빠짐 */ }
  }

  // 끊지 않고 속도·형식 바꾸기. 바꾸기 전에 칩에 남은 받은 데이터는 버림
  async setLine(line) {
    const b = baudDivisor(line.baud, { withPort: this.withPort, port: this.portIndex });
    await this.ctrl(3, b.value, b.index);
    await this.ctrl(4, lineValue(line), this.portIndex);
    await this.ctrl(0, 1, this.portIndex); // 받기 버퍼 비움
    this.line = { ...line };
    return b.actual;
  }

  // DTR·RTS: true 켬, false 끔
  async setModem({ dtr, rts }) {
    if (dtr != null) await this.ctrl(1, dtr ? 0x0101 : 0x0100, this.portIndex);
    if (rts != null) await this.ctrl(1, rts ? 0x0202 : 0x0200, this.portIndex);
  }

  // 받기: onData(payload, err, modem) — payload가 비어도 오류 표시가 있으면 부름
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
        const { payload, err, modem } = splitPackets(raw, this.packetSize);
        this.modem = modem;
        if (payload.length || err.errPackets) onData(payload, err, modem);
      }
    };
    loop();
  }
}
