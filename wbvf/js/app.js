// WBVF 키패드 (웹) — 갤럭시 폰 크롬에서 USB-RS232(FTDI) 케이블로 현대 WBVF 제어반에 접속
// 통신 규칙·키 보내기·LCD 해석·현장 기록은 안드로이드 앱 0.5.2와 같음
// 웹에만 있는 것: 조합 키(ESC+ENT, ▲+ENT), LCD에 뜬 에러의 설명(조건·동작·점검), I/O 표 줄의 비트별 신호 이름,
//   키가 안 먹는 보드 시험(통신 형식·받기 오류 수·직접 보내기·값 차례로 보내기),
//   테스트 모드(케이블 없이 키를 눌러 현장 기록의 I/O 화면 넘겨 보기)
import { LcdParser, isIcon, levelMask, ICON_UP, ICON_DOWN, toHex } from "./lcd.js";
import { ScreenHistory } from "./history.js";
import { fileName, recordText, formatTime, clockParts } from "./record.js";
import { FtdiPort, FTDI_VENDOR_ID, chipName, chipModel, formatName, errorTotal } from "./ftdi.js";
import { KeySender, releaseBytes, KEY_MODES } from "./sender.js";
import { BoardWatch, QuietEscWatch, LINE1_MENU_BOARDS, QUIET_ESC_MS, doorMenuArrow } from "./board.js";
import { findErrors, lookup, buildIndex, readTable, normName, nameFits, exportText, parseText, mergeNotes, FIELDS, EMPTY_INDEX } from "./errors.js";
import { buildIo, findIo, cellOf, diffBits, termOf, mentions, ioKey, EMPTY_IO } from "./io.js";
import { Probe, PRESETS, parseHex, parseTemplate, hex as hexOf } from "./probe.js";
import { IoTest, KEY_NAMES, END as TEST_END } from "./iotest.js";

const TABLE_KEY = "wbvf.errTable"; // 점검 달력 앱(team.js)이 팀 서버에서 받아 넣음

const APP_VERSION = "웹 2.1";
const LOG_MAX = 300;
const SAVE_LOG_MAX = 4000;
const NEW_SITE_GAP_MS = 10 * 60 * 1000; // 오래 끊겼다 다시 접속하면 새 현장
const SITE_KEEP_MS = 3 * 60 * 60 * 1000; // 3시간 안에 쓴 현장 이름은 미리 채움
const NO_REPLY_MS = 3000;

const $ = (id) => document.getElementById(id);
const app = $("app");
const usbOk = "usb" in navigator && window.isSecureContext;

// ---------------------------------------------------------------- 설정 (이 폰에만 저장)
const DEFAULTS = { baud: 115200, format: "8N1", keyMode: "auto", pollEnabled: true, pulseMode: true, pulseMs: 200, vibrate: true, oneRow: false, combo: true, layout: "auto", showLog: false, lcdScale: 1, keyScale: 1,
  probeMode: false, probePreset: "panel", probePress: "20 ??", probeRelease: "00 31", probeFrom: 0 };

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
// 웹 1.8: 설정 맨 위 '연결 보드'(자동·제어반·도어 컨트롤). 전에 시험하며 고른 키 방식·통신 형식은 한 번 자동·8N1로 되돌림
//   (한 바이트로 한 번에 하나씩 보내면 8N1·8N2는 선 모양이 같음. 2026-12-16 CTW3S2는 8N2, 제어반은 8N1에서 동작 확인)
if (settings.keyModeVer !== 3) {
  settings.keyMode = "auto";
  settings.format = "8N1";
  settings.keyModeVer = 3;
  saveSettings();
}
if (!KEY_MODES.includes(settings.keyMode)) settings.keyMode = "auto";

// ---------------------------------------------------------------- 상태
const parser = new LcdParser();
const history = new ScreenHistory();
const boardWatch = new BoardWatch(); // 화면 글자로 도어 보드인지 알아봄 (키 방식 '자동')
const quietEsc = new QuietEscWatch(); // 도어 보드: ESC 뒤 보드가 아무것도 안 보내면 안내 (board.js)
let quietEscToastAt = -Infinity;
let mainMenuHintShown = false; // 접속마다 한 번: 메인 메뉴 화살표를 처음 붙일 때 안내
let doorKey = 0; // 마지막으로 보낸 키 값 (메인 메뉴 화살표용, parser.markWrites 와 함께 바뀜)
let port = null;
let chip = "";
let state = "IDLE"; // IDLE, NO_DEVICE, CONNECTING, CONNECTED, ERROR, DEMO, TEST
let message = "";
let lastRxAt = 0;
let lastDisconnectAt = 0;
let tickTimer = 0;
let wakeLock = null;
let demo = null; // 체험 재생 { i, timer } 또는 테스트 모드 { test }
const logLines = [];
const saveLog = [];
let saveLogDropped = 0;

const sender = new KeySender((bytes, log, note, keyCode = 0) => { // keyCode: 키 값이면 그 키, 뗌·접속 신호면 0
  const p = port;
  if (!p) return;
  if (note === "길게") buzz(VIBE_HOLD);
  if (keyCode && log) { // 이 키 뒤로 보드가 어느 줄을 썼는지 새로 셈 (메인 메뉴 화살표)
    doorKey = keyCode;
    parser.markWrites();
    renderLcd();
  }
  p.write(bytes)
    .then(() => {
      if (keyCode) flashKey(keyCode, "sent", SENT_FLASH_MS);
      if (keyCode === 1 && log && line1MenuBoard()) {
        quietEsc.sent(performance.now());
        setTimeout(checkQuietEsc, QUIET_ESC_MS + 20);
      } else if (keyCode && keyCode !== 1) quietEsc.cancel();
      // 키 시험 줄을 켜면 접속 신호·계속 누름 재전송도 남김 (보드가 무엇을 받았는지 다 보이게)
      if (log) addLog("TX " + toHex(bytes) + (note ? ` (${note})` : ""));
      else if (settings.probeMode) addLog("TX " + toHex(bytes) + (keyCode ? " (계속 누름)" : " (접속 신호)"));
    })
    .catch((e) => {
      addLog("TX 실패: " + (e.message || e.name));
      if (!keyCode) return;
      flashKey(keyCode, "fail", FAIL_FLASH_MS);
      buzz(VIBE_FAIL);
      toast("키를 보내지 못했습니다. 케이블을 확인하세요");
    });
}, settings);

// 키 시험: 값 차례로 보내기 (화면이 바뀌면 멈춤)
const probe = new Probe((bytes, note) => {
  const p = port;
  if (!p) return;
  p.write(bytes)
    .then(() => addLog("TX " + toHex(bytes) + ` (${note})`))
    .catch((e) => addLog("TX 실패: " + (e.message || e.name)));
});
let probeBase = ""; // 시작·이어 갈 때의 화면 (이것과 달라지면 멈춤)
let probeHit = null; // { at, values:[...] } 화면이 바뀌어 멈춘 때
let probeHits = 0;
let probeCheck = 0;
let errLogged = 0; // 마지막으로 로그에 남긴 받기 오류 수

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
let lcdMark = false; // 마지막으로 그린 화면에 메인 메뉴 화살표가 있었는지
function renderLcd() {
  if (lcdPending) return;
  lcdPending = true;
  requestAnimationFrame(() => {
    lcdPending = false;
    const lines = parser.lines();
    const mark = menuArrowOn();
    lcdMark = mark;
    lines.forEach((line, r) => {
      for (let col = 0; col < 20; col++) {
        const cell = cells[r * 20 + col];
        let ch = line[col] || " ";
        let cls = ch === "⓪" || ch === "⑤" ? "num" : "";
        // 도어 보드 메인 메뉴: 고른 메뉴(1줄) 끝 빈칸에 웹이 붙인 화살표 (보드가 보낸 글자가 아니라 색을 달리함)
        if (mark && r === 0 && col === 19 && ch === " ") { ch = "←"; cls = "mark"; }
        if (cell.ch === ch + cls) continue;
        cell.ch = ch + cls;
        cell.el.className = cls;
        if (isIcon(ch)) cell.el.innerHTML = iconSvg(ch);
        else cell.el.textContent = ch;
      }
    });
    $("lcdWrap").setAttribute("aria-label", "LCD: " + lines.map((l) => l.trimEnd()).join(" / ") + (mark ? " (1줄 선택됨)" : ""));
    renderErrors(lines);
  });
}

// ---------------------------------------------------------------- 에러 설명 (LCD 바로 아래)
// 에러표는 점검 달력 앱에 팀원으로 로그인하면 받아 두는 것(wbvf.errTable), 폰에서 적은 설명은 wbvf.errNotes
let errNotes = load("wbvf.errNotes", {});
const saveErrNotes = () => store("wbvf.errNotes", errNotes);
let errTable = null;
let errIndex = EMPTY_INDEX;
let ioIdx = EMPTY_IO; // I/O 신호표 (에러표 파일에 함께 들어옴)
function loadErrTable() {
  try { errTable = readTable(localStorage.getItem(TABLE_KEY)); } catch (e) { errTable = null; }
  errIndex = buildIndex(errTable ? errTable.list : []);
  ioIdx = buildIo(errTable && errTable.io);
}
loadErrTable();
// 다른 창(점검 달력 앱)에서 에러표를 받거나 지우면 바로 반영
addEventListener("storage", (e) => {
  if (e.key === TABLE_KEY || e.key === null) { loadErrTable(); renderErrors(parser.lines(), true); }
  if (e.key === "wbvf.errNotes") { errNotes = load("wbvf.errNotes", {}); renderErrors(parser.lines(), true); }
});
let errShown = [];
let errSig = null;
let ioShown = [];
let ioSel = null; // 누른 I/O 칸 { k: 줄 이름, bit: 8~1 } → 에러표에서 그 신호가 나오는 곳
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// 보드는 한 화면을 여러 조각으로 그림(이름 줄 → 16~50ms 뒤 CODE 줄). 그리는 도중 모습(ER_SAFEP_SW, 이전 CODE 번호)에
// 설명이 깜빡이거나 잘못 붙지 않게, 에러 줄이 바뀌면 ERR_SETTLE_MS 동안 그대로일 때 바꿈
const ERR_SETTLE_MS = 150;
let errWait = 0;
let errWaitSig = null;
const errSigOf = (found, ios) => found.map((e) => e.name + "/" + e.num + "/" + e.cut + "/" + e.state).join(",") +
  "|" + ios.map((x) => x.k + "=" + (x.bits || x.value)).join(",");
function renderErrors(lines, force) {
  const found = findErrors(lines);
  const ios = findIo(lines, ioIdx);
  const sig = errSigOf(found, ios);
  if (!force) {
    if (sig === errSig) { clearTimeout(errWait); errWaitSig = null; return; }
    if (sig !== errWaitSig) {
      errWaitSig = sig;
      clearTimeout(errWait);
      errWait = setTimeout(() => { errWaitSig = null; renderErrors(parser.lines(), true); }, ERR_SETTLE_MS);
    }
    return;
  }
  clearTimeout(errWait);
  errWaitSig = null;
  errSig = sig;
  // ER_ 없이 [번호]로 끝나는 줄은 에러표에 맞는 이름이 있을 때만
  const errs = found.map((e) => ({ ...e, hit: lookup(e, errNotes, errIndex) })).filter((e) => !e.maybe || e.hit);
  errShown = errs;
  const ioKeys = ios.map((x) => ioKey(x.row.k)).join(",");
  const newIo = ioKeys !== ioShown.map((x) => ioKey(x.row.k)).join(",");
  ioShown = ios;
  const box = $("errBox");
  box.hidden = errs.length === 0 && ios.length === 0;
  app.dataset.err = box.hidden ? "off" : "on";
  box.innerHTML = ios.map(ioHtml).join("") + errs.map((e, i) => {
    const hit = e.hit;
    const entry = hit && hit.entry;
    // 제목은 LCD에 보이는 이름. 매뉴얼 이름이 다르면(INSPECTION_ON ↔ INSPECT_SWITCH_ON) 꼬리표로
    const name = e.cut && entry ? entry.n : e.name;
    const other = entry && !nameFits(e.name, entry.n) ? entry.n : "";
    const num = e.num || (entry ? String(entry.c) : "");
    const head = `<div class="err-head"><span class="err-name">${esc(name)}</span>` +
      (num ? `<span class="err-num">(${esc(num)})</span>` : "") +
      (entry && entry.t ? `<span class="err-tag">${esc(entry.t)}</span>` : "") +
      (e.state ? `<span class="err-tag">${esc(e.state)}</span>` : "") +
      (other ? `<span class="err-tag">매뉴얼: ${esc(other)}</span>` : "") +
      (hit ? `<button type="button" class="text" data-edit="${i}">고치기</button>` : "") + "</div>";
    if (!hit) {
      const why = errTable
        ? "에러표에 없는 에러입니다. 적어 두면 다음부터 여기에 바로 나옵니다."
        : "에러표를 아직 받지 않았습니다. 점검 달력 앱에 팀원으로 로그인하면 이 폰에 받아 둡니다.";
      return `<article class="err">${head}<p class="empty">${why}</p>` +
        `<button type="button" class="ghost" data-edit="${i}">설명 적기</button></article>`;
    }
    const rows = FIELDS.filter(([k]) => (hit.note[k] || "").trim())
      .map(([k, label]) => `<dt>${label}</dt><dd>${esc(hit.note[k].trim())}</dd>`).join("");
    return `<article class="err">${head}<dl>${rows}</dl>${hit.own ? '<p class="err-own">이 폰에서 고친 설명</p>' : ""}</article>`;
  }).join("");
  if (newIo && ios.length) box.scrollTop = 0; // INPUT_1 → INPUT_2 로 넘기면 표가 보이게 맨 위로
}
$("errBox").addEventListener("click", (e) => {
  const b = e.target.closest("[data-edit]");
  if (b) openErr(errShown[Number(b.dataset.edit)]);
  const bit = e.target.closest("[data-bit]");
  if (bit) {
    const x = ioShown[Number(bit.dataset.io)];
    if (!x) return;
    const k = ioKey(x.row.k);
    const n = Number(bit.dataset.bit);
    ioSel = ioSel && ioSel.k === k && ioSel.bit === n ? null : { k, bit: n };
    renderErrors(parser.lines(), true);
    // 펼친 설명이 아래로 가려지면 그만큼만 내림 (상자 안에서만)
    const box = $("errBox");
    const more = box.querySelector(".io-more");
    if (more) {
      const b = box.getBoundingClientRect();
      const m = more.getBoundingClientRect();
      if (m.bottom > b.bottom) box.scrollTop += Math.min(m.bottom - b.bottom, m.top - b.top);
    }
  }
});

// ---------------------------------------------------------------- I/O 표 줄 (INPUT_1: 11010000 → 비트별 신호 이름)
// 왼쪽 글자가 8번 비트. (1)/(0)은 매뉴얼 표기(동작 시 High/Low) 그대로 보여 주고, 동작·정지 판정은 하지 않음
const IO_MORE_MAX = 6;
function ioHtml(x, i) {
  const r = x.row;
  const head = `<div class="io-head"><span class="io-name">${esc(x.k)}</span>` +
    (x.bits ? `<span class="io-bits">${esc(x.bits)}</span>` : `<span class="io-val">${esc(x.value)}${x.unit ? " " + esc(x.unit) : ""}</span>`) +
    (r.g ? `<span class="io-tag">${esc(r.g)}</span>` : "") +
    (r.p ? `<span class="io-tag" title="${esc(ioIdx.src)}">p${esc(r.p)}</span>` : "") + "</div>";
  if (!x.bits) {
    const alt = r.alt && r.alt.d && r.alt.d !== r.d ? `<p class="io-note">p${esc(r.alt.p)} 표: ${esc(r.alt.d)}</p>` : "";
    return `<article class="io">${head}<p class="io-d">${esc(r.d)}</p>${alt}</article>`;
  }
  const k = ioKey(r.k);
  const cells = r.b.map(cellOf);
  const grid = cells.map((c, j) => {
    const bit = 8 - j;
    const v = x.bits[j];
    const cls = "bit" + (v === "1" ? " on" : "") + (c.name ? "" : " none") + (ioSel && ioSel.k === k && ioSel.bit === bit ? " sel" : "");
    const inner = `<span class="b-top"><span class="b-no">${bit}</span><span class="b-val">${v}</span></span>` +
      `<span class="b-name">${c.name ? esc(c.name) : "·"}${c.act ? `<small>(${c.act})</small>` : ""}</span>` +
      (c.sub ? `<span class="b-sub">${esc(c.sub)}</span>` : "");
    return c.name
      ? `<button type="button" class="${cls}" data-io="${i}" data-bit="${bit}" aria-label="${bit}번 ${esc(c.name)} 값 ${v}">${inner}</button>`
      : `<div class="${cls}" aria-label="${bit}번 이름 없음 값 ${v}">${inner}</div>`;
  }).join("");
  const notes = [];
  if (!cells.some((c) => c.name)) notes.push(`매뉴얼 표(p${r.p})에 이 줄의 신호 이름이 없습니다.`);
  else notes.push((cells.some((c) => c.act) && ioIdx.legend ? ioIdx.legend + " · " : "") + "칸을 누르면 에러표에서 그 신호가 나오는 곳");
  for (const c of cells) {
    const t = termOf(c.name, ioIdx.terms);
    if (t) notes.push(`${c.name}${t.o ? ` (${t.o})` : ""}: ${t.d} · p${t.p}`);
  }
  const diff = diffBits(r);
  if (diff.length) notes.push(`p${r.alt.p} 표는 다름: ` + diff.map((d) => `${d.bit}번 ${d.alt || "빈칸"}`).join(", "));
  let more = "";
  if (ioSel && ioSel.k === k) {
    const c = cells[8 - ioSel.bit];
    if (c && c.name) {
      const hits = mentions(c.name, r.k, errTable ? errTable.list : [], [...ioIdx.rows.values()].map((y) => y.k));
      const list = hits.slice(0, IO_MORE_MAX).map((h) =>
        `<li><b>${esc(h.n)}</b> <span class="io-c">(${esc(h.c)})</span>${h.t ? ` <span class="io-c">${esc(h.t)}</span>` : ""}` +
        h.lines.slice(0, 2).map((l) => `<span class="io-l">${esc(l)}</span>`).join("") + "</li>").join("");
      more = `<div class="io-more"><p><b>${esc(c.name)}</b> · ${esc(r.k)} ${ioSel.bit}번 = ${x.bits[8 - ioSel.bit]}` +
        (c.act ? ` · 매뉴얼 표기 (${c.act})` : "") + "</p>" +
        (hits.length ? `<p class="io-c">에러표에서 이 신호가 나오는 곳 ${hits.length}개</p><ul>${list}</ul>` +
          (hits.length > IO_MORE_MAX ? `<p class="io-c">외 ${hits.length - IO_MORE_MAX}개</p>` : "")
          : `<p class="io-c">${errTable ? "에러표에 이 신호 이름이 나오는 곳이 없습니다." : "에러표가 없습니다."}</p>`) + "</div>";
    }
  }
  return `<article class="io">${head}<div class="bits">${grid}</div>${more}` +
    notes.map((n) => `<p class="io-note">${esc(n)}</p>`).join("") + "</article>";
}

const dlgErr = $("dlgErr");
let errEditing = null;
function openErr(err) {
  if (!err) return;
  const hit = lookup(err, errNotes, errIndex);
  const entry = hit && hit.entry;
  const key = hit ? hit.key : err.name;
  errEditing = key;
  const n = hit ? hit.note : {};
  $("errTitle").textContent = entry ? `${entry.n} (${entry.c})` : key;
  $("errCond").value = n.cond || "";
  $("errAct").value = n.act || "";
  $("errCheck").value = n.check || "";
  const own = !!(hit && hit.own);
  $("btnErrReset").hidden = !(own && entry);
  $("btnErrDelete").hidden = !(own && !entry);
  $("errNote").textContent = (err.cut && !entry ? "LCD 끝에서 이름이 잘렸을 수 있습니다.\n" : "") +
    (own && entry ? "이 폰에서 고친 설명입니다. '에러표대로'를 누르면 되돌립니다."
      : own ? "이 폰에 적은 설명입니다."
      : entry ? `에러표(${errTable.src || "팀"}) 설명입니다. 고치면 이 폰에만 저장됩니다.`
      : "이 폰에만 저장됩니다. 설정 > '에러 설명 나누기'로 다른 폰에 보낼 수 있습니다.");
  dlgErr.showModal();
}
function closeErr(msg) {
  dlgErr.close();
  errEditing = null;
  renderErrors(parser.lines(), true);
  if (msg) toast(msg);
}
function dropOwn(key) {
  for (const k of Object.keys(errNotes)) if (normName(k) === normName(key)) delete errNotes[k];
}
$("formErr").addEventListener("submit", (e) => e.preventDefault());
$("btnErrCancel").addEventListener("click", () => dlgErr.close());
$("btnErrSave").addEventListener("click", () => {
  const k = errEditing;
  if (!k) return;
  const n = { cond: $("errCond").value.trim(), act: $("errAct").value.trim(), check: $("errCheck").value.trim() };
  if (n.cond || n.act || n.check) errNotes = mergeNotes(errNotes, { [k]: n }, errIndex).own; // 에러표와 같으면 따로 두지 않음
  else dropOwn(k); // 다 비우면 지움 (에러표가 있으면 에러표대로)
  saveErrNotes();
  closeErr("에러 설명을 저장했습니다");
});
$("btnErrReset").addEventListener("click", () => {
  dropOwn(errEditing);
  saveErrNotes();
  closeErr("에러표 설명으로 되돌렸습니다");
});
$("btnErrDelete").addEventListener("click", () => {
  dropOwn(errEditing);
  saveErrNotes();
  closeErr("에러 설명을 지웠습니다");
});

// 에러 설명 나누기: 이 폰에서 적은 설명만 글로 복사·보내기, 받은 글 붙여 넣어 가져오기 (에러표는 팀 서버로 받음)
const dlgErrShare = $("dlgErrShare");
function ownText() {
  return exportText(errNotes);
}
$("btnErrShare").addEventListener("click", () => {
  $("errShareText").value = ownText();
  $("errShareText").placeholder = "이 폰에서 적은 설명이 아직 없습니다. 받은 글이 있으면 여기에 붙여 넣고 '가져오기'를 누르세요.";
  $("btnErrShareSend").hidden = !navigator.share;
  dlgErrShare.showModal();
});
$("formErrShare").addEventListener("submit", (e) => e.preventDefault());
$("btnErrShareClose").addEventListener("click", () => dlgErrShare.close());
$("btnErrShareCopy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("errShareText").value); toast("에러 설명을 복사했습니다"); }
  catch (e) { toast("복사하지 못했습니다"); }
});
$("btnErrShareSend").addEventListener("click", async () => {
  try { await navigator.share({ title: "WBVF 에러 설명", text: $("errShareText").value }); }
  catch (e) { if (e.name !== "AbortError") toast("보내지 못했습니다"); }
});
$("btnErrImport").addEventListener("click", () => {
  const got = parseText($("errShareText").value);
  if (!Object.keys(got).length) { toast("읽을 설명이 없습니다. ER_ 이름 줄 아래에 조건: 동작: 점검: 을 적으세요"); return; }
  const r = mergeNotes(errNotes, got, errIndex);
  errNotes = r.own;
  saveErrNotes();
  renderErrors(parser.lines(), true);
  $("errShareText").value = ownText();
  toast(r.added + r.changed ? `가져왔습니다: 새로 ${r.added}개, 바뀐 것 ${r.changed}개` : "이미 같은 설명입니다");
});
function errTableText() {
  if (!errTable) return "팀 에러표: 아직 없음. 점검 달력 앱에 팀원으로 로그인하면 이 폰에 받아 둡니다(관리자가 올린 뒤).";
  const mine = Object.keys(errNotes).length;
  return `팀 에러표: ${errTable.list.length}개 · ${errTable.src || "팀"}` +
    (ioIdx.size ? `\nI/O 신호표: ${ioIdx.size}줄 · ${ioIdx.src || "팀"}` : "\nI/O 신호표: 없음 (관리자가 신호표가 든 에러표 파일을 올리면 받음)") +
    (mine ? `\n이 폰에서 적거나 고친 설명: ${mine}개` : "");
}
function sizeLcd() {
  const wrap = $("lcdWrap");
  const inner = wrap.clientWidth - 28;
  let cw = (inner / 20) * settings.lcdScale;
  // 폴드 펼친 화면·가로 화면은 폭만 보면 LCD가 너무 커져 에러 설명 자리가 없음 → 높이로도 제한
  // (에러가 뜨든 말든 같은 크기라 키와 LCD가 움직이지 않음)
  const lay = app.dataset.layout;
  if (lay !== "tall") {
    const maxH = lay === "wide" ? $("left").clientHeight * 0.6 : app.clientHeight * 0.3;
    const rest = $("clock").offsetHeight + 8 + 26; // 시계줄 + 위아래 여백
    cw = Math.min(cw, (maxH - rest) / (4 * 1.3 / 0.72));
  }
  cw = Math.max(4, cw);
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
  quietEsc.cancel();
  const changed = parser.feed(bytes);
  // 화면이 그대로여도(보드가 같은 화면을 다시 보냄) 도어 보드를 본 것으로 셈 — 안 그러면 10초 뒤 제어반 방식으로 바뀜
  boardWatch.see(parser.lines(), performance.now());
  if (changed) {
    updateBoard();
    renderLcd();
    if (!demo) history.record(Date.now(), parser.lines());
    if (probe.running) watchProbe(performance.now());
  } else if (menuArrowOn() !== lcdMark) renderLcd(); // 같은 글을 다시 써도 메인 메뉴 화살표는 붙임
  if (!demo) hintDoorMainMenu();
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
    TEST: ["--warn", "테스트 모드"],
    IDLE: ["--idle", "연결 안 됨"],
  };
  const [color, title] = map[state];
  $("dot").style.background = `var(${color})`;
  $("stTitle").textContent = title;
  // 좁은 화면(접은 폴드)에서도 다 보이게 칩·속도는 둘째 줄에
  $("stDetail").textContent = noReply ? `${sender.board === "door" || byteKeys() ? "보드" : "제어반"} 응답 없음 · 통신속도와 케이블을 확인하세요`
    : connected && !message ? `${chip} · ${settings.baud} bps` + (formatName(settings.format) !== "8N1" ? " · " + formatName(settings.format) : "") +
      (sender.board === "door" ? " · " + boardWatch.label() : "") + (byteKeys() ? " · 한 바이트 키" : "") +
      (port && errorTotal(port.errors) ? ` · 받기 오류 ${errorTotal(port.errors)}` : "") : message;
  $("btnConnect").textContent = connected || state === "CONNECTING" ? "해제" : state === "DEMO" ? "체험 끝" : state === "TEST" ? "테스트 끝" : "접속";
  lcdEl.classList.toggle("on", connected || state === "DEMO" || state === "TEST");
  const keysOn = connected || state === "TEST";
  for (const k of document.querySelectorAll(".key")) {
    // disabled 대신 흐리게만: 접속 전에 눌러도 왜 안 되는지 알려 주려고
    k.classList.toggle("off", !keysOn);
    k.setAttribute("aria-disabled", String(!keysOn));
  }
  $("btnDemo").hidden = connected || state === "CONNECTING";
  $("btnTest").hidden = connected || state === "CONNECTING";
}
function setState(s, msg = "") {
  state = s;
  message = msg;
  renderStatus();
}
setInterval(() => { if (state === "CONNECTED") { updateBoard(); warnNotDoor(); renderStatus(); renderProbe(); logErrGrowth(); } }, 1000);
// 연결 보드를 '도어 컨트롤'로 직접 골랐는데 접속 5초가 지나도 도어 컨트롤 화면이 안 보이면 한 번 알려 줌
let notDoorCheckAt = 0;
function warnNotDoor() {
  if (!notDoorCheckAt || Date.now() < notDoorCheckAt || !lastRxAt) return;
  notDoorCheckAt = 0;
  if (settings.keyMode !== "byte" || sender.board === "door") return;
  addLog("보드: 도어 컨트롤 화면이 안 보임 · 설정에서 고른 보드는 도어 컨트롤");
  toast("도어 컨트롤 화면이 아닙니다. 제어반이면 설정 > 연결 보드를 '자동'으로");
}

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
    await p.open(settings.baud, formatName(settings.format));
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
  boardWatch.reset();
  sender.board = "";
  notDoorCheckAt = Date.now() + 5000;
  mainMenuHintShown = false;
  doorKey = 0;
  quietEsc.cancel();
  setState("CONNECTED");
  addLog(`접속: ${[chip, chipModel(device)].filter(Boolean).join(" ")}, ${settings.baud} bps, ${formatName(settings.format)}`);
  addLog("설정: " + setupText());
  errLogged = 0;
  p.start(onData, () => disconnect("ERROR", "통신이 끊겼습니다. 케이블을 확인하세요"));
  sender.reset(performance.now());
  clearInterval(tickTimer);
  tickTimer = setInterval(() => {
    const t = performance.now();
    if (probe.running) { probe.tick(t); if (!probe.running) probeEnded(); renderProbe(); }
    else sender.tick(t);
  }, 10);
  keepAwake(true);
}

async function disconnect(next = "IDLE", msg = "") {
  const p = port;
  if (!p) { setState(next, msg); return; }
  // 키 시험 중이면 뗌을 먼저 보내고 멈춤 (port 를 비우기 전에)
  if (probe.running) { probe.pause(); addLog(`키 시험 멈춤 (접속 해제) · 다음 값 ${probeNextText()}`); }
  port = null;
  p.reading = false; // 케이블이 빠질 때 받기 오류로 한 번 더 끊김 처리하지 않게
  clearInterval(tickTimer);
  // 제어반이 키를 눌린 상태로 알고 있으면 뗌 신호를 먼저
  if (sender.keyOnBoard) {
    const rel = releaseBytes(sender.mode());
    try { await p.write(rel); addLog(`TX ${toHex(rel)} (접속 해제 전 뗌)`); } catch (e) { /* 케이블이 이미 빠짐 */ }
  }
  sender.reset(performance.now());
  boardWatch.reset();
  sender.board = "";
  notDoorCheckAt = 0;
  releaseKeys();
  await p.close();
  addLog("접속 해제" + (msg ? ` (${msg})` : "") + ` · 받기 오류 ${rxErrText(p.errors)}`);
  renderProbe();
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
  if (state === "DEMO" || state === "TEST") { stopDemo(); setState("IDLE"); return; }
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
    if (!port && demo && demo.test) { pressTest(code, key); return; }
    if (!port) {
      buzz(VIBE_NOT_READY);
      toast(state === "DEMO" ? "체험 중에는 키가 동작하지 않습니다" : "케이블을 접속한 뒤 누르세요");
      return;
    }
    if ((code === 9 || code === 10) && byteKeys()) { // 숨긴 조합 키 (바뀌는 사이에 눌린 경우)
      toast("도어 컨트롤에서는 조합 키를 보내지 않습니다");
      return;
    }
    if (probe.running) { // 키 시험 중에 키를 누르면 시험은 멈추고 그 키를 보냄
      probe.pause();
      addLog(`키 시험 멈춤 (키 누름) · 다음 값 ${probeNextText()}`);
      sender.reset(performance.now());
      renderProbe();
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

// ---------------------------------------------------------------- 키 시험 (키가 안 먹는 보드)
// 통신 형식·받기 오류 수를 보여 주고, 값을 직접 보내거나 ?? 자리를 00~FF로 바꿔 차례로 보냄.
// 화면이 바뀌면 멈추고 바로 앞에 보낸 값을 보여 줌. 어떤 값이 맞는지 미리 아는 것은 없음
const PROBE_SETTLE_MS = 200;
const byteKeys = () => sender.mode() === "byte";
function keyModeText() {
  if (settings.keyMode === "panel") return "제어반 (키 20 xx, 뗌 00 31)";
  if (settings.keyMode === "byte") return "도어 컨트롤 (키 한 바이트, 뗌 00)";
  return sender.board === "door" ? `자동 → ${boardWatch.label()} (키 한 바이트, 뗌 00)` : "자동 → 제어반 (키 20 xx, 뗌 00 31)";
}
// 화면으로 알아본 보드가 바뀌면 키 방식에 반영하고 로그·알림을 한 번 남김
function updateBoard() {
  const now = performance.now();
  const b = boardWatch.changed(now);
  if (b === null) return;
  // 보드가 키를 눌린 채로 알고 있으면 원래 방식의 뗌을 먼저
  if (port && sender.keyOnBoard) port.write(releaseBytes(sender.mode())).catch(() => {});
  sender.board = b;
  quietEsc.cancel();
  applyLayout(); // 도어 컨트롤이면 조합 키 숨김
  if (!port) return;
  // 로그에는 화면 1·2줄을 그대로 (어느 보드였는지 기록에 남게)
  const head = parser.lines().slice(0, 2).map((l) => l.trim()).join(" / ");
  const sends = (byteKeys() ? "한 바이트(xx, 뗌 00)" : "제어반 방식(20 xx, 뗌 00 31)") + (settings.keyMode === "auto" ? "" : " · 설정에서 고른 보드");
  addLog(b === "door"
    ? `보드: ${boardWatch.label()} 화면 (${head}) · 키 ${sends}`
    : `보드: 도어 보드 화면이 10초 동안 없음 · 키 ${sends}`);
  if (b === "door") {
    const name = boardWatch.label();
    toast(settings.keyMode === "auto" ? `${name} 화면이라 키를 한 바이트로 보냅니다`
      : settings.keyMode === "panel" ? `${name} 화면입니다. 키가 안 먹으면 설정 > 연결 보드를 '자동'으로` : `${name} 화면입니다`);
  }
  renderStatus();
}
// ---------------------------------------------------------------- 도어 보드 메뉴 안내 (board.js 설명)
// 키를 한 바이트로 보내는 도어 보드 중 메인 메뉴를 1줄에 그리는 것을 기록으로 확인한 보드에서만
const line1MenuBoard = () => byteKeys() && sender.board === "door" && LINE1_MENU_BOARDS.includes(boardWatch.name);
// 메인 메뉴에서 고른 메뉴(1줄)에 화살표를 붙일지
const menuArrowOn = () => !!port && line1MenuBoard() && doorMenuArrow(doorKey, parser.wroteRows, parser.wroteCursorRows, parser.lines()[0]);
// ESC 뒤 보드가 아무것도 안 보냄: 메인 메뉴로 올라가고 화면은 안 바꾼 것 (키를 다시 보내지는 않음)
function checkQuietEsc() {
  if (!port || !quietEsc.check(performance.now())) return;
  addLog(`ESC 뒤 ${QUIET_ESC_MS / 1000}초 동안 받은 것 없음 · 보드가 메인 메뉴로 올라가고 화면은 안 바꾼 듯`);
  const now = performance.now();
  if (now - quietEscToastAt < 15000) return;
  quietEscToastAt = now;
  toast("화면은 그대로지만 보드는 메인 메뉴로 간 듯합니다 · ▼ 누르면 메뉴 보임 · ESC 한 번 더 = 첫 화면", 4500);
}
// 메인 메뉴 화살표를 처음 붙일 때 접속마다 한 번 알려 줌 (1줄 글은 보드가 쓴 것, 화살표는 웹이 붙인 것)
function hintDoorMainMenu() {
  if (mainMenuHintShown || !menuArrowOn()) return;
  mainMenuHintShown = true;
  addLog(`도어 보드 메인 메뉴: 1줄 '${parser.lines()[0].trim()}' 고름 · 화살표는 웹 표시`);
  toast("메인 메뉴: 1줄이 고른 메뉴입니다 (주황 ← 는 웹 표시) · ▲▼ 고르고 ENT", 4500);
}
const hex2 = (v) => (v & 255).toString(16).toUpperCase().padStart(2, "0");
const screenKey = () => parser.lines().join("\n");
function rxErrText(e) {
  return e ? `프레임 ${e.fe} · 패리티 ${e.pe} · 넘침 ${e.oe} · 끊김 ${e.bi}` : "없음";
}
function setupText() {
  return [
    `통신 형식 ${formatName(settings.format)}`,
    `연결 보드 ${keyModeText()}`,
    `접속 신호 ${settings.pollEnabled ? `켬(1초마다 ${byteKeys() ? "00" : "00 31"})` : "끔"}`,
    `한 번 누르면 한 칸 ${settings.pulseMode ? "켬" : "끔"}`,
    settings.pulseMode ? `누름 시간 ${settings.pulseMs} ms` : "누름 시간 안 씀(기존 앱 방식)",
    `조합 키 ${settings.combo ? (byteKeys() ? "켬(도어 컨트롤이라 숨김)" : "켬") : "끔"}`,
    `키 시험 줄 ${settings.probeMode ? "켬" : "끔"}`,
  ].join(" · ");
}
function planText() {
  const rel = String(settings.probeRelease || "").trim();
  return `${String(settings.probePress).trim()}${rel ? " → " + rel : " (뗌 없음)"} · ${hex2(settings.probeFrom)}~FF`;
}
function probeNextText() {
  if (!probe.plan) return "-";
  return probe.value > probe.plan.to ? "없음(끝)" : `${hexOf(probe.bytesFor(probe.value))} (${probe.done + 1}/${probe.total})`;
}
function logErrGrowth() {
  if (!port || !settings.probeMode) return;
  const n = errorTotal(port.errors);
  if (n === errLogged) return;
  errLogged = n;
  addLog(`받기 오류 늘어남: ${rxErrText(port.errors)}`);
}
// 화면이 바뀌면 다 그려지길 잠깐 기다렸다가 시작 때 화면과 비교
function watchProbe(at) {
  if (probeCheck) return;
  probeCheck = setTimeout(() => {
    probeCheck = 0;
    if (!probe.running || screenKey() === probeBase) return;
    probe.pause();
    probeHits++;
    const values = probe.recent(at).map((x) => hexOf(x.bytes));
    probeHit = { values };
    addLog(`키 시험: 화면 바뀜 · 바로 앞에 보낸 값 ${values.join(", ")} · 다음 값 ${probeNextText()}`);
    sender.reset(performance.now());
    buzz([80, 60, 80]);
    renderProbe();
  }, PROBE_SETTLE_MS);
}
function probeEnded() {
  addLog(`키 시험 끝: ${probe.total}개 보냄 · 화면 바뀜 ${probeHits}번`);
  sender.reset(performance.now());
  buzz([40, 40, 40]);
}
function setText(id, text) {
  const el = $(id);
  if (el.textContent !== text) el.textContent = text;
}
function renderProbe() {
  const box = $("probeBox");
  box.hidden = !settings.probeMode;
  if (box.hidden) return;
  const e = port ? port.errors : null;
  const n = e ? errorTotal(e) : 0;
  setText("pbInfo", `${formatName(settings.format)} · ` + (!port ? "접속 안 됨" : n ? `받기 오류 ${rxErrText(e)}` : "받기 오류 없음"));
  $("pbInfo").classList.toggle("bad", n > 0);
  const ph = probe.phase;
  setText("pbRun", probe.running ? "멈춤" : ph === "PAUSED" ? "이어서" : "차례로 보내기");
  $("pbEnd").hidden = !(ph === "PAUSED" || ph === "END");
  let st;
  if (probe.running) {
    const last = probe.sent[probe.sent.length - 1];
    st = last ? `${hexOf(last.bytes)} 보냄 · ${last.value - probe.plan.from + 1}/${probe.total}` : "시작";
  } else if (ph === "PAUSED") st = `멈춤 · 다음 ${probeNextText()}`;
  else if (ph === "END") st = `끝 · ${probe.total}개 보냄 · 화면 바뀜 ${probeHits}번`;
  else st = planText();
  setText("pbState", st);
  const hit = probeHit && (ph === "PAUSED" || ph === "END");
  $("pbHit").hidden = !hit;
  if (hit) setText("pbHitText", `화면이 바뀜 ← 바로 앞에 보낸 값: ${probeHit.values.map((v) => v.replace(/ /g, "\u00A0")).join(", ")}(마지막). 하나씩 '보내기'로 다시 확인하세요`);
}
$("pbRun").addEventListener("click", () => {
  const now = performance.now();
  if (probe.running) {
    probe.pause();
    addLog(`키 시험 멈춤 (직접) · 다음 값 ${probeNextText()}`);
    sender.reset(now);
  } else if (!port) {
    toast("케이블을 접속한 뒤 시험하세요");
  } else if (sender.phase !== "IDLE") {
    toast("키를 뗀 뒤 다시 누르세요");
  } else if (probe.phase === "PAUSED") {
    probeBase = screenKey();
    probeHit = null;
    probe.resume(now);
    addLog(`키 시험 이어서 · ${probeNextText()}`);
  } else {
    const err = probe.start({ press: settings.probePress, release: settings.probeRelease, from: settings.probeFrom, to: 255, pressMs: settings.pulseMs }, now);
    if (err) { toast(err); return; }
    probeBase = screenKey();
    probeHit = null;
    probeHits = 0;
    addLog(`키 시험 시작: ${planText()} · 누름 ${settings.pulseMs} ms · 쉼 ${probe.plan.gapMs} ms · ${formatName(settings.format)}`);
  }
  renderProbe();
});
$("pbEnd").addEventListener("click", () => {
  probe.stop();
  probeHit = null;
  addLog("키 시험 그만");
  sender.reset(performance.now());
  renderProbe();
});
$("pbSend").addEventListener("click", () => {
  const b = parseHex($("pbHex").value);
  if (!b) { toast("16진수로 적으세요 (예: 20 04)"); return; }
  if (!port) { toast("케이블을 접속한 뒤 보내세요"); return; }
  if (probe.running) { toast("차례로 보내기를 멈춘 뒤 보내세요"); return; }
  const p = port;
  p.write(b)
    .then(() => { addLog("TX " + toHex(b) + " (직접)"); toast(`${hexOf(b)} 보냄`); })
    .catch((e) => { addLog("TX 실패: " + (e.message || e.name)); toast("보내지 못했습니다. 케이블을 확인하세요"); });
  store("wbvf.probeHex", $("pbHex").value);
});
$("pbHex").value = load("wbvf.probeHex", "");
$("pbClose").addEventListener("click", () => {
  if (probe.running || probe.phase === "PAUSED") { probe.stop(); addLog("키 시험 그만 (줄 끔)"); sender.reset(performance.now()); }
  probeHit = null;
  settings.probeMode = false;
  saveSettings();
  if (port) addLog("설정 바꿈: " + setupText());
  applyLayout();
});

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
  // 도어 컨트롤(한 바이트 키)에선 조합 키를 숨김: 보드가 두 키를 따로 처리해 화면이 겹치고 FACTORY 메뉴까지 들어간 기록 (board.js)
  app.dataset.combo = settings.combo && !byteKeys() ? "on" : "off";
  const ks = Number(settings.keyScale);
  app.style.setProperty("--key-scale", String(ks >= 0.6 && ks <= 1.6 ? ks : 1));
  app.dataset.log = settings.showLog ? "on" : "off";
  $("hint").hidden = settings.showLog || settings.probeMode;
  $("logBox").hidden = !settings.showLog;
  if (settings.showLog) scheduleLog();
  renderProbe();
  sizeLcd();
}
addEventListener("resize", applyLayout);
if (window.visualViewport) visualViewport.addEventListener("resize", applyLayout);

// ---------------------------------------------------------------- 설정 창
const dlgSettings = $("dlgSettings");
function fillSettings() {
  $("setBaud").value = String(settings.baud);
  $("setFormat").value = formatName(settings.format);
  for (const r of document.querySelectorAll('input[name="board"]')) r.checked = r.value === settings.keyMode;
  $("keyModeNow").textContent = `지금: ${keyModeText()}`;
  $("pollLabel").textContent = `접속 신호 보내기 (1초마다 ${byteKeys() ? "00" : "00 31"})`;
  $("setProbe").checked = settings.probeMode;
  $("setProbePreset").value = settings.probePreset;
  // 글자 칸은 적는 중이면 건드리지 않음 (커서가 튀지 않게)
  const keep = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
  keep("setProbePress", settings.probePress);
  keep("setProbeRelease", settings.probeRelease);
  keep("setProbeFrom", hex2(settings.probeFrom));
  $("probeTplNote").textContent = parseTemplate(settings.probePress) ? "" : "누름에 ?? 를 한 개 넣어 적으세요 (예: 20 ??)";
  $("probeRelNote").textContent = !String(settings.probeRelease).trim() || parseHex(settings.probeRelease) ? "" : "뗌은 16진수로 적거나 비우세요 (예: 00 31)";
  $("setPoll").checked = settings.pollEnabled;
  $("setPulse").checked = settings.pulseMode;
  $("setPulseMs").value = String(settings.pulseMs);
  $("setPulseMs").disabled = !settings.pulseMode;
  $("setVibe").checked = settings.vibrate;
  $("pulseLabel").textContent = `키 누름 시간 ${settings.pulseMs} ms (기본 ${DEFAULTS.pulseMs})`;
  $("setOneRow").checked = settings.oneRow;
  $("setCombo").checked = settings.combo;
  for (const r of document.querySelectorAll('input[name="layout"]')) r.checked = r.value === settings.layout;
  $("setLog").checked = settings.showLog;
  $("setScale").value = String(Math.round(settings.lcdScale * 100));
  $("scaleLabel").textContent = `LCD 글자 크기 ${Math.round(settings.lcdScale * 100)}%`;
  $("setKeyScale").value = String(Math.round(settings.keyScale * 100));
  $("keyScaleLabel").textContent = `키 높이 ${Math.round(settings.keyScale * 100)}% (기본 100%)`;
  $("errTableState").textContent = errTableText();
  $("aboutText").textContent =
    `버전 ${APP_VERSION} (안드로이드 앱 0.5.2 기능 + 조합 키·에러 설명·I/O 신호 이름·키 시험·도어 보드 자동 한 바이트 키)\n` +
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
  if (t.id === "setCombo") settings.combo = t.checked;
  if (t.name === "layout") settings.layout = t.value;
  if (t.id === "setLog") settings.showLog = t.checked;
  if (t.id === "setScale") settings.lcdScale = Number(t.value) / 100;
  if (t.id === "setKeyScale") settings.keyScale = Number(t.value) / 100;
  if (t.id === "setProbe") settings.probeMode = t.checked;
  if (t.name === "board") {
    // 바꾸기 전에 보드가 키를 눌린 채로 알고 있으면 원래 방식의 뗌을 먼저
    if (port && sender.keyOnBoard) port.write(releaseBytes(sender.mode())).catch(() => {});
    settings.keyMode = KEY_MODES.includes(t.value) ? t.value : "auto";
    sender.reset(performance.now());
  }
  if (t.id === "setProbePreset") {
    settings.probePreset = t.value;
    const pre = PRESETS.find((x) => x.id === t.value);
    if (pre) {
      settings.probePress = pre.press;
      settings.probeRelease = pre.release;
      $("setProbePress").value = pre.press; // 글자 칸에 커서가 있어도 바로 바꿈
      $("setProbeRelease").value = pre.release;
    }
  }
  if (t.id === "setProbePress" || t.id === "setProbeRelease") {
    if (t.id === "setProbePress") settings.probePress = t.value;
    else settings.probeRelease = t.value;
    const pre = PRESETS.find((x) => x.press === settings.probePress.trim() && x.release === settings.probeRelease.trim());
    settings.probePreset = pre ? pre.id : "custom";
  }
  if (t.id === "setProbeFrom" && /^[0-9a-f]{1,2}$/i.test(t.value.trim())) settings.probeFrom = parseInt(t.value.trim(), 16);
  if (t.id === "setBaud" || t.id === "setFormat") {
    if (t.id === "setBaud") settings.baud = Number(t.value);
    else settings.format = formatName(t.value);
    if (port) disconnect().then(() => connect(false)); // 바꾼 속도·형식으로 다시 접속
  }
  saveSettings();
  fillSettings();
  applyLayout();
  renderStatus();
});
$("formSettings").addEventListener("change", (e) => {
  const id = e.target.name === "board" ? "board" : e.target.id;
  if (port && ["board", "setPoll", "setPulse", "setPulseMs", "setCombo", "setProbe"].includes(id)) addLog("설정 바꿈: " + setupText());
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
    connection: state === "CONNECTED" ? `${chip} · ${settings.baud} bps · ${formatName(settings.format)}` : `연결 안 됨 (설정 ${settings.baud} bps · ${formatName(settings.format)})`,
    setup: setupText(),
    rxErrors: port ? `이번 접속 ${rxErrText(port.errors)} (케이블 칩이 오류를 알린 묶음 수)` : null,
    appVersion: APP_VERSION,
    errTable: errTable ? `${errTable.list.length}개 · ${errTable.src || "팀"}` + (ioIdx.size ? ` · I/O 신호표 ${ioIdx.size}줄` : " · I/O 신호표 없음")
      : "없음 (점검 달력 앱에 팀원으로 로그인하면 받음)",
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
  if (demo.test) demo.test.stop();
  demo = null;
  markExpect(0);
  parser.clear();
  renderLcd();
  keepAwake(false);
}
$("btnDemo").addEventListener("click", startDemo);
$("btnDemo2").addEventListener("click", startDemo);

// ---------------------------------------------------------------- 테스트 모드: 케이블 없이 키를 눌러 I/O 화면 넘겨 보기
// 현장 기록의 화면을 차례로 보여 주고, 다음 화면으로 가는 키에 초록 테두리. 키는 케이블로 나가지 않음
function markExpect(k) {
  for (const el of Object.values(keyEls)) el.classList.remove("expect");
  if (k > 0 && keyEls[k]) keyEls[k].classList.add("expect");
}
function testMessage(k) {
  if (k === TEST_END) return "끝 · 아무 키나 누르면 처음부터";
  if (k > 0) return `현장 기록 I/O 화면 · 다음 키 ${KEY_NAMES[k]}`;
  return "현장 기록 I/O 화면 · 화면이 바뀌는 중";
}
async function startIoTest() {
  if (port) { toast("접속 중에는 테스트 모드를 쓸 수 없습니다"); return; }
  stopDemo();
  dlgSettings.close();
  const { IO_TEST } = await import("./iotest-data.js");
  parser.clear();
  renderLcd();
  const test = new IoTest(IO_TEST, {
    show: (bytes) => { if (demo && demo.test === test) onData(bytes); },
    expect: (k) => { if (demo && demo.test === test) { markExpect(k); setState("TEST", testMessage(k)); } },
  });
  demo = { test, timer: 0 };
  keepAwake(true);
  test.start();
}
function pressTest(code, key) {
  const r = demo.test.press(code);
  key.classList.add("down");
  setTimeout(() => key.classList.remove("down"), MIN_DOWN_MS);
  if (r === "wrong") {
    flashKey(code, "fail", FAIL_FLASH_MS);
    buzz(VIBE_FAIL);
    const k = demo.test.expect;
    toast(k > 0 ? `다음은 ${KEY_NAMES[k]} 키입니다 (초록 테두리)` : "화면이 바뀌기를 기다리세요");
    return;
  }
  buzz(VIBE_PRESS);
  if (r === "next" || r === "restart") flashKey(code, "sent", SENT_FLASH_MS);
}
$("btnTest").addEventListener("click", startIoTest);
$("btnTest2").addEventListener("click", startIoTest);

// ---------------------------------------------------------------- 알림
let toastTimer = 0;
function toast(text, ms = 2200) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), ms);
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
window.__wbvf = { parser, history, settings, startDemo, stopDemo, onData, renderErrors, get state() { return state; } };
