// 키·뗌·접속 신호를 한 곳에서 순서대로 보냄 (앱 SerialManager 전송 루프와 같은 규칙)
//  IDLE : 새 터치가 있으면 PULSE, 길게 누르고 있으면 HOLD, 아니면 1초마다 접속 신호 00 31
//  PULSE: 누름 시간(기본 200ms)이 지나면 00 31 → GAP   (한 번 누름 = 정확히 한 칸)
//  HOLD : 0.12초마다 키 값 재전송, 손가락을 떼면 바로 00 31 → GAP
//  GAP  : 0.12초 쉬고 IDLE (제어반이 '뗌'을 확실히 보게)
// 키 보내는 방식(settings.keyMode): panel = 제어반 방식 20 xx, 뗌·접속 신호 00 31 (기본)
//                                  byte  = 한 바이트 xx, 뗌·접속 신호 00 (도어 보드 시험용)

// 키 값은 비트라 두 키를 함께 누르면 더한 값 (ESC+ENT = 09, ▲+ENT = 0A)
export const KEY = { ESC: 0x01, UP: 0x02, DOWN: 0x04, ENT: 0x08, ESC_ENT: 0x09, UP_ENT: 0x0A };
export const POLL_BYTES = Uint8Array.from([0x00, 0x31]);
export const GAP_MS = 120;
export const LONG_PRESS_MS = 600;
export const HOLD_RESEND_MS = 120;
export const MAX_HOLD_MS = 30000;
export const POLL_MS = 1000;
export const MAX_PENDING_TAPS = 2;

export const BYTE_RELEASE = Uint8Array.from([0x00]);
export const keyBytes = (code, mode) => (mode === "byte" ? Uint8Array.from([code]) : Uint8Array.from([0x20, code]));
export const releaseBytes = (mode) => (mode === "byte" ? BYTE_RELEASE : POLL_BYTES);

export class KeySender {
  // send(bytes, log, note, code), settings: { pulseMode, pulseMs, pollEnabled, keyMode } (바뀌면 바로 반영)
  // code: 보낸 키 값 (뗌·접속 신호면 0)
  constructor(send, settings) {
    this.send = send;
    this.settings = settings;
    this.reset(0);
  }

  reset(now) {
    this.phase = "IDLE";
    this.phaseEnd = 0;
    this.lastTx = now;
    this.activeKey = 0;
    this.holdStart = 0;
    this.holdNext = 0;
    this.pending = [];
    this.fingerKey = 0;
    this.fingerSince = 0;
    this.keyOnBoard = false;
  }

  keyDown(code, now) {
    if (this.pending.length < MAX_PENDING_TAPS) this.pending.push(code);
    this.fingerKey = code;
    this.fingerSince = now;
  }

  keyUp(code) {
    if (this.fingerKey === code) this.fingerKey = 0;
  }

  release(now, note) {
    this.send(releaseBytes(this.settings.keyMode), true, note, 0);
    this.keyOnBoard = false;
    this.lastTx = now;
    this.phase = "GAP";
    this.phaseEnd = now + GAP_MS;
  }

  tick(now) {
    const s = this.settings;
    switch (this.phase) {
      case "PULSE":
        if (now >= this.phaseEnd) this.release(now, "뗌");
        break;
      case "HOLD":
        if (this.fingerKey !== this.activeKey || now - this.holdStart > MAX_HOLD_MS) {
          this.release(now, this.fingerKey === this.activeKey ? "자동 뗌" : "뗌");
        } else if (now >= this.holdNext) {
          this.send(keyBytes(this.activeKey, s.keyMode), false, "", this.activeKey);
          this.lastTx = now;
          this.holdNext = now + HOLD_RESEND_MS;
        }
        break;
      case "GAP":
        if (now >= this.phaseEnd) this.phase = "IDLE";
        break;
      default: {
        const tap = this.pending.shift() || 0;
        const longPress = !tap && s.pulseMode && this.activeKey !== 0 &&
          this.fingerKey === this.activeKey && now - this.fingerSince >= LONG_PRESS_MS;
        if (tap) {
          this.activeKey = tap;
          this.send(keyBytes(tap, s.keyMode), true, "", tap);
          this.lastTx = now;
          if (s.pulseMode) {
            this.keyOnBoard = true;
            this.phase = "PULSE";
            this.phaseEnd = now + s.pulseMs;
          } else {
            this.phase = "GAP"; // 기존 앱 방식: 다음 접속 신호가 뗌 역할
            this.phaseEnd = now + GAP_MS;
          }
        } else if (longPress) {
          this.send(keyBytes(this.activeKey, s.keyMode), true, "길게", this.activeKey);
          this.keyOnBoard = true;
          this.lastTx = now;
          this.phase = "HOLD";
          this.holdStart = now;
          this.holdNext = now + HOLD_RESEND_MS;
        } else if (s.pollEnabled && now - this.lastTx >= POLL_MS) {
          this.send(releaseBytes(s.keyMode), false, "", 0);
          this.lastTx = now;
        }
      }
    }
  }
}
