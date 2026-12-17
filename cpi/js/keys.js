// 키 → 보낼 바이트 (PC 프로그램의 키 처리와 같음)
//   Enter(엔터·키패드 엔터) → CR(0D) 하나
//   Backspace              → BS(08)
//   그 밖에 글자가 있는 키   → 그 글자를 UTF-8로 (ESC 키는 1B)
//   글자가 없는 키(화살표 등) → 안 보냄
// PC 프로그램은 누르는 즉시 한 글자씩 보내고, 화면에 직접 쓰지 않음(보드가 돌려 보내는 글자가 보임)
export const CR = 0x0d;
export const BS = 0x08;
export const ESC = 0x1b;

const enc = new TextEncoder();
export const textBytes = (s) => enc.encode(s);

export function keyBytes(key) {
  if (key === "Enter") return Uint8Array.of(CR);
  if (key === "Backspace") return Uint8Array.of(BS);
  if (key === "Escape") return Uint8Array.of(ESC);
  if (key === "Tab") return Uint8Array.of(0x09);
  if (typeof key === "string" && [...key].length === 1) return enc.encode(key);
  return null;
}

// 폰 자판(입력 칸)의 바뀐 값을 보낼 바이트로: 지운 만큼 BS, 새로 생긴 글자는 그대로
// (자판이 낱말을 통째로 바꿔도 같은 규칙: 앞에서부터 같은 부분만 남기고 나머지를 지웠다 다시 씀)
export function inputDiff(before, after) {
  const a = Array.from(before), b = Array.from(after);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  const back = a.length - same;
  const add = b.slice(same).join("");
  const addBytes = enc.encode(add);
  const out = new Uint8Array(back + addBytes.length);
  out.fill(BS, 0, back);
  out.set(addBytes, back);
  return out;
}

// 보내기 줄: 글자를 하나씩 gapMs 간격으로 보냄 (사람이 치는 것처럼). gapMs 0이면 한 번에
export function splitForSend(bytes, gapMs) {
  if (!gapMs) return [bytes];
  // UTF-8 한 글자(여러 바이트)는 쪼개지 않음
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    const b = bytes[i];
    const n = b < 0x80 ? 1 : b >= 0xf0 ? 4 : b >= 0xe0 ? 3 : b >= 0xc0 ? 2 : 1;
    out.push(bytes.slice(i, i + n));
    i += n;
  }
  return out;
}

// 순서 지키며 보내는 줄 (간격 포함). write(bytes)는 Promise
export class SendQueue {
  constructor(write, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    this.write = write;
    this.sleep = sleep;
    this.chain = Promise.resolve();
    this.pending = 0;
  }

  send(bytes, gapMs = 0) {
    const parts = splitForSend(bytes, gapMs);
    this.pending++;
    const job = this.chain.then(async () => {
      for (let i = 0; i < parts.length; i++) {
        if (i && gapMs) await this.sleep(gapMs);
        await this.write(parts[i]);
      }
    }).finally(() => { this.pending--; });
    this.chain = job.catch(() => {});
    return job;
  }
}
