// ACD TOOL: SVT 화면 + 키패드
//  - 체험: 가짜 보드(demo.js)가 키에 답함
//  - 케이블: FTDI(WebUSB)로 키 바이트를 보내고, 받은 바이트를 화면(screen.js)에 그림
import { KEYS, FUNCS, funcLabel, DEFAULT_BYTES, encodeKey, parseBytes, toHex } from "./keys.js";
import { Screen } from "./screen.js";
import { FakeBoard } from "./demo.js";
import { AcdPort, DEFAULT_LINE, lineName, parseFormat } from "../../acd-log/js/serial.js";
import { FTDI_VENDOR_ID, chipName, chipModel } from "../../wbvf/js/ftdi.js";

const VERSION = "0.4.0";
const $ = (id) => document.getElementById(id);
const STORE = "acd-tool-settings";

// ---------- 설정 ----------
function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(STORE) || "{}"); } catch (e) { /* 처음 */ }
  return { line: { ...DEFAULT_LINE, ...(s.line || {}) }, cols: s.cols || 16, bytes: s.bytes || {} };
}
let settings = loadSettings();
const saveSettings = () => localStorage.setItem(STORE, JSON.stringify(settings));

// ---------- 화면 ----------
let screen = new Screen(2, settings.cols);
const lcd = $("lcd");
function buildLcd() {
  lcd.style.setProperty("--cols", settings.cols);
  document.documentElement.style.setProperty("--cols", settings.cols);
  lcd.innerHTML = "";
  for (let r = 0; r < 2; r++) {
    const row = document.createElement("div");
    row.className = "row";
    for (let c = 0; c < settings.cols; c++) row.appendChild(document.createElement("span"));
    lcd.appendChild(row);
  }
}
function render() {
  const lines = screen.lines();
  lcd.querySelectorAll(".row").forEach((row, r) => {
    [...row.children].forEach((cell, c) => {
      const ch = lines[r][c] ?? " ";
      if (cell.textContent !== ch) cell.textContent = ch;
      cell.classList.toggle("cur", mode === "cable" && r === screen.row && c === screen.col);
    });
  });
  lcd.setAttribute("aria-label", "SVT 화면: " + lines.join(" / "));
}

// ---------- 바이트 기록 ----------
const logEl = $("log");
const MAX_LOG = 200;
function log(kind, text) {
  const line = document.createElement("div");
  line.className = kind;
  const t = new Date();
  const hh = String(t.getHours()).padStart(2, "0"), mm = String(t.getMinutes()).padStart(2, "0"), ss = String(t.getSeconds()).padStart(2, "0");
  line.textContent = `${hh}:${mm}:${ss} ${kind === "tx" ? "→" : kind === "rx" ? "←" : "·"} ${text}`;
  logEl.appendChild(line);
  while (logEl.childElementCount > MAX_LOG) logEl.firstChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
}

// ---------- 상태 ----------
let mode = "demo"; // demo | cable
let board = null;
let port = null;
let shift = false;
function status(title, sub, dot) {
  $("stTitle").textContent = title;
  $("stSub").textContent = sub;
  $("dot").className = "dot " + dot;
}

function startDemo() {
  mode = "demo";
  board = new FakeBoard(settings.cols);
  screen = new Screen(2, settings.cols);
  buildLcd();
  screen.feed(board.start());
  render();
  status("체험 화면", "가짜 보드. 통신 규격 확인 전", "demo");
  $("btnConnect").textContent = "케이블 연결";
}

// ---------- 키 ----------
async function press(id, { forceShift = false } = {}) {
  if (navigator.vibrate) navigator.vibrate(12);
  if (id === "SHIFT") {
    shift = !shift;
    showShift();
    const { bytes } = encodeKey("SHIFT", { overrides: settings.bytes });
    if (mode === "cable" && bytes.length) await send("SHIFT", bytes);
    return;
  }
  const useShift = shift || forceShift;
  const { func, bytes } = encodeKey(id, { shift: useShift, overrides: settings.bytes });
  // SHIFT 바이트를 이미 보냈다면 이번엔 키 바이트만
  const own = encodeKey("SHIFT", { overrides: settings.bytes }).bytes;
  const out = useShift && shift && own.length && mode === "cable" && !(settings.bytes[func] || DEFAULT_BYTES[func]) ? bytes.slice(own.length) : bytes;
  shift = false;
  showShift();
  const label = funcLabel(func);
  if (mode === "demo") {
    log("tx", `${label}  ${out.length ? toHex(out) : "(보낼 값 없음)"}  [체험]`);
    const scr = board.press(func);
    if (scr) setTimeout(() => { screen.feed(scr); render(); }, 60); // 보드가 답하는 느낌으로 조금 늦게
    return;
  }
  if (!out.length) { log("info", `${label}: 보낼 바이트가 정해지지 않았습니다 (설정에서 정하세요)`); return; }
  await send(label, out);
}

// 실물 SVT처럼: 보드가 답하지 않으면 "No Response, / press MODULE"
let lastRx = 0;
let waitTimer = null;
const RESPONSE_MS = 1500;
function noResponse() {
  screen.feed(Uint8Array.from("\x1b[2J\x1b[1;1HNo Response,\x1b[2;1Hpress MODULE", (c) => c.charCodeAt(0)));
  render();
}

async function send(label, bytes) {
  try {
    const sentAt = performance.now();
    await port.write(bytes);
    log("tx", `${label}  ${toHex(bytes)}`);
    clearTimeout(waitTimer);
    waitTimer = setTimeout(() => { if (mode === "cable" && lastRx < sentAt) noResponse(); }, RESPONSE_MS);
  } catch (e) {
    log("info", `${label} 보내기 실패: ${e.message || e}`);
  }
}

function showShift() {
  $("keys").classList.toggle("shifted", shift);
  document.querySelector('.key[data-id="SHIFT"]').classList.toggle("latched", shift);
}

function buildKeys() {
  const wrap = $("keys");
  for (const k of KEYS) {
    const b = document.createElement("button");
    b.className = "key" + (k.kind ? " " + k.kind : "");
    b.dataset.id = k.id;
    const top = document.createElement("b");
    top.textContent = k.label;
    b.appendChild(top);
    if (k.mark) {
      const mk = document.createElement("u");
      mk.textContent = k.mark;
      b.appendChild(mk);
    }
    if (k.shift) {
      const sub = document.createElement("i");
      const t = document.createElement("span");
      t.textContent = k.shift.label;
      sub.appendChild(t);
      if (k.hex) {
        const h = document.createElement("em");
        h.textContent = k.hex;
        sub.appendChild(h);
      }
      b.appendChild(sub);
    }
    b.setAttribute("aria-label", k.id === "SHIFT" ? "SHIFT" : k.label + (k.shift && k.shift.label ? `, SHIFT ${k.shift.label}` : ""));
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.classList.add("down"); press(k.id); });
    const up = () => b.classList.remove("down");
    b.addEventListener("pointerup", up);
    b.addEventListener("pointerleave", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(k.id); } });
    wrap.appendChild(b);
  }
}

// PC 키보드로도 (시험용): 숫자, M F S, → = GO ON, ← = GO BACK, Enter = ENTER, Esc/Backspace = CLEAR, Shift
const KEYBOARD = { m: "MODULE", f: "FUNCTION", s: "SET", ArrowRight: "GO_ON", ArrowLeft: "GO_ON*", Enter: "CLEAR*", Escape: "CLEAR", Backspace: "CLEAR", Shift: "SHIFT" };
document.addEventListener("keydown", (e) => {
  if (document.querySelector("dialog[open]") || e.repeat) return;
  const m = /^\d$/.test(e.key) ? e.key : KEYBOARD[e.key] || KEYBOARD[e.key.toLowerCase?.()];
  if (!m) return;
  e.preventDefault();
  const id = m.replace("*", "");
  const b = document.querySelector(`.key[data-id="${id}"]`);
  b.classList.add("down"); setTimeout(() => b.classList.remove("down"), 120);
  press(id, { forceShift: m.endsWith("*") });
});

// ---------- 케이블 ----------
async function connect() {
  if (mode === "cable") { await disconnect("연결을 끊었습니다"); return; }
  if (!navigator.usb) { log("info", "이 브라우저는 USB 케이블을 못 씁니다. 안드로이드 크롬에서 여세요"); return; }
  let device;
  try {
    const known = (await navigator.usb.getDevices()).filter((d) => d.vendorId === FTDI_VENDOR_ID);
    device = known[0] || await navigator.usb.requestDevice({ filters: [{ vendorId: FTDI_VENDOR_ID }] });
  } catch (e) { log("info", "케이블을 고르지 않았습니다"); return; }
  try {
    const p = new AcdPort(device);
    await p.open(settings.line);
    port = p;
    mode = "cable";
    screen = new Screen(2, settings.cols);
    buildLcd(); render();
    const name = `${chipName(device)} ${chipModel(device)}`.trim();
    status("케이블 연결됨", `${name} · ${lineName(settings.line)} · 화면 형식 추정`, "on");
    noResponse();
    $("btnConnect").textContent = "끊기";
    log("info", `연결: ${name}, ${lineName(settings.line)}`);
    port.start((data, err) => {
      if (data.length) { lastRx = performance.now(); log("rx", toHex(data)); if (screen.feed(data)) render(); }
      if (err && err.errPackets) log("info", `수신 오류 표시 ${err.errPackets}회 (속도·형식이 다를 수 있음)`);
    }, () => disconnect("통신이 끊겼습니다. 케이블을 확인하세요"));
  } catch (e) {
    log("info", `연결 실패: ${e.message || e}`);
    try { await device.close(); } catch (e2) { /* 무시 */ }
    status("연결 실패", e.message || String(e), "bad");
  }
}
async function disconnect(msg) {
  const p = port; port = null;
  if (p) { try { await p.close(); } catch (e) { /* 이미 빠짐 */ } }
  log("info", msg);
  startDemo();
}
if (navigator.usb) navigator.usb.addEventListener("disconnect", () => { if (mode === "cable") disconnect("케이블이 빠졌습니다"); });

// ---------- 설정 화면 ----------
const dlg = $("dlgSettings");
function fillSettings() {
  $("inBaud").value = String(settings.line.baud);
  $("inFormat").value = `${settings.line.dataBits}${settings.line.parity}${settings.line.stopBits}`;
  $("inCols").value = String(settings.cols);
  const t = $("kbTable");
  t.innerHTML = "";
  for (const k of FUNCS) {
    const row = document.createElement("div");
    const name = document.createElement("span");
    name.textContent = k.label;
    const input = document.createElement("input");
    input.dataset.id = k.id;
    input.value = settings.bytes[k.id] ?? DEFAULT_BYTES[k.id] ?? "";
    input.setAttribute("aria-label", `${k.label} 키 바이트`);
    input.addEventListener("input", () => input.classList.toggle("bad", parseBytes(input.value) === null));
    row.append(name, input);
    t.appendChild(row);
  }
}
$("btnSettings").addEventListener("click", () => { fillSettings(); dlg.showModal(); });
$("btnReset").addEventListener("click", () => { settings.bytes = {}; fillSettings(); });
$("btnSave").addEventListener("click", async () => {
  const fmt = parseFormat($("inFormat").value);
  if (!fmt) { $("inFormat").focus(); return; }
  const bytes = {};
  for (const input of $("kbTable").querySelectorAll("input")) {
    if (parseBytes(input.value) === null) { input.focus(); return; }
    const v = input.value.trim().toUpperCase();
    if (v !== (DEFAULT_BYTES[input.dataset.id] ?? "")) bytes[input.dataset.id] = v;
  }
  const line = { baud: +$("inBaud").value, ...fmt };
  const lineChanged = lineName(line) !== lineName(settings.line);
  const colsChanged = +$("inCols").value !== settings.cols;
  settings = { line, cols: +$("inCols").value, bytes };
  saveSettings();
  dlg.close();
  if (mode === "cable" && lineChanged) {
    try { await port.setLine(line); log("info", `통신 설정 바꿈: ${lineName(line)}`); } catch (e) { log("info", `통신 설정 실패: ${e.message || e}`); }
  }
  if (colsChanged) { if (mode === "demo") startDemo(); else { screen = new Screen(2, settings.cols); buildLcd(); render(); } }
});
dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

// ---------- 화면 높이 (주소창·키보드 변화에 맞춤) ----------
function fitHeight() {
  const vv = window.visualViewport;
  const h = window.innerHeight;
  $("app").style.setProperty("--app-h", Math.round(vv && vv.scale === 1 ? Math.min(vv.height, h) : h) + "px");
}
window.addEventListener("resize", fitHeight);
if (window.visualViewport) visualViewport.addEventListener("resize", fitHeight);
fitHeight();

// ---------- 시작 ----------
buildKeys();
startDemo();
log("info", `ACD TOOL ${VERSION}. 체험 화면입니다 (메뉴는 SVT 매뉴얼 화면을 옮긴 것, 값은 예시). M-1-1-2-3 을 눌러 보세요. 파란 키(SHIFT) 다음에 누르면 키 아래 파란 기능`);
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
