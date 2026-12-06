// ACD 통신 기록 (웹) — 갤럭시 폰 크롬에서 USB-RS232/RS422(FTDI) 케이블로 오티스 ACD 제어반 보드의 통신을 기록
// 통신 규격을 모르는 상태에서 속도·형식을 바꿔 가며 듣고, 직접 바이트를 보내 보고, 파일로 남겨 분석하는 도구
import { AcdPort, DEFAULT_LINE, lineName, formatName } from "./serial.js";
import { FTDI_VENDOR_ID, chipName, chipModel } from "../../wbvf/js/ftdi.js";
import { Capture, bytesOf, rows, clock, gap, hex, parseSend, withSuffix, SUFFIXES, scoreSample, junkCount, rankScan, logFileName, recordText } from "./capture.js";

const APP_VERSION = "ACD 기록 웹 1.0";
const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const SCAN_BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const SCAN_FORMATS = ["8N1", "8O1", "8E1", "7E1", "7O1", "8N2"];
const SHOW_MAX = 800; // 화면에 남길 기록 수 (파일에는 전부)
const LETTERS = ["A", "B", "C", "D"];

const $ = (id) => document.getElementById(id);
const usbOk = "usb" in navigator && window.isSecureContext;

// ---------------------------------------------------------------- 설정 (이 폰에만 저장)
const DEFAULTS = {
  line: { ...DEFAULT_LINE }, gapMs: 20, latencyMs: 4, perRow: 16, dtr: false, rts: false,
  suffix: "none", repeatMs: 1000, presets: [], names: { A: "", B: "" },
  scanBauds: [2400, 4800, 9600, 19200, 38400], scanFormats: ["8N1", "8O1", "8E1"], scanDwell: 3,
};
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? fallback : v; } catch (e) { return fallback; }
}
function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* 저장 못 해도 동작 */ }
}
const settings = { ...DEFAULTS, ...load("acdlog.settings", {}) };
settings.line = { ...DEFAULT_LINE, ...settings.line };
settings.names = { A: "", B: "", ...settings.names };
const saveSettings = () => store("acdlog.settings", settings);

// ---------------------------------------------------------------- 상태
const capture = new Capture({ gapMs: settings.gapMs });
let channels = []; // [{ id: "A", port, device, label }]
let state = "IDLE"; // IDLE, NO_DEVICE, CONNECTING, CONNECTED, ERROR
let message = "";
let demo = false;
let lastRxAt = 0;
let paused = false;
let hiddenWhilePaused = 0;
let savedSeq = 0;
let scan = null;
const scans = [];
let repeatTimer = 0;
let wakeLock = null;
let markNo = 0;
const rateWin = []; // [시각, 바이트] 최근 1초

const curLine = () => lineName(settings.line);
const devName = (d) => d.fake ? d.productName : [chipName(d), chipModel(d)].filter(Boolean).join(" ");

// ---------------------------------------------------------------- 상태 표시
function setState(next, msg = "") {
  state = next;
  message = msg;
  render();
}
function render() {
  const on = state === "CONNECTED";
  const dot = $("dot");
  dot.className = "dot " + (on ? (scan ? "wait" : "ok") : state === "CONNECTING" ? "wait" : state === "ERROR" ? "bad" : "");
  $("stTitle").textContent = on
    ? (scan ? "속도 찾는 중" : `${curLine()} 듣는 중`) + (demo ? " (체험)" : "")
    : { IDLE: "연결 안 됨", NO_DEVICE: "케이블 없음", CONNECTING: "접속 중", ERROR: "오류" }[state];
  const chs = channels.map((c) => `${c.id}: ${c.label}${settings.names[c.id] ? " · " + settings.names[c.id] : ""}`).join(" / ");
  $("stDetail").textContent = message || (on ? chs : "");
  $("btnConnect").textContent = on || state === "CONNECTING" ? "해제" : "접속";
  $("btnDemo").hidden = on || state === "CONNECTING";
  $("btnSend").disabled = !on;
  $("btnAddCable").disabled = !on || demo || channels.length >= LETTERS.length;
  const sendCh = $("sendCh");
  sendCh.hidden = channels.length < 2;
  const want = channels.map((c) => c.id).join(",");
  if (sendCh.dataset.ids !== want) {
    const keep = sendCh.value;
    sendCh.innerHTML = "";
    for (const c of channels) sendCh.append(new Option(`${c.id}로`, c.id));
    if (channels.some((c) => c.id === keep)) sendCh.value = keep;
    sendCh.dataset.ids = want;
  }
  renderLineControls();
}

function renderLineControls() {
  const l = settings.line;
  const box = $("baudChips");
  const list = BAUDS.includes(l.baud) ? BAUDS : [...BAUDS, l.baud].sort((a, b) => a - b);
  if (box.dataset.list !== list.join(",")) {
    box.innerHTML = "";
    for (const b of list) {
      const btn = document.createElement("button");
      btn.className = "chip";
      btn.textContent = b;
      btn.dataset.v = b;
      btn.addEventListener("click", () => changeLine({ baud: b }));
      box.append(btn);
    }
    box.dataset.list = list.join(",");
  }
  for (const btn of box.children) {
    const onIt = +btn.dataset.v === l.baud;
    btn.classList.toggle("on", onIt);
    btn.setAttribute("aria-pressed", String(onIt));
    btn.disabled = !!scan;
  }
  const seg = (id, v) => { for (const b of $(id).children) { b.classList.toggle("on", b.dataset.v === String(v)); b.disabled = !!scan; } };
  seg("segData", l.dataBits);
  seg("segParity", l.parity);
  seg("segStop", l.stopBits);
}

// ---------------------------------------------------------------- 기록 화면
const logEl = $("log");
let pending = new Set();
let rafOn = false;
let shown = 0;

function nearBottom() { return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40; }

function queue(ev) {
  if (paused) { if (!ev.el) hiddenWhilePaused++; return; }
  pending.add(ev);
  if (!rafOn) { rafOn = true; requestAnimationFrame(flush); }
}

function flush() {
  rafOn = false;
  const stick = nearBottom();
  $("empty").hidden = true;
  const frag = document.createDocumentFragment();
  for (const ev of pending) {
    if (ev.gone) continue;
    if (ev.el) { fill(ev.el, ev); continue; }
    ev.el = document.createElement("div");
    fill(ev.el, ev);
    frag.append(ev.el);
    shown++;
  }
  pending = new Set();
  logEl.append(frag);
  while (shown > SHOW_MAX) {
    const first = logEl.querySelector(".ev");
    if (!first) break;
    first.remove();
    shown--;
  }
  if (stick) logEl.scrollTop = logEl.scrollHeight;
}

function fill(el, ev) {
  const g = gap(ev.prevT == null ? null : ev.t - ev.prevT);
  if (ev.kind === "rx" || ev.kind === "tx") {
    el.className = `ev ${ev.kind} ch${ev.ch}`;
    const b = bytesOf(ev);
    const per = settings.perRow;
    const text = rows(b, per).map((r) => r.hex.padEnd(per * 3 - 1) + "  " + r.ascii).join("\n");
    const name = settings.names[ev.ch] ? " " + settings.names[ev.ch] : "";
    el.innerHTML = "";
    const h = document.createElement("div");
    h.className = "h";
    h.append(span("t", `${clock(ev.t)} ${g}`), span("tag", `${ev.kind === "rx" ? "RX" : "TX"} ${ev.ch}${channels.length > 1 ? name : ""}`),
      span("meta", `${ev.line} · ${b.length}B${ev.note ? " · " + ev.note : ""}`));
    if (ev.err) h.append(span("errs", `오류 ${ev.err}`));
    const pre = document.createElement("pre");
    pre.textContent = text;
    el.append(h, pre);
  } else {
    el.className = `ev ${ev.kind} txt-only`;
    el.innerHTML = "";
    const h = document.createElement("div");
    h.className = "h";
    h.append(span("t", `${clock(ev.t)} ${g}`), span("txt", ev.text));
    el.append(h);
  }
}
function span(cls, text) {
  const s = document.createElement("span");
  s.className = cls;
  s.textContent = text;
  return s;
}

function add(ev) {
  const prev = capture.events[capture.events.length - 2];
  ev.prevT = prev ? prev.t : null;
  queue(ev);
  return ev;
}
const note = (text, kind = "note") => add(capture.note(Date.now(), text, kind));

function redrawAll() {
  logEl.querySelectorAll(".ev").forEach((e) => e.remove());
  shown = 0;
  for (const ev of capture.events) ev.el = null;
  const from = Math.max(0, capture.events.length - SHOW_MAX);
  for (let i = from; i < capture.events.length; i++) pending.add(capture.events[i]);
  $("empty").hidden = capture.events.length > 0;
  if (pending.size && !rafOn) { rafOn = true; requestAnimationFrame(flush); }
}

// ---------------------------------------------------------------- 받기
function onData(ch, payload, err) {
  const now = Date.now();
  lastRxAt = now;
  if (payload.length) rateWin.push([now, payload.length]);
  const errCount = err ? err.errPackets : 0;
  if (scan && scan.cur) {
    const s = scan.cur;
    if (now >= s.from) {
      s.bytes += payload.length;
      s.dataPackets += err ? err.dataPackets : 0;
      s.errPackets += errCount;
      s.junk += junkCount(payload);
      if (s.sampleBytes.length < 12) s.sampleBytes.push(...payload.slice(0, 12 - s.sampleBytes.length));
    }
  }
  if (!payload.length && !errCount) return;
  const { ev, isNew } = capture.rx(now, payload, lineName(ch.port.line), errCount, ch.id);
  if (isNew) add(ev);
  else queue(ev);
}

setInterval(() => {
  const now = Date.now();
  while (rateWin.length && now - rateWin[0][0] > 1000) rateWin.shift();
  $("sRx").textContent = capture.rxBytes.toLocaleString();
  $("sTx").textContent = capture.txBytes.toLocaleString();
  $("sErr").textContent = capture.errPackets.toLocaleString();
  $("sRate").textContent = rateWin.reduce((s, [, n]) => s + n, 0);
  if (state === "CONNECTED" && !scan && !message && channels.length && lastRxAt && now - lastRxAt > 5000) {
    $("stDetail").textContent = `${Math.round((now - lastRxAt) / 1000)}초째 받은 것 없음`;
  } else if (state === "CONNECTED" && !message) {
    $("stDetail").textContent = channels.map((c) => `${c.id}: ${c.label}${settings.names[c.id] ? " · " + settings.names[c.id] : ""}`).join(" / ");
  }
}, 250);

// ---------------------------------------------------------------- 접속
async function openDevice(device) {
  const count = demo ? 2 : Math.max(1, AcdPort.portCount(device));
  const opened = [];
  for (let i = 0; i < count && channels.length + opened.length < LETTERS.length; i++) {
    const port = new AcdPort(device);
    await port.open(settings.line, { latencyMs: settings.latencyMs, iface: i });
    if (settings.dtr || settings.rts) await port.setModem({ dtr: settings.dtr, rts: settings.rts });
    const id = LETTERS[channels.length + opened.length];
    opened.push({ id, port, device, label: devName(device) + (count > 1 ? ` 포트${i + 1}` : "") });
  }
  for (const ch of opened) {
    channels.push(ch);
    ch.port.start((data, err) => onData(ch, data, err), () => dropDevice(device, "통신이 끊겼습니다. 케이블을 확인하세요"));
    note(`접속 ${ch.id}: ${ch.label}, ${curLine()}${settings.dtr ? ", DTR 켬" : ""}${settings.rts ? ", RTS 켬" : ""}`, "sys");
  }
}

async function connect(fromButton, { another = false, fakeDev = null } = {}) {
  if (state === "CONNECTING") return;
  if (channels.length && !another) return;
  if (!usbOk && !fakeDev) {
    setState("ERROR", "이 브라우저는 USB 접속을 지원하지 않습니다. 갤럭시 폰의 크롬에서 여세요");
    return;
  }
  let devices = [];
  if (fakeDev) {
    devices = [fakeDev];
  } else {
    const used = new Set(channels.map((c) => c.device));
    const known = (await navigator.usb.getDevices()).filter((d) => d.vendorId === FTDI_VENDOR_ID && !used.has(d));
    devices = another ? [] : known;
    if ((!devices.length && fromButton) || another) {
      try {
        const d = await navigator.usb.requestDevice({ filters: [{ vendorId: FTDI_VENDOR_ID }] });
        if (used.has(d)) { toast("이미 접속한 케이블입니다"); return; }
        devices = [d];
      } catch (e) {
        if (!channels.length) setState("NO_DEVICE", e.name === "NotFoundError" ? "케이블을 고르지 않았습니다. 꽂혀 있는지 보고 다시 '접속'을 누르세요" : "케이블을 찾지 못했습니다: " + e.message);
        return;
      }
    }
  }
  if (!devices.length) {
    setState("NO_DEVICE", "USB 케이블(FTDI)을 꽂고 '접속'을 누르세요");
    return;
  }
  const before = state;
  setState("CONNECTING", "케이블 설정 중");
  let fail = null;
  for (const d of devices) {
    try {
      await openDevice(d);
    } catch (e) {
      try { await d.close(); } catch (e2) { /* 무시 */ }
      const busy = e.name === "NetworkError" || e.name === "InvalidStateError" || /claim/i.test(e.message);
      fail = busy
        ? "다른 앱(키패드 앱, Serial USB Terminal 등)이 케이블을 쓰고 있습니다. 그 앱을 끄고 케이블을 다시 꽂은 뒤 '접속'을 누르세요"
        : e.name === "SecurityError" ? "USB 사용을 허용해야 접속할 수 있습니다" : "접속 실패: " + (e.message || e.name);
    }
  }
  if (!channels.length) { setState("ERROR", fail || "접속하지 못했습니다"); return; }
  if (fail) toast(fail);
  lastRxAt = 0;
  setState("CONNECTED");
  keepAwake(true);
  if (before === "CONNECTED") toast(`케이블 추가: ${channels.map((c) => c.id).join(", ")}`);
}

async function dropDevice(device, msg) {
  const mine = channels.filter((c) => c.device === device);
  if (!mine.length) return;
  channels = channels.filter((c) => c.device !== device);
  for (const c of mine) c.port.reading = false;
  for (const c of mine) await c.port.closePortOnly();
  try { await device.close(); } catch (e) { /* 이미 빠짐 */ }
  for (const c of mine) note(`해제 ${c.id}${msg ? ` (${msg})` : ""}`, "sys");
  if (!channels.length) {
    stopRepeat();
    stopScan(true);
    keepAwake(false);
    demo = false;
    setState(msg ? "NO_DEVICE" : "IDLE", msg);
  } else {
    render();
  }
}

async function disconnectAll() {
  const devs = [...new Set(channels.map((c) => c.device))];
  for (const d of devs) await dropDevice(d, "");
}

if (usbOk) {
  navigator.usb.addEventListener("connect", (e) => {
    if (!channels.length && e.device.vendorId === FTDI_VENDOR_ID) connect(false);
  });
  navigator.usb.addEventListener("disconnect", (e) => {
    if (channels.some((c) => c.device === e.device)) dropDevice(e.device, "케이블이 분리되었습니다");
  });
}

$("btnConnect").addEventListener("click", () => {
  if (channels.length) disconnectAll();
  else if (state !== "CONNECTING") connect(true);
});
$("btnAddCable").addEventListener("click", () => { $("dlgSettings").close(); connect(true, { another: true }); });

$("btnDemo").addEventListener("click", async () => {
  if (channels.length) return;
  const { fakeDevice } = await import("./fake.js");
  demo = true;
  if (!settings.names.A && !settings.names.B) { settings.names = { A: "보드 → 단말기", B: "단말기 → 보드" }; saveSettings(); }
  note("체험 시작: 가짜 케이블(포트 2개). 가짜 보드는 9600 8O1로 보냄 — 실제 ACD 규격 아님", "sys");
  await connect(true, { fakeDev: fakeDevice() });
});

// 화면 꺼짐 방지 (접속 중)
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
  } catch (e) { /* 지원 안 함 */ }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && channels.length) keepAwake(true); });

// ---------------------------------------------------------------- 속도·형식 바꾸기 (끊지 않고)
let lineBusy = Promise.resolve();
function changeLine(part, { silent = false } = {}) {
  const next = { ...settings.line, ...part };
  if (lineName(next) === curLine() && !silent) return lineBusy;
  settings.line = next;
  saveSettings();
  render();
  lineBusy = lineBusy.then(async () => {
    for (const c of channels) {
      try { await c.port.setLine(next); } catch (e) { toast("설정 바꾸기 실패: " + (e.message || e.name)); }
    }
    if (channels.length && !silent) note(`설정 ${lineName(next)}`, "cfg");
  });
  return lineBusy;
}
const segHandler = (id, key, conv) => $(id).addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b && !scan) changeLine({ [key]: conv(b.dataset.v) });
});
segHandler("segData", "dataBits", Number);
segHandler("segParity", "parity", String);
segHandler("segStop", "stopBits", Number);

// ---------------------------------------------------------------- 속도 찾기
const dlgScan = $("dlgScan");
function buildChecks(boxId, values, chosen) {
  const box = $(boxId);
  box.innerHTML = "";
  for (const v of values) {
    const l = document.createElement("label");
    const c = document.createElement("input");
    c.type = "checkbox";
    c.value = v;
    c.checked = chosen.map(String).includes(String(v));
    l.append(c, document.createTextNode(String(v)));
    box.append(l);
  }
}
$("btnScan").addEventListener("click", () => {
  if (!scan) {
    buildChecks("scanBauds", SCAN_BAUDS, settings.scanBauds);
    buildChecks("scanFormats", SCAN_FORMATS, settings.scanFormats);
    $("scanDwell").value = settings.scanDwell;
  }
  renderScan();
  dlgScan.showModal();
});
$("btnScanClose").addEventListener("click", () => dlgScan.close());
$("btnScanStart").addEventListener("click", () => (scan ? stopScan(false) : startScan()));

function renderScan() {
  $("btnScanStart").textContent = scan ? "멈춤" : "시작";
  $("scanRun").hidden = !scan;
  for (const i of dlgScan.querySelectorAll(".checks input, #scanDwell")) i.disabled = !!scan;
  const last = scan ? scan : scans[scans.length - 1];
  const tbody = $("scanTable").querySelector("tbody");
  tbody.innerHTML = "";
  const results = last ? rankScan(last.results) : [];
  $("scanTable").hidden = !results.length;
  $("scanNote").hidden = !results.length || !!scan;
  results.forEach((r, i) => {
    const tr = document.createElement("tr");
    if (i === 0 && r.score > 0 && !scan) tr.className = "best";
    const td = (t, cls) => { const x = document.createElement("td"); x.textContent = t; if (cls) x.className = cls; tr.append(x); return x; };
    td(r.line);
    td(r.bytes ? String(r.score) : "-");
    td(`${r.bytes}B`);
    td(`${r.errPackets}/${r.dataPackets}`);
    td(r.sample, "s");
    const act = td("");
    if (!scan && r.bytes) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "text";
      b.textContent = "이걸로";
      b.addEventListener("click", () => { changeLine(r.cfg); dlgScan.close(); });
      act.append(b);
    }
    tbody.append(tr);
  });
}

async function startScan() {
  if (!channels.length) { toast("먼저 케이블을 접속하세요"); return; }
  const bauds = [...$("scanBauds").querySelectorAll("input:checked")].map((i) => +i.value);
  const formats = [...$("scanFormats").querySelectorAll("input:checked")].map((i) => i.value);
  if (!bauds.length || !formats.length) { toast("속도와 형식을 하나 이상 고르세요"); return; }
  const dwell = Math.max(1, Math.min(30, +$("scanDwell").value || 3));
  Object.assign(settings, { scanBauds: bauds, scanFormats: formats, scanDwell: dwell });
  saveSettings();
  stopRepeat();
  const plan = [];
  for (const f of formats) for (const b of bauds) {
    const m = /^(\d)([NEO])(\d)$/.exec(f);
    plan.push({ baud: b, dataBits: +m[1], parity: m[2], stopBits: +m[3] });
  }
  const original = { ...settings.line };
  scan = { at: Date.now(), dwellMs: dwell * 1000, results: [], cur: null, original, stop: false };
  note(`속도 찾기 시작: ${plan.length}개 설정, 설정마다 ${dwell}초`, "cfg");
  render();
  renderScan();
  for (let i = 0; i < plan.length && scan && !scan.stop; i++) {
    const cfg = plan[i];
    $("scanStatus").textContent = `${i + 1}/${plan.length}: ${lineName(cfg)} 듣는 중`;
    $("scanBar").style.width = `${(i / plan.length) * 100}%`;
    await changeLine(cfg, { silent: true });
    // 바꾼 직후 0.15초는 칩에 남은 바이트일 수 있어 세지 않음
    const cur = { line: lineName(cfg), cfg, from: Date.now() + 150, bytes: 0, dataPackets: 0, errPackets: 0, junk: 0, sampleBytes: [] };
    scan.cur = cur;
    note(`찾기 ${lineName(cfg)}`, "cfg");
    await new Promise((r) => { scan.wake = r; setTimeout(r, dwell * 1000); });
    if (!scan) return;
    scan.cur = null;
    scan.results.push({ line: cur.line, cfg, bytes: cur.bytes, dataPackets: cur.dataPackets, errPackets: cur.errPackets,
      score: scoreSample(cur), sample: hex(Uint8Array.from(cur.sampleBytes)) });
    renderScan();
  }
  finishScan();
}

function finishScan() {
  if (!scan) return;
  const s = scan;
  scan = null;
  scans.push({ at: s.at, dwellMs: s.dwellMs, results: s.results });
  const best = rankScan(s.results)[0];
  const pick = best && best.score > 0 ? best.cfg : s.original;
  changeLine(pick, { silent: true });
  const lines = rankScan(s.results).slice(0, 3).map((r) => `${r.line} ${r.bytes ? r.score + "점" : "없음"}`).join(", ");
  note(`속도 찾기 끝${s.stop ? "(멈춤)" : ""}: ${lines || "결과 없음"} → ${lineName(pick)}로 둠`, "cfg");
  $("scanBar").style.width = "100%";
  render();
  renderScan();
  if (best && best.score > 0) toast(`가장 그럴듯한 설정: ${best.line}`);
  else toast("받은 것이 없습니다. 선 연결과 보드 상태를 확인하세요");
}

function stopScan(quiet) {
  if (!scan) return;
  if (quiet) { scan = null; renderScan(); return; }
  scan.stop = true;
  if (scan.wake) scan.wake();
}

// ---------------------------------------------------------------- 보내기
const sendInput = $("sendInput");
const sendSuffix = $("sendSuffix");
for (const [k, v] of Object.entries(SUFFIXES)) sendSuffix.append(new Option(v, k));
sendSuffix.value = settings.suffix;
$("sendEvery").value = settings.repeatMs;
sendInput.value = load("acdlog.lastSend", "");

function currentBytes() {
  return withSuffix(parseSend(sendInput.value), sendSuffix.value);
}
function preview() {
  try {
    const b = currentBytes();
    sendInput.classList.remove("bad");
    $("sendPreview").textContent = b.length ? `${hex(b)} (${b.length}B)` : "";
  } catch (e) {
    sendInput.classList.add("bad");
    $("sendPreview").textContent = e.message;
  }
}
sendInput.addEventListener("input", preview);
sendSuffix.addEventListener("change", () => { settings.suffix = sendSuffix.value; saveSettings(); preview(); });
$("sendEvery").addEventListener("change", () => {
  settings.repeatMs = Math.max(20, +$("sendEvery").value || 1000);
  $("sendEvery").value = settings.repeatMs;
  saveSettings();
  if (repeatTimer) { stopRepeat(); startRepeat(); }
});

async function sendBytes(bytes, noteText = "") {
  if (!channels.length) { toast("먼저 케이블을 접속하세요"); return false; }
  if (!bytes.length) { toast("보낼 바이트를 쓰세요"); return false; }
  const ch = channels.find((c) => c.id === $("sendCh").value) || channels[0];
  try {
    await ch.port.write(bytes);
    add(capture.tx(Date.now(), bytes, lineName(ch.port.line), noteText, ch.id));
    return true;
  } catch (e) {
    toast("보내지 못했습니다: " + (e.message || e.name));
    stopRepeat();
    return false;
  }
}
function sendNow() {
  let b;
  try { b = currentBytes(); } catch (e) { toast(e.message); return; }
  store("acdlog.lastSend", sendInput.value);
  if ($("sendRepeat").checked) { if (repeatTimer) stopRepeat(); else startRepeat(); return; }
  sendBytes(b);
}
function startRepeat() {
  let b;
  try { b = currentBytes(); } catch (e) { toast(e.message); return; }
  if (!b.length || !channels.length) { toast(channels.length ? "보낼 바이트를 쓰세요" : "먼저 케이블을 접속하세요"); return; }
  sendBytes(b, "반복");
  repeatTimer = setInterval(() => sendBytes(b, "반복"), settings.repeatMs);
  $("btnSend").textContent = "반복 멈춤";
}
function stopRepeat() {
  clearInterval(repeatTimer);
  repeatTimer = 0;
  $("btnSend").textContent = "보내기";
}
$("sendRepeat").addEventListener("change", () => { if (!$("sendRepeat").checked) stopRepeat(); });
$("btnSend").addEventListener("click", sendNow);
sendInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); sendNow(); } });

// 자주 보내는 바이트
let editing = false;
function renderPresets() {
  const box = $("presets");
  box.classList.toggle("editing", editing);
  box.querySelectorAll(".preset").forEach((b) => b.remove());
  settings.presets.forEach((p, i) => {
    const b = document.createElement("button");
    b.className = "preset";
    b.textContent = p.label;
    b.title = p.text + (p.suffix !== "none" ? ` + ${SUFFIXES[p.suffix]}` : "");
    b.addEventListener("click", () => {
      if (editing) { settings.presets.splice(i, 1); saveSettings(); renderPresets(); return; }
      try { sendBytes(withSuffix(parseSend(p.text), p.suffix), `저장값 ${p.label}`); } catch (e) { toast(e.message); }
    });
    box.insertBefore(b, $("btnPresetAdd"));
  });
  $("btnPresetEdit").hidden = !settings.presets.length;
  $("btnPresetEdit").textContent = editing ? "편집 끝" : "편집";
}
$("btnPresetAdd").addEventListener("click", () => {
  try {
    const b = parseSend(sendInput.value);
    if (!b.length) { toast("보낼 바이트를 먼저 쓰세요"); return; }
    const label = sendInput.value.trim().slice(0, 14) + (sendSuffix.value !== "none" ? "+" + SUFFIXES[sendSuffix.value] : "");
    settings.presets.push({ label, text: sendInput.value.trim(), suffix: sendSuffix.value });
    if (settings.presets.length > 12) settings.presets.shift();
    saveSettings();
    renderPresets();
    toast("저장했습니다. 누르면 바로 보냅니다");
  } catch (e) { toast(e.message); }
});
$("btnPresetEdit").addEventListener("click", () => { editing = !editing; renderPresets(); });

// ---------------------------------------------------------------- 표시·메모·멈춤·지우기
$("btnMark").addEventListener("click", () => {
  markNo++;
  note(`표시 ${markNo}`);
  if (navigator.vibrate) navigator.vibrate(30);
  toast(`표시 ${markNo}`);
});
const dlgMemo = $("dlgMemo");
const MEMO_QUICK = ["정품 단말기 ENT", "정품 단말기 ESC", "▲", "▼", "메뉴 들어감", "화면 바뀜", "보드 리셋", "선 바꿈"];
for (const q of MEMO_QUICK) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "ghost";
  b.textContent = q;
  b.addEventListener("click", () => { note(q); dlgMemo.close(); toast(`메모: ${q}`); });
  $("memoQuick").append(b);
}
$("btnMemo").addEventListener("click", () => { $("memoText").value = ""; dlgMemo.showModal(); });
$("btnMemoCancel").addEventListener("click", () => dlgMemo.close());
function memoOk() {
  const t = $("memoText").value.trim();
  if (t) note(t);
  dlgMemo.close();
}
$("btnMemoOk").addEventListener("click", memoOk);
$("formMemo").addEventListener("submit", (e) => { e.preventDefault(); memoOk(); });

$("btnPause").addEventListener("click", () => {
  paused = !paused;
  $("btnPause").textContent = paused ? "계속" : "멈춤";
  if (!paused) {
    if (hiddenWhilePaused) redrawAll();
    hiddenWhilePaused = 0;
    logEl.scrollTop = logEl.scrollHeight;
  } else {
    toast("화면만 멈춥니다. 기록은 계속 쌓입니다");
  }
});

let clearArmed = 0;
$("btnClear").addEventListener("click", () => {
  if (!capture.length) return;
  if (!clearArmed || Date.now() - clearArmed > 3000) {
    clearArmed = Date.now();
    $("btnClear").textContent = "정말 지우기";
    setTimeout(() => { if (clearArmed && Date.now() - clearArmed >= 3000) { clearArmed = 0; $("btnClear").textContent = "지우기"; } }, 3100);
    return;
  }
  clearArmed = 0;
  $("btnClear").textContent = "지우기";
  clearCapture();
  toast("기록을 지웠습니다");
});
function clearCapture() {
  capture.clear();
  scans.length = 0;
  savedSeq = 0;
  markNo = 0;
  rateWin.length = 0;
  redrawAll();
}

// ---------------------------------------------------------------- 설정 창
const dlgSettings = $("dlgSettings");
$("btnSettings").addEventListener("click", () => {
  $("setBaud").value = BAUDS.includes(settings.line.baud) ? "" : settings.line.baud;
  $("setGap").value = settings.gapMs;
  $("setLatency").value = String(settings.latencyMs);
  $("setPerRow").value = String(settings.perRow);
  $("setDtr").checked = settings.dtr;
  $("setRts").checked = settings.rts;
  $("setNameA").value = settings.names.A;
  $("setNameB").value = settings.names.B;
  $("aboutText").textContent = `${APP_VERSION}\n지금 설정: ${curLine()}, 덩어리 ${settings.gapMs}ms, 지연 타이머 ${settings.latencyMs}ms`
    + (channels.length ? `\n접속: ${channels.map((c) => `${c.id} ${c.label}`).join(", ")}` : "");
  render();
  dlgSettings.showModal();
});
$("btnSettingsClose").addEventListener("click", () => dlgSettings.close());
$("formSettings").addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "setBaud") {
    const b = Math.round(+t.value);
    if (b >= 50 && b <= 3000000) changeLine({ baud: b });
  } else if (t.id === "setGap") {
    settings.gapMs = Math.max(1, Math.min(2000, Math.round(+t.value) || 20));
    t.value = settings.gapMs;
    capture.gapMs = settings.gapMs;
  } else if (t.id === "setLatency") {
    settings.latencyMs = +t.value;
    for (const c of channels) { try { await c.port.ctrl(9, settings.latencyMs, c.port.portIndex); } catch (err) { /* 다음 접속 때 */ } }
  } else if (t.id === "setPerRow") {
    settings.perRow = +t.value;
    redrawAll();
  } else if (t.id === "setDtr" || t.id === "setRts") {
    settings.dtr = $("setDtr").checked;
    settings.rts = $("setRts").checked;
    for (const c of channels) { try { await c.port.setModem({ dtr: settings.dtr, rts: settings.rts }); } catch (err) { toast("DTR·RTS 바꾸기 실패"); } }
    if (channels.length) note(`DTR ${settings.dtr ? "켬" : "끔"}, RTS ${settings.rts ? "켬" : "끔"}`, "cfg");
  } else if (t.id === "setNameA" || t.id === "setNameB") {
    settings.names = { A: $("setNameA").value.trim(), B: $("setNameB").value.trim() };
    render();
  }
  saveSettings();
});

// ---------------------------------------------------------------- 저장
const dlgSave = $("dlgSave");
$("btnShare").hidden = !(navigator.canShare && navigator.canShare({ files: [new File(["x"], "x.txt", { type: "text/plain" })] }));
$("btnSave").addEventListener("click", () => {
  const last = load("acdlog.lastSite", null);
  if (last && Date.now() - last.at < 3 * 60 * 60 * 1000) { $("saveSite").value = last.site; $("saveBoard").value = last.board || ""; }
  $("saveSummary").textContent = capture.length
    ? `기록 ${capture.length}개 · 받음 ${capture.rxBytes.toLocaleString()}B · 보냄 ${capture.txBytes.toLocaleString()}B · 오류 패킷 ${capture.errPackets}${scans.length ? ` · 속도 찾기 ${scans.length}번` : ""}`
    : "아직 기록이 없습니다.";
  dlgSave.showModal();
});
$("btnSaveCancel").addEventListener("click", () => dlgSave.close());
function buildRecord() {
  const site = $("saveSite").value;
  const board = $("saveBoard").value;
  store("acdlog.lastSite", { site, board, at: Date.now() });
  const now = Date.now();
  const names = Object.entries(settings.names).filter(([k, v]) => v && channels.concat([{ id: "A" }]).some((c) => c.id === k));
  const text = recordText({
    capture, site, board, savedAt: now,
    device: channels.length ? channels.map((c) => `${c.id} ${c.label}`).join(", ") : "",
    line: curLine(), appVersion: APP_VERSION + (demo ? " (체험: 가짜 데이터)" : ""), gapMs: settings.gapMs, scans,
    channels: names.map(([k, v]) => `${k} = ${v}`).join(", "),
  });
  return { name: logFileName(site, now), text };
}
function afterSave(msg) {
  savedSeq = capture.seq;
  dlgSave.close();
  if ($("saveClear").checked) clearCapture();
  toast(msg);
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
  afterSave(`다운로드 폴더에 저장했습니다: ${name}`);
});
$("btnShare").addEventListener("click", async () => {
  const { name, text } = buildRecord();
  try {
    await navigator.share({ files: [new File([text], name, { type: "text/plain" })], title: name });
    afterSave("보냈습니다");
  } catch (e) {
    if (e.name !== "AbortError") toast("보내지 못했습니다: " + (e.message || e.name));
  }
});
$("btnCopy").addEventListener("click", async () => {
  const { text } = buildRecord();
  try {
    await navigator.clipboard.writeText(text);
    afterSave("기록을 복사했습니다");
  } catch (e) { toast("복사하지 못했습니다"); }
});
// 저장하지 않은 기록이 있으면 창을 닫기 전에 물어봄
window.addEventListener("beforeunload", (e) => {
  if (capture.seq > savedSeq && capture.length) { e.preventDefault(); e.returnValue = ""; }
});

// ---------------------------------------------------------------- 알림
let toastTimer = 0;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
}

// ---------------------------------------------------------------- 시작
renderPresets();
preview();
if (!usbOk) {
  $("emptyText").innerHTML = '<span class="warn">이 브라우저는 USB 접속을 지원하지 않습니다.<br>갤럭시 폰의 크롬에서 여세요.</span><br>체험은 여기서도 볼 수 있습니다.';
  setState("IDLE", "크롬에서 열어야 케이블로 접속할 수 있습니다");
} else {
  setState("IDLE", "");
  connect(false); // 전에 허용한 케이블이 꽂혀 있으면 바로 접속
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
// 시험용 (개발자 도구)
window.__acd = { capture, settings, get channels() { return channels; }, get state() { return state; }, get scans() { return scans; }, buildRecord, formatName };
