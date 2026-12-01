// WBVF 키패드 (웹) — 갤럭시 폰 크롬에서 USB-RS232(FTDI) 케이블로 현대 WBVF 제어반에 접속
// 통신 규칙·키 보내기·LCD 해석·현장 기록은 안드로이드 앱 0.5.2와 같음
import { LcdParser, isIcon, levelMask, ICON_UP, ICON_DOWN, toHex } from "./lcd.js";
import { ScreenHistory } from "./history.js";
import { fileName, recordText, formatTime, clockParts } from "./record.js";
import { FtdiPort, FTDI_VENDOR_ID, chipName, chipModel } from "./ftdi.js";
import { KeySender, POLL_BYTES } from "./sender.js";

const APP_VERSION = "웹 1.0";
const LOG_MAX = 300;
const SAVE_LOG_MAX = 4000;
const NEW_SITE_GAP_MS = 10 * 60 * 1000; // 오래 끊겼다 다시 접속하면 새 현장
const SITE_KEEP_MS = 3 * 60 * 60 * 1000; // 3시간 안에 쓴 현장 이름은 미리 채움
const NO_REPLY_MS = 3000;

const $ = (id) => document.getElementById(id);
const app = $("app");
const usbOk = "usb" in navigator && window.isSecureContext;

// ---------------------------------------------------------------- 설정 (이 폰에만 저장)
const DEFAULTS = { baud: 115200, pollEnabled: true, pulseMode: true, pulseMs: 200, vibrate: true, oneRow: false, layout: "auto", showLog: false, lcdScale: 1, keyScale: 1 };

// 키 누름 확인: 누르는 순간 진동·초록 바탕(짧게 눌러도 이만큼은 보이게), 케이블로 나가면 둘레가 번쩍
const VIBE_PRESS = 40;
const VIBE_HOLD = 20; // 길게 눌러 계속 누름이 시작될 때
const VIBE_NOT_READY = [30, 60, 30];
const VIBE_FAIL = [60, 40, 60];
const MIN_DOWN_MS = 150;
const SENT_FLASH_MS = 250;
const FAIL_FLASH_MS = 600;
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 저장 못 해도 동작 */ }
}
const settings = { ...DEFAULTS, ...load("wbvf.settings", {}) };
const saveSettings = () => store("wbvf.settings", settings);

// ---------------------------------------------------------------- 상태
const parser = new LcdParser();
const history = new ScreenHistory();
let port = null;
let chip = "";
let state = "IDLE"; // IDLE, NO_DEVICE, CONNECTING, CONNECTED, ERROR, DEMO
let message = "";
let lastRxAt = 0;
let lastDisconnectAt = 0;
let tickTimer = 0;
let wakeLock = null;
let demo = null;
const logLines = [];
const saveLog = [];
let saveLogDropped = 0;

const sender = new KeySender((bytes, log, note) => {
  const p = port;
  if (!p) return;
  const keyCode = bytes[0] === 0x20 ? bytes[1] : 0; // 키 값이면 그 키, 뗌·접속 신호면 0
  if (note === "길게") buzz(VIBE_HOLD);
  p.write(bytes)
    .then(() => {
      if (keyCode) flashKey(keyCode, "sent", SENT_FLASH_MS);
      if (log) addLog("TX " + toHex(bytes) + (note ? ` (${note})` : ""));
    })
    .catch((e) => {
      addLog("TX 실패: " + (e.message || e.name));
      if (!keyCode) return;
      flashKey(keyCode, "fail", FAIL_FLASH_MS);
      buzz(VIBE_FAIL);
      toast("키를 보내지 못했습니다. 케이블을 확인하세요");
    });
}, settings);

function buzz(pattern) {
  if (settings.vibrate && navigator.vibrate) navigator.vibrate(pattern);
}

const keyEls = {};
for (const k of document.querySelectorAll(".key")) keyEls[k.dataset.code] = k;
const flashTimers = {};
function flashKey(code, cls, ms) {
  const el = keyEls[code];
  if (!el) return;
  el.classList.add(cls);
  clearTimeout(flashTimers[code + cls]);
  flashTimers[code + cls] = setTimeout(() => el.classList.remove(cls), ms);
}

// ---------------------------------------------------------------- 로그
function stamp() {
  const d = new Date();
  return d.toTimeString().slice(0, 8) + "." + String(d.getMilliseconds()).padStart(3, "0");
}
function addLog(line) {
  const s = stamp() + "  " + line;
  logLines.push(s);
  if (logLines.length > LOG_MAX) logLines.splice(0, logLines.length - LOG_MAX);
  saveLog.push(s);
  if (saveLog.length > SAVE_LOG_MAX) { saveLog.shift(); saveLogDropped++; }
  if (settings.showLog) scheduleLog();
}
let logPending = false;
function scheduleLog() {
  if (logPending) return;
  logPending = true;
  requestAnimationFrame(() => {
    logPending = false;
    const pre = $("logText");
    const atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
    pre.textContent = logLines.join("\n");
    if (atEnd) pre.scrollTop = pre.scrollHeight;
  });
}

// ---------------------------------------------------------------- LCD
const SVG = (inner) => `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">${inner}</svg>`;
function iconSvg(ch) {
  if (ch === ICON_UP) return SVG('<path d="M50 28L90 72H10Z"/>');
  if (ch === ICON_DOWN) return SVG('<path d="M10 28H90L50 72Z"/>');
  const m = levelMask(ch); // 착상 센서: 위 4·가운데 2·아래 1, 꺼진 자리는 흐리게
  return SVG([[30, 4], [50, 2], [70, 1]]
    .map(([y, bit]) => `<rect x="12" y="${y - 4}" width="76" height="8"${m & bit ? "" : ' opacity=".2"'}/>`).join(""));
}
const lcdEl = $("lcd");
const cells = [];
for (let i = 0; i < 80; i++) {
  const c = document.createElement("span");
  c.textContent = " ";
  lcdEl.append(c);
  cells.push({ el: c, ch: " " });
}
let lcdPending = false;
function renderLcd() {
  if (lcdPending) return;
  lcdPending = true;
  requestAnimationFrame(() => {
    lcdPending = false;
    const lines = parser.lines();
    lines.forEach((line, r) => {
      for (let col = 0; col < 20; col++) {
        const cell = cells[r * 20 + col];
        const ch = line[col] || " ";
        if (cell.ch === ch) continue;
        cell.ch = ch;
        cell.el.className = ch === "⓪" || ch === "⑤" ? "num" : "";
        if (isIcon(ch)) cell.el.innerHTML = iconSvg(ch);
        else cell.el.textContent = ch;
      }
    });
    $("lcdWrap").setAttribute("aria-label", "LCD: " + lines.map((l) => l.trimEnd()).join(" / "));
  });
}
function sizeLcd() {
  const wrap = $("lcdWrap");
  const inner = wrap.clientWidth - 28;
  const cw = Math.max(4, (inner / 20) * settings.lcdScale);
  const fs = cw / 0.72;
  lcdEl.style.setProperty("--cw", cw + "px");
  lcdEl.style.setProperty("--fs", fs + "px");
  lcdEl.style.setProperty("--rh", fs * 1.3 + "px");
}
new ResizeObserver(sizeLcd).observe($("lcdWrap"));

// LCD 위 시계: 폰 시간으로 1초마다 (초가 바뀌는 순간에 맞춰)
function tickClock() {
  const now = Date.now();
  const c = clockParts(now);
  $("clockDate").textContent = c.date;
  $("clockTime").textContent = c.time;
  setTimeout(tickClock, 1000 - (now % 1000) + 5);
}
tickClock();

function onData(bytes) {
  if (parser.feed(bytes)) {
    renderLcd();
    if (!demo) history.record(Date.now(), parser.lines());
  }
  lastRxAt = Date.now();
  if (!demo) addLog("RX " + toHex(bytes));
}

// LCD를 길게 눌렀다 떼면 화면을 시간과 함께 복사
let lcdDownAt = 0;
let lcdTimer = 0;
$("lcdWrap").addEventListener("pointerdown", () => {
  lcdDownAt = performance.now();
  clearTimeout(lcdTimer);
  lcdTimer = setTimeout(() => $("lcdWrap").classList.add("copying"), 500);
});
$("lcdWrap").addEventListener("pointerup", async () => {
  clearTimeout(lcdTimer);
  $("lcdWrap").classList.remove("copying");
  if (!lcdDownAt || performance.now() - lcdDownAt < 500) return;
  lcdDownAt = 0;
  const t = formatTime("yyyy-MM-dd HH:mm:ss", Date.now());
  const text = `[${t}]\n` + parser.lines().map((l) => l.trimEnd()).join("\n");
  try { await navigator.clipboard.writeText(text); toast("LCD 화면을 복사했습니다"); }
  catch (e) { toast("복사하지 못했습니다"); }
});
for (const ev of ["pointercancel", "pointerleave"]) {
  $("lcdWrap").addEventListener(ev, () => { clearTimeout(lcdTimer); lcdDownAt = 0; $("lcdWrap").classList.remove("copying"); });
}
$("lcdWrap").addEventListener("contextmenu", (e) => e.preventDefault());

// ---------------------------------------------------------------- 상태 표시
function renderStatus() {
  const connected = state === "CONNECTED";
  const noReply = connected && (lastRxAt === 0 || Date.now() - lastRxAt > NO_REPLY_MS);
  const map = {
    CONNECTED: [noReply ? "--warn" : "--good", "연결됨"],
    CONNECTING: ["--warn", "접속 중"],
    NO_DEVICE: ["--idle", "케이블 없음"],
    ERROR: ["--bad", "연결 끊김"],
    DEMO: ["--warn", "체험 중"],
    IDLE: ["--idle", "연결 안 됨"],
  };
  const [color, title] = map[state];
  $("dot").style.background = `var(${color})`;
  $("stTitle").textContent = title;
  // 좁은 화면(접은 폴드)에서도 다 보이게 칩·속도는 둘째 줄에
  $("stDetail").textContent = noReply ? "제어반 응답 없음 · 통신속도와 케이블을 확인하세요"
    : connected && !message ? `${chip} · ${settings.baud} bps` : message;
  $("btnConnect").textContent = connected || state === "CONNECTING" ? "해제" : state === "DEMO" ? "체험 끝" : "접속";
  lcdEl.classList.toggle("on", connected || state === "DEMO");
  for (const k of document.querySelectorAll(".key")) {
    // disabled 대신 흐리게만: 접속 전에 눌러도 왜 안 되는지 알려 주려고
    k.classList.toggle("off", !connected);
    k.setAttribute("aria-disabled", String(!connected));
  }
  $("btnDemo").hidden = connected || state === "CONNECTING";
}
function setState(s, msg = "") {
  state = s;
  message = msg;
  renderStatus();
}
setInterval(() => { if (state === "CONNECTED") renderStatus(); }, 1000);

// ---------------------------------------------------------------- 접속
async function connect(fromButton) {
  if (port || state === "CONNECTING") return;
  stopDemo();
  if (!usbOk) {
    setState("ERROR", "이 브라우저는 USB 접속을 지원하지 않습니다. 갤럭시 폰의 크롬에서 여세요");
    return;
  }
  let device = (await navigator.usb.getDevices()).find((d) => d.vendorId === FTDI_VENDOR_ID);
  if (!device && fromButton) {
    try {
      device = await navigator.usb.requestDevice({ filters: [{ vendorId: FTDI_VENDOR_ID }] });
    } catch (e) {
      setState("NO_DEVICE", e.name === "NotFoundError" ? "케이블을 고르지 않았습니다. 꽂혀 있는지 보고 다시 '접속'을 누르세요" : "케이블을 찾지 못했습니다: " + e.message);
      return;
    }
  }
  if (!device) {
    setState("NO_DEVICE", "USB-RS232 케이블을 꽂고 '접속'을 누르세요");
    return;
  }

  setState("CONNECTING", "케이블 설정 중");
  const p = new FtdiPort(device);
  try {
    await p.open(settings.baud);
  } catch (e) {
    try { await p.close(); } catch (e2) { /* 무시 */ }
    const busy = e.name === "NetworkError" || e.name === "InvalidStateError" || /claim/i.test(e.message);
    setState("ERROR", busy
      ? "다른 앱(키패드 앱 등)이 케이블을 쓰고 있습니다. 그 앱을 끄고 케이블을 다시 꽂은 뒤 '접속'을 누르세요"
      : e.name === "SecurityError" ? "USB 사용을 허용해야 접속할 수 있습니다" : "접속 실패: " + (e.message || e.name));
    return;
  }

  // 새로 접속할 때마다 LCD를 비움 (이전 현장 글자가 남지 않게)
  parser.clear();
  renderLcd();
  const now = Date.now();
  if (lastDisconnectAt && now - lastDisconnectAt > NEW_SITE_GAP_MS) resetRecord();
  else history.cut(now);

  port = p;
  chip = chipName(device);
  lastRxAt = 0;
  setState("CONNECTED");
  addLog(`접속: ${[chip, chipModel(device)].filter(Boolean).join(" ")}, ${settings.baud} bps, 8N1`);
  p.start(onData, () => disconnect("ERROR", "통신이 끊겼습니다. 케이블을 확인하세요"));
  sender.reset(performance.now());
  clearInterval(tickTimer);
  tickTimer = setInterval(() => sender.tick(performance.now()), 10);
  keepAwake(true);
}

async function disconnect(next = "IDLE", msg = "") {
  const p = port;
  if (!p) { setState(next, msg); return; }
  port = null;
  p.reading = false; // 케이블이 빠질 때 받기 오류로 한 번 더 끊김 처리하지 않게
  clearInterval(tickTimer);
  // 제어반이 키를 눌린 상태로 알고 있으면 뗌 신호를 먼저
  if (sender.keyOnBoard) {
    try { await p.write(POLL_BYTES); addLog("TX 00 31 (접속 해제 전 뗌)"); } catch (e) { /* 케이블이 이미 빠짐 */ }
  }
  sender.reset(performance.now());
  releaseKeys();
  await p.close();
  addLog("접속 해제" + (msg ? ` (${msg})` : ""));
  lastDisconnectAt = Date.now();
  history.cut(lastDisconnectAt);
  keepAwake(false);
  setState(next, msg);
}

if (usbOk) {
  navigator.usb.addEventListener("connect", (e) => {
    if (!port && e.device.vendorId === FTDI_VENDOR_ID) connect(false);
  });
  navigator.usb.addEventListener("disconnect", (e) => {
    if (port && e.device === port.device) disconnect("NO_DEVICE", "케이블이 분리되었습니다");
  });
}

$("btnConnect").addEventListener("click", () => {
  if (state === "DEMO") { stopDemo(); setState("IDLE"); return; }
  if (port) disconnect();
  else if (state !== "CONNECTING") connect(true);
});

// 화면 꺼짐 방지 (접속 중·체험 중)
async function keepAwake(on) {
  try {
    if (on && !wakeLock && "wakeLock" in navigator && document.visibilityState === "visible") {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      const w = wakeLock;
      wakeLock = null;
      await w.release();
    }
  } catch (e) { /* 지원 안 하면 그냥 둠 */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && (port || demo)) keepAwake(true);
});

// ---------------------------------------------------------------- 키
function releaseKeys() {
  for (const k of document.querySelectorAll(".key")) k.classList.remove("down", "sent", "fail");
}
for (const key of document.querySelectorAll(".key")) {
  const code = Number(key.dataset.code);
  let pressed = false;
  let downAt = 0;
  let offTimer = 0;
  const up = () => {
    if (!pressed) return;
    pressed = false;
    sender.keyUp(code);
    // 짧게 톡 눌러도 초록 바탕이 눈에 보이게 MIN_DOWN_MS 는 남김
    const left = MIN_DOWN_MS - (performance.now() - downAt);
    offTimer = setTimeout(() => key.classList.remove("down"), Math.max(0, left));
  };
  key.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    if (!port) {
      buzz(VIBE_NOT_READY);
      toast(state === "DEMO" ? "체험 중에는 키가 동작하지 않습니다" : "케이블을 접속한 뒤 누르세요");
      return;
    }
    try { key.setPointerCapture(e.pointerId); } catch (e2) { /* 무시 */ }
    pressed = true;
    downAt = performance.now();
    clearTimeout(offTimer);
    key.classList.add("down");
    buzz(VIBE_PRESS);
    sender.keyDown(code, downAt);
  });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) key.addEventListener(ev, up);
  key.addEventListener("contextmenu", (e) => e.preventDefault());
}

// ---------------------------------------------------------------- 배치 (접은·펼친 폴드, 가로)
function applyLayout() {
  const w = innerWidth;
  const h = innerHeight;
  // 실제로 보이는 높이에 맞춤(브라우저 아래 도구줄·내비게이션 바에 키가 가려지지 않게)
  const vv = window.visualViewport;
  app.style.setProperty("--app-h", Math.round(vv && vv.scale === 1 ? Math.min(vv.height, h) : h) + "px");
  const wide = w > h;
  const tall = !wide && (settings.layout === "tall" || (settings.layout === "auto" && h > w * 1.5));
  app.dataset.layout = tall ? "tall" : wide && !settings.oneRow ? "wide" : "square";
  app.dataset.keys = settings.oneRow ? "row" : "grid";
  const ks = Number(settings.keyScale);
  app.style.setProperty("--key-scale", String(ks >= 0.6 && ks <= 1.6 ? ks : 1));
  app.dataset.log = settings.showLog ? "on" : "off";
  $("hint").hidden = settings.showLog;
  $("logBox").hidden = !settings.showLog;
  if (settings.showLog) scheduleLog();
  sizeLcd();
}
addEventListener("resize", applyLayout);
if (window.visualViewport) visualViewport.addEventListener("resize", applyLayout);

// ---------------------------------------------------------------- 설정 창
const dlgSettings = $("dlgSettings");
function fillSettings() {
  $("setBaud").value = String(settings.baud);
  $("setPoll").checked = settings.pollEnabled;
  $("setPulse").checked = settings.pulseMode;
  $("setPulseMs").value = String(settings.pulseMs);
  $("setPulseMs").disabled = !settings.pulseMode;
  $("setVibe").checked = settings.vibrate;
  $("pulseLabel").textContent = `키 누름 시간 ${settings.pulseMs} ms (기본 ${DEFAULTS.pulseMs})`;
  $("setOneRow").checked = settings.oneRow;
  for (const r of document.querySelectorAll('input[name="layout"]')) r.checked = r.value === settings.layout;
  $("setLog").checked = settings.showLog;
  $("setScale").value = String(Math.round(settings.lcdScale * 100));
  $("scaleLabel").textContent = `LCD 글자 크기 ${Math.round(settings.lcdScale * 100)}%`;
  $("setKeyScale").value = String(Math.round(settings.keyScale * 100));
  $("keyScaleLabel").textContent = `키 높이 ${Math.round(settings.keyScale * 100)}% (기본 100%)`;
  $("aboutText").textContent =
    `버전 ${APP_VERSION} (안드로이드 앱 0.5.2와 같은 기능)\n` +
    "케이블 칩은 FTDI만 됩니다. 크롬에서만 동작합니다.\n" +
    "'한 번 누르면 한 칸'을 끄면 기존 앱 방식입니다 (한 번에 여러 칸 넘어갈 수 있음).\n" +
    "접속 직후 화면 일부가 비어 있으면 ESC를 한 번 누르세요.";
}
$("btnSettings").addEventListener("click", () => { fillSettings(); dlgSettings.showModal(); });
$("btnSettingsClose").addEventListener("click", () => dlgSettings.close());
$("formSettings").addEventListener("submit", (e) => e.preventDefault());
$("formSettings").addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "setPoll") settings.pollEnabled = t.checked;
  if (t.id === "setPulse") settings.pulseMode = t.checked;
  if (t.id === "setPulseMs") settings.pulseMs = Number(t.value);
  if (t.id === "setVibe") settings.vibrate = t.checked;
  if (t.id === "setOneRow") settings.oneRow = t.checked;
  if (t.name === "layout") settings.layout = t.value;
  if (t.id === "setLog") settings.showLog = t.checked;
  if (t.id === "setScale") settings.lcdScale = Number(t.value) / 100;
  if (t.id === "setKeyScale") settings.keyScale = Number(t.value) / 100;
  if (t.id === "setBaud") {
    settings.baud = Number(t.value);
    if (port) disconnect().then(() => connect(false)); // 바꾼 속도로 다시 접속
  }
  saveSettings();
  fillSettings();
  applyLayout();
  renderStatus();
});
$("btnClearLcd").addEventListener("click", () => { parser.clear(); renderLcd(); toast("LCD 화면을 지웠습니다"); });
$("btnLogCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(logLines.join("\n")); toast("로그를 복사했습니다"); } catch (e) { toast("복사하지 못했습니다"); }
});
$("btnLogClear").addEventListener("click", () => { logLines.length = 0; scheduleLog(); });

// ---------------------------------------------------------------- 현장 기록 저장
const dlgSave = $("dlgSave");
function resetRecord() {
  history.reset();
  saveLog.length = 0;
  saveLogDropped = 0;
}
$("btnSave").addEventListener("click", () => {
  const snap = history.snapshot(Date.now());
  $("saveSummary").textContent = snap.entries.length === 0
    ? "아직 기록된 화면이 없습니다. 지금 LCD 화면만 저장됩니다."
    : `${formatTime("HH:mm:ss", snap.entries[0].timeMs)} 부터 본 화면 ${snap.entries.length}개와 지금 LCD 화면이 저장됩니다.`;
  const last = load("wbvf.lastSite", null);
  $("saveSite").value = last && Date.now() - last.at < SITE_KEEP_MS ? last.site : "";
  $("saveLog").checked = settings.showLog;
  $("btnShare").hidden = !(navigator.canShare && navigator.canShare({ files: [new File(["x"], "x.txt", { type: "text/plain" })] }));
  dlgSave.showModal();
});
$("btnSaveCancel").addEventListener("click", () => dlgSave.close());
$("formSave").addEventListener("submit", (e) => e.preventDefault());

function buildRecord() {
  const site = $("saveSite").value.trim();
  store("wbvf.lastSite", { site, at: Date.now() });
  const now = Date.now();
  const text = recordText({
    site,
    savedAt: now,
    connection: state === "CONNECTED" ? `${chip} · ${settings.baud} bps · 8N1` : `연결 안 됨 (설정 ${settings.baud} bps)`,
    appVersion: APP_VERSION,
    current: parser.lines(),
    history: history.snapshot(now),
    log: $("saveLog").checked ? saveLog.slice() : null,
    logDropped: saveLogDropped,
  });
  return { name: fileName(site, now), text };
}
$("btnDownload").addEventListener("click", () => {
  const { name, text } = buildRecord();
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  resetRecord();
  dlgSave.close();
  toast(`다운로드 폴더에 저장했습니다: ${name}`);
});
$("btnShare").addEventListener("click", async () => {
  const { name, text } = buildRecord();
  try {
    await navigator.share({ files: [new File([text], name, { type: "text/plain" })], title: name });
    resetRecord();
    dlgSave.close();
    toast("보냈습니다");
  } catch (e) {
    if (e.name !== "AbortError") toast("보내지 못했습니다: " + (e.message || e.name));
  }
});

// ---------------------------------------------------------------- 체험: 현장 기록 재생
async function startDemo() {
  if (port) { toast("접속 중에는 체험할 수 없습니다"); return; }
  stopDemo();
  dlgSettings.close();
  const { DEMO } = await import("./demo.js");
  parser.clear();
  renderLcd();
  demo = { i: 0, timer: 0 };
  setState("DEMO", "2026-11-29 현장 기록 재생 · 키는 케이블 연결 후 동작");
  keepAwake(true);
  const step = () => {
    if (!demo) return;
    const hex = DEMO[demo.i][1];
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    onData(bytes);
    demo.i = (demo.i + 1) % DEMO.length;
    if (demo.i === 0) parser.clear();
    demo.timer = setTimeout(step, Math.max(DEMO[demo.i][0], 1));
  };
  step();
}
function stopDemo() {
  if (!demo) return;
  clearTimeout(demo.timer);
  demo = null;
  parser.clear();
  renderLcd();
  keepAwake(false);
}
$("btnDemo").addEventListener("click", startDemo);
$("btnDemo2").addEventListener("click", startDemo);

// ---------------------------------------------------------------- 알림
let toastTimer = 0;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

// ---------------------------------------------------------------- 시작
applyLayout();
renderLcd();
if (!usbOk) {
  $("hintText").innerHTML = '<span class="warn">이 브라우저는 USB 접속을 지원하지 않습니다.<br>갤럭시 폰의 크롬에서 여세요.</span>';
  setState("IDLE", "크롬에서 열어야 케이블로 접속할 수 있습니다");
} else {
  setState("IDLE", "");
  connect(false); // 전에 허용한 케이블이 꽂혀 있으면 바로 접속
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
// 시험용 (개발자 도구)
window.__wbvf = { parser, history, settings, startDemo, stopDemo, onData, get state() { return state; } };
