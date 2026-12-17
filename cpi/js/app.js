// CPI 터미널 (웹) — 윤전자 CPI 보드용 PC 프로그램(CPIx Serial Terminal V1.001)을 폰 크롬에서 쓰게 만든 것
// 설치 파일을 풀어 확인한 PC 프로그램 동작:
//   CPIK 버튼 = 9600bps, CPIW 버튼 = 38400bps 로 연결 (8비트·패리티 없음·스톱 1, 흐름 제어 없음)
//   키를 누르는 즉시 한 글자씩 보냄, Enter = CR(0D), Backspace = BS(08), 화면에 직접 쓰지 않음(보드가 돌려 보내는 글자가 보임)
//   받은 글자: CR 줄 처음, LF 다음 줄, BS 한 칸 지움, 2000줄까지, 줄바꿈뿐인 덩어리가 0.1초 안에 또 오면 버림
//   '파라미터 저장' = 화면 글을 텍스트 파일로, 오른쪽 HELP = help.txt
import { Terminal, BlankLineFilter } from "./term.js";
import { keyBytes, inputDiff, textBytes, SendQueue, CR, BS, ESC } from "./keys.js";
import { parseHelp, decodeHelp, readHelp, HELP_KEY, TEAM_HELP_KEY } from "./help.js";
import { USB_FILTERS, driverKind, chipLabel, makeUsbPort, WebSerialPort, LoopPort, pickTransport } from "./serial.js";

export const VERSION = "1.0";
const MODES = { CPIK: 9600, CPIW: 38400 };
const $ = (id) => document.getElementById(id);
const nav = navigator;

// ── 설정 (이 폰) ──
const SET_KEY = "cpi.settings";
const DEFAULTS = { transport: "auto", input: "direct", gap: 50, enter: true, fs: 14, blank: true, vib: true, loop: false, helpOpen: null };
let S = { ...DEFAULTS, ...readJson(SET_KEY) };
function saveSettings() { try { localStorage.setItem(SET_KEY, JSON.stringify(S)); } catch (e) { /* 저장 공간 없음 */ } }
function readJson(k) { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } }

// ── 상태 ──
const term = new Terminal();
const blank = new BlankLineFilter();
let decoder = new TextDecoder("utf-8");
let port = null;          // 열린 포트
let mode = null;          // "CPIK" | "CPIW"
let busy = false;         // 연결하는 중
let wake = null;          // 화면 꺼짐 막기
const queue = new SendQueue((b) => port.write(b));

// ── 화면 그리기 ──
const termEl = $("term");
let follow = true;
let drawPending = false;
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const shown = (s) => s.replace(/[\t\x7f]/g, " ");

function draw() {
  drawPending = false;
  const html = [];
  const L = term.lines;
  for (let r = 0; r < L.length; r++) {
    const s = Array.from(shown(L[r]));
    if (r === term.row && (port || busy)) {
      const c = term.col;
      while (s.length <= c) s.push(" ");
      html.push(esc(s.slice(0, c).join("")) + `<span class="cur">${esc(s[c])}</span>` + esc(s.slice(c + 1).join("")));
    } else html.push(esc(s.join("")));
  }
  termEl.innerHTML = html.join("\n");
  if (follow) termEl.scrollTop = termEl.scrollHeight;
  $("termHint").hidden = !(L.length === 1 && !L[0]) || !!port;
}
function redraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(draw);
}
termEl.addEventListener("scroll", () => {
  follow = termEl.scrollHeight - termEl.scrollTop - termEl.clientHeight < 24;
  $("toBottom").hidden = follow;
});
$("toBottom").onclick = () => { follow = true; $("toBottom").hidden = true; termEl.scrollTop = termEl.scrollHeight; };
setInterval(() => { const c = termEl.querySelector(".cur"); if (c) c.classList.toggle("off"); }, 500);
termEl.addEventListener("click", () => { if (S.input === "direct" && !getSelection().toString()) $("cmd").focus(); });

// 프로그램이 쓰는 줄 (PC 프로그램과 같은 글)
function sys(text) { term.write(text); redraw(); }

// ── 상태 줄 ──
function status(main, sub = "", dot = "") {
  $("stMain").textContent = main;
  $("stSub").textContent = sub;
  $("dot").className = "dot " + dot;
}
function idleStatus() {
  const t = S.loop ? "loop" : pickTransport(S.transport);
  if (!t) status("연결 안 됨", "이 브라우저는 케이블 연결을 지원하지 않습니다 · 안드로이드 크롬이나 PC 크롬에서 여세요", "bad");
  else status("연결 안 됨", S.loop ? "체험 켜짐 · CPIK 또는 CPIW를 누르세요" : "케이블을 꽂고 CPIK 또는 CPIW를 누르세요");
}
function paintModes() {
  for (const b of document.querySelectorAll(".mode")) {
    b.setAttribute("aria-pressed", String(!!port && b.dataset.mode === mode));
    b.disabled = busy;
  }
  $("btnOff").hidden = !port;
}

// ── 연결 ──
const devKey = (d) => `${d.vendorId}:${d.productId}:${d.serialNumber || ""}`;

async function usbDevice() {
  const list = (await nav.usb.getDevices()).filter((d) => driverKind(d));
  const want = localStorage.getItem("cpi.device");
  const d = list.find((x) => devKey(x) === want) || list[0];
  if (d) return d;
  return nav.usb.requestDevice({ filters: USB_FILTERS });
}

async function makePort() {
  if (S.loop) return new LoopPort();
  const t = pickTransport(S.transport);
  if (t === "usb") return makeUsbPort(await usbDevice());
  if (t === "serial") {
    const ports = await nav.serial.getPorts();
    return new WebSerialPort(ports[ports.length - 1] || (await nav.serial.requestPort()));
  }
  throw new Error("이 브라우저는 케이블 연결을 지원하지 않습니다 (안드로이드 크롬에서 여세요)");
}

async function connect(m) {
  if (busy) return;
  const baud = MODES[m];
  busy = true;
  paintModes();
  status("연결 중…", `${m} ${baud}bps`, "busy");
  try {
    if (port) await closePort(false);
    const p = await makePort();
    await p.openCpi(baud);
    port = p;
    mode = m;
    decoder = new TextDecoder("utf-8");
    p.start(onData, (e) => lost(`Serial error: ${e.message || e}\n`));
    if (p.device) localStorage.setItem("cpi.device", devKey(p.device));
    sys(`Connected to ${p.label} at ${baud} bps\n`);
    status(`${m} 연결됨`, `${baud}bps 8N1 · ${p.label}${S.loop ? " (실제 보드 아님)" : ""}`, "on");
    keepAwake(true);
  } catch (e) {
    port = null;
    const msg = e && e.name === "NotFoundError" ? "케이블을 고르지 않았습니다" : (e.message || String(e));
    sys(`Failed to connect: ${msg}\n`);
    status("연결 못 함", msg, "bad");
  } finally {
    busy = false;
    paintModes();
    redraw();
  }
}

async function closePort(say = true) {
  const p = port;
  port = null;
  keepAwake(false);
  if (p) { try { await p.close(); } catch (e) { /* 무시 */ } }
  if (say) sys("Serial port connection closed.\n");
  paintModes();
}

// 케이블이 빠지거나 읽기 오류
async function lost(line) {
  if (!port) return;
  sys(line);
  await closePort(true);
  status("연결 끊김", "케이블을 확인하고 CPIK 또는 CPIW를 다시 누르세요", "bad");
}

function onData(bytes) {
  const text = decoder.decode(bytes, { stream: true });
  if (!text) return;
  if (S.blank && !blank.pass(text)) return;
  term.write(text);
  redraw();
}

for (const b of document.querySelectorAll(".mode")) b.onclick = () => connect(b.dataset.mode);
$("btnOff").onclick = async () => { await closePort(true); idleStatus(); };

if (nav.usb) {
  nav.usb.addEventListener("connect", (e) => {
    if (!driverKind(e.device)) return;
    sys(`\n[PORT DETECTED: ${chipLabel(e.device)}]\n`);
    if (!port) status("케이블 연결됨", `${chipLabel(e.device)} · CPIK 또는 CPIW를 누르세요`);
  });
  nav.usb.addEventListener("disconnect", (e) => {
    if (port && port.device === e.device) lost("\n[PORT DISCONNECTED]\n");
  });
}
if (nav.serial) {
  nav.serial.addEventListener("connect", () => { sys("\n[PORT DETECTED: 시리얼 포트]\n"); });
  nav.serial.addEventListener("disconnect", (e) => { if (port && port.port === e.target) lost("\n[PORT DISCONNECTED]\n"); });
}

async function keepAwake(on) {
  try {
    if (on && nav.wakeLock && !wake) { wake = await nav.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); }
    if (!on && wake) { await wake.release(); wake = null; }
  } catch (e) { wake = null; }
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && port) keepAwake(true); });

// ── 보내기 ──
let toastTimer = 0;
function toast(t) {
  const el = $("toast");
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}
function flash(el, cls = "sent") {
  if (!el) return;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 180);
}

function send(bytes, gap = 0, el = null) {
  if (!bytes || !bytes.length) return false;
  if (!port) {
    flash(el, "bad");
    toast("먼저 CPIK 또는 CPIW를 눌러 연결하세요");
    return false;
  }
  if (S.vib && nav.vibrate) nav.vibrate(12);
  flash(el);
  queue.send(bytes, gap).catch((e) => toast("보내지 못했습니다: " + (e.message || e)));
  return true;
}

// 아래 키 (Enter·⌫·ESC): 누르는 즉시. 자판이 내려가지 않게 누를 때 초점을 옮기지 않음
for (const b of document.querySelectorAll("[data-key]")) {
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.onclick = () => send(keyBytes(b.dataset.key), 0, b);
}

// 입력 칸
const cmd = $("cmd");
let last = "";
function paintInput() {
  const direct = S.input === "direct";
  cmd.placeholder = direct ? "여기를 눌러 치면 바로 보냅니다 (PC와 같음)" : "적고 보내기 (예: P40)";
  cmd.setAttribute("enterkeyhint", direct ? "enter" : "send");
  $("sendLine").hidden = direct;
  $("inMode").innerHTML = `<small>입력</small>${direct ? "바로" : "줄로"}`;
  $("inMode").title = direct ? "지금: 바로 보내기 (누르면 줄로 보내기)" : "지금: 줄로 보내기 (누르면 바로 보내기)";
  cmd.value = "";
  last = "";
}
$("inMode").addEventListener("pointerdown", (e) => e.preventDefault());
$("inMode").onclick = () => { S.input = S.input === "direct" ? "line" : "direct"; saveSettings(); paintInput(); paintSettings(); toast(S.input === "direct" ? "바로 보내기: 치는 글자가 바로 나갑니다" : "줄로 보내기: 다 적고 보내기를 누르세요"); };

cmd.addEventListener("input", () => {
  if (S.input !== "direct") return;
  const now = cmd.value;
  const bytes = inputDiff(last, now);
  last = now;
  if (bytes.length) send(bytes);
  if (now.length > 120) { cmd.value = ""; last = ""; } // 칸이 너무 길어지면 비움 (보낸 글자는 그대로)
});
cmd.addEventListener("keydown", (e) => {
  if (e.isComposing) return;
  if (e.key === "Enter") {
    e.preventDefault();
    if (S.input === "direct") { send(Uint8Array.of(CR)); cmd.value = ""; last = ""; }
    else sendLine();
    return;
  }
  if (S.input !== "direct") return;
  if (e.key === "Backspace" && cmd.value === "") { e.preventDefault(); send(Uint8Array.of(BS)); }
  else if (e.key === "Escape") { e.preventDefault(); send(Uint8Array.of(ESC)); }
  else if (e.key === "Tab") { e.preventDefault(); send(Uint8Array.of(0x09)); }
});
function sendLine() {
  const t = cmd.value;
  const body = textBytes(t);
  const bytes = new Uint8Array(body.length + (S.enter ? 1 : 0));
  bytes.set(body);
  if (S.enter) bytes[body.length] = CR;
  if (!bytes.length) return;
  if (send(bytes, S.gap, $("sendLine"))) cmd.value = "";
}
$("sendLine").addEventListener("pointerdown", (e) => e.preventDefault());
$("sendLine").onclick = sendLine;

// ── 화면 지우기 ──
$("btnClear").onclick = () => { term.clear(); blank.lastAt = null; follow = true; redraw(); };

// ── 도움말 ──
function helpOpenNow() { return S.helpOpen === null ? matchMedia("(min-width: 720px)").matches : S.helpOpen; }
function paintHelpOpen() {
  const open = helpOpenNow();
  $("help").hidden = !open;
  $("btnHelp").setAttribute("aria-pressed", String(open));
}
$("btnHelp").onclick = () => { S.helpOpen = !helpOpenNow(); saveSettings(); paintHelpOpen(); };

function keyButton(k) {
  const b = document.createElement("button");
  b.className = "kc";
  b.textContent = k;
  b.title = `"${k}" 보내기 (Enter 없이)`;
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.onclick = () => send(textBytes(k), k.length > 1 ? S.gap : 0, b);
  return b;
}
function span(cls, text) { const s = document.createElement("span"); s.className = cls; s.textContent = text; return s; }

function paintHelp() {
  const h = readHelp(localStorage);
  const body = $("helpBody");
  body.textContent = "";
  $("helpFrom").querySelector("small").textContent = h ? (h.from === "team" ? "팀 도움말" : "이 폰") : "";
  if (!h || !h.text.trim()) {
    const d = document.createElement("div");
    d.className = "h-empty";
    d.innerHTML = "<p>도움말이 아직 없습니다. PC 프로그램의 help.txt를 불러오거나 직접 적어 두면, 줄마다 적힌 키를 버튼으로 누를 수 있습니다.</p><p>팀 관리자가 점검 달력 앱 설정에서 올려 두면 앱을 열 때 이 폰에 들어옵니다.</p>";
    const acts = document.createElement("div");
    acts.className = "acts";
    const a = document.createElement("button"); a.className = "btn"; a.textContent = "help.txt 불러오기"; a.onclick = () => $("helpFile").click();
    const w = document.createElement("button"); w.className = "btn"; w.textContent = "직접 적기"; w.onclick = openEdit;
    acts.append(a, w);
    d.append(acts);
    body.append(d);
  } else {
    for (const it of parseHelp(h.text)) {
      if (it.type === "gap") { body.append(span("h-gap", "")); continue; }
      const row = document.createElement("div");
      row.className = "h-row";
      if (it.type === "text") { row.className = "h-text"; row.textContent = it.text; }
      else if (it.type === "link") {
        row.append(span("h-label", it.text === it.url ? "" : it.text));
        const a = document.createElement("a");
        a.href = it.url; a.target = "_blank"; a.rel = "noopener"; a.textContent = "[바로가기]";
        row.append(a);
      } else if (it.type === "cmd") {
        row.append(span("h-label", it.label));
        for (const k of it.keys) row.append(keyButton(k));
      } else {
        if (it.num) row.append(span("h-num", it.num));
        for (const k of it.keys) row.append(keyButton(k));
        if (it.desc) row.append(span("h-desc", it.desc));
      }
      body.append(row);
    }
  }
  paintHelpState();
}

function saveOwnHelp(text, src) {
  localStorage.setItem(HELP_KEY, JSON.stringify({ text, src, at: Date.now() }));
  paintHelp();
}
$("helpFile").onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (f.size > 200000) { toast("도움말 파일이 너무 큽니다"); return; }
  saveOwnHelp(decodeHelp(new Uint8Array(await f.arrayBuffer())), f.name);
  if (!helpOpenNow()) { S.helpOpen = true; saveSettings(); paintHelpOpen(); }
  $("editSheet").hidden = true;
  toast(`${f.name}을(를) 이 폰에 넣었습니다`);
};
function openEdit() {
  const h = readHelp(localStorage);
  $("helpText").value = h ? h.text : "";
  $("setSheet").hidden = true;
  $("editSheet").hidden = false;
}
$("helpEdit").onclick = openEdit;
$("helpWrite").onclick = openEdit;
$("helpLoad").onclick = () => $("helpFile").click();
$("editFile").onclick = () => $("helpFile").click();
$("editSave").onclick = () => { saveOwnHelp($("helpText").value, "이 폰에서 적음"); $("editSheet").hidden = true; toast("도움말을 이 폰에 저장했습니다"); };
$("helpTeam").onclick = () => { localStorage.removeItem(HELP_KEY); paintHelp(); toast("팀 도움말로 되돌렸습니다"); };
$("helpDel").onclick = () => { if (confirm("이 폰에 넣은 도움말을 지울까요?")) { localStorage.removeItem(HELP_KEY); paintHelp(); } };

function paintHelpState() {
  const own = localStorage.getItem(HELP_KEY) !== null;
  let team = null;
  try { team = JSON.parse(localStorage.getItem(TEAM_HELP_KEY)); } catch (e) { team = null; }
  const h = readHelp(localStorage);
  $("helpState").textContent = !h ? "없음. help.txt를 불러오거나 직접 적어 두세요."
    : h.from === "team" ? `팀 도움말 (${h.src || "점검 달력 설정"})을 쓰는 중`
    : `이 폰 도움말 (${h.src || ""})을 쓰는 중${team ? " · 팀 도움말도 있음" : ""}`;
  $("helpTeam").hidden = !(own && team);
  $("helpDel").hidden = !own;
}
addEventListener("storage", (e) => { if (e.key === HELP_KEY || e.key === TEAM_HELP_KEY) paintHelp(); });

// ── 저장 (PC '파라미터 저장') ──
const pad = (n) => String(n).padStart(2, "0");
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const when = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
function record() {
  const d = new Date();
  const conn = port ? `${mode} ${MODES[mode]}bps 8N1 · ${port.label}` : "연결 안 됨";
  const head = [`CPI 터미널 화면 기록 (웹 ${VERSION})`, `저장: ${when(d)}`, `연결: ${conn}`, "----"];
  const text = head.join("\r\n") + "\r\n" + term.text().replace(/\n/g, "\r\n") + "\r\n";
  return { name: `CPI_${mode || "기록"}_${stamp(d)}.txt`, text };
}
$("btnSave").onclick = () => {
  const n = term.text() ? term.text().split("\n").length : 0;
  $("saveInfo").textContent = n ? `화면 ${n}줄을 텍스트 파일로 남깁니다.` : "화면이 비어 있습니다.";
  $("saveShare").hidden = !nav.share;
  $("saveSheet").hidden = false;
};
$("saveFile").onclick = () => {
  const r = record();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([r.text], { type: "text/plain;charset=utf-8" }));
  a.download = r.name;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast(`${r.name} 저장`);
};
$("saveShare").onclick = async () => {
  const r = record();
  const file = new File([r.text], r.name, { type: "text/plain" });
  try {
    if (nav.canShare && nav.canShare({ files: [file] })) await nav.share({ files: [file], title: r.name });
    else await nav.share({ title: r.name, text: r.text });
  } catch (e) { if (e.name !== "AbortError") toast("보내지 못했습니다"); }
};
$("saveCopy").onclick = async () => {
  try { await nav.clipboard.writeText(record().text); toast("복사했습니다"); } catch (e) { toast("복사하지 못했습니다"); }
};

// ── 설정 창 ──
function pressed(el, on) { el.setAttribute("aria-pressed", String(!!on)); }
function paintSettings() {
  for (const b of $("setTransport").children) pressed(b, b.dataset.v === S.transport);
  for (const b of $("setInput").children) pressed(b, b.dataset.v === S.input);
  for (const b of $("setGap").children) pressed(b, Number(b.dataset.v) === S.gap);
  pressed($("setEnter"), S.enter);
  pressed($("setBlank"), S.blank);
  pressed($("setVib"), S.vib);
  pressed($("setLoop"), S.loop);
  $("setTransport").querySelector('[data-v="usb"]').disabled = !nav.usb;
  $("setTransport").querySelector('[data-v="serial"]').disabled = !nav.serial;
  const t = pickTransport(S.transport);
  $("transportNote").textContent = (t === "usb" ? "지금: USB 케이블 칩을 크롬이 직접 다룹니다 (FTDI·CH340·CP210x·PL2303·CDC)."
    : t === "serial" ? "지금: 컴퓨터의 시리얼(COM) 포트를 씁니다 (PC 크롬·엣지)."
    : "이 브라우저는 USB·시리얼 연결을 지원하지 않습니다. 안드로이드 크롬이나 PC 크롬·엣지에서 여세요.")
    + " 바꾼 방식은 다음 연결부터 씁니다.";
  paintHelpState();
}
$("btnSet").onclick = () => { paintSettings(); $("setSheet").hidden = false; };
for (const sh of document.querySelectorAll(".sheet")) {
  sh.addEventListener("click", (e) => { if (e.target === sh || e.target.hasAttribute("data-close")) sh.hidden = true; });
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") for (const sh of document.querySelectorAll(".sheet")) sh.hidden = true; });
$("setTransport").onclick = (e) => { const v = e.target.dataset?.v; if (!v) return; S.transport = v; saveSettings(); paintSettings(); if (!port) idleStatus(); };
$("setInput").onclick = (e) => { const v = e.target.dataset?.v; if (!v) return; S.input = v; saveSettings(); paintSettings(); paintInput(); };
$("setGap").onclick = (e) => { const v = e.target.dataset?.v; if (v === undefined) return; S.gap = Number(v); saveSettings(); paintSettings(); };
$("setEnter").onclick = () => { S.enter = !S.enter; saveSettings(); paintSettings(); };
$("setBlank").onclick = () => { S.blank = !S.blank; saveSettings(); paintSettings(); };
$("setVib").onclick = () => { S.vib = !S.vib; saveSettings(); paintSettings(); };
$("setLoop").onclick = async () => {
  S.loop = !S.loop;
  saveSettings();
  paintSettings();
  if (port) await closePort(true);
  idleStatus();
};
function paintFont() { document.documentElement.style.setProperty("--fs", S.fs + "px"); }
$("fsDown").onclick = () => { S.fs = Math.max(10, S.fs - 1); saveSettings(); paintFont(); redraw(); };
$("fsUp").onclick = () => { S.fs = Math.min(24, S.fs + 1); saveSettings(); paintFont(); redraw(); };
$("aboutLine").textContent = `웹 ${VERSION} · PC 프로그램 CPIx Serial Terminal V1.001과 같은 통신: CPIK 9600bps, CPIW 38400bps, 8비트·패리티 없음·스톱 1, 흐름 제어 없음. Enter는 CR, ⌫는 BS로 보냅니다.`;

// ── 시작 ──
paintFont();
paintInput();
paintHelpOpen();
paintHelp();
paintModes();
idleStatus();
$("termHint").textContent = "CPIK(9600) 또는 CPIW(38400)를 누르면 연결됩니다. 보드가 보내는 글자가 여기에 나옵니다.";
redraw();
if ("serviceWorker" in nav) nav.serviceWorker.register("sw.js").catch(() => {});

// 시험용 (브라우저 시험에서 상태 확인)
window.cpiDebug = { term, get port() { return port; }, get mode() { return mode; }, S };
