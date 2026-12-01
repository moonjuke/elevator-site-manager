// 현장 기록용: 메뉴를 움직이며 본 LCD 화면을 순서대로 모음 (앱 ScreenHistory.kt와 같은 규칙)
//  잠깐 그려지는 중간 화면은 빼고 STABLE_MS 넘게 그대로인 화면만 남김.
//  새 화면인지는 아래 두 줄(메뉴·값)로 판단하고, 윗 두 줄(운행 상태)은 그 시점 것을 함께 담음.

export const STABLE_MS = 200;
export const MAX_ENTRIES = 2000;

const keyOf = (lines) => lines.slice(2).join("\n");

export class ScreenHistory {
  constructor(stableMs = STABLE_MS, maxEntries = MAX_ENTRIES) {
    this.stableMs = stableMs;
    this.maxEntries = maxEntries;
    this.reset();
  }

  // LCD 글자가 바뀔 때마다
  record(now, lines) {
    if (this.pending && keyOf(this.pending) === keyOf(lines)) {
      this.pending = lines; // 윗줄만 바뀜: 같은 화면, 최신 윗줄만 반영
      return;
    }
    this.commitIfStable(now);
    this.pending = lines;
    this.pendingSince = now;
  }

  snapshot(now) {
    this.commitIfStable(now);
    return { entries: this.entries.slice(), dropped: this.dropped };
  }

  // 접속이 끊기거나 새로 접속할 때: 그리던 중인 화면은 버림
  cut(now) {
    this.commitIfStable(now);
    this.pending = null;
  }

  // 저장한 뒤 또는 새 현장
  reset() {
    this.entries = [];
    this.pending = null;
    this.pendingSince = 0;
    this.lastKey = null;
    this.dropped = 0;
  }

  commitIfStable(now) {
    const p = this.pending;
    if (!p || now - this.pendingSince < this.stableMs) return;
    const key = keyOf(p);
    if (key.trim() !== "" && key !== this.lastKey) {
      this.entries.push({ timeMs: this.pendingSince, lines: p });
      this.lastKey = key;
      while (this.entries.length > this.maxEntries) {
        this.entries.shift();
        this.dropped++;
      }
    }
    this.pending = null;
  }
}
