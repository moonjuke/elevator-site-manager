// 현장 기록 텍스트 파일의 이름과 내용 (앱 FieldRecord.kt와 같은 모양)
//  머리글 / [현재 화면] / [본 화면 기록] / [통신 로그](골랐을 때만)
//  LCD 줄은 앞에 '|'를 붙여 앞쪽 공백과 빈 줄도 그대로 보이게 함

function parts(timeMs, timeZone) {
  const f = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const o = {};
  for (const p of f.formatToParts(new Date(timeMs))) o[p.type] = p.value;
  return o;
}

export function formatTime(pattern, timeMs, timeZone) {
  const p = parts(timeMs, timeZone);
  return pattern
    .replace("yyyy", p.year).replace("MM", p.month).replace("dd", p.day)
    .replace("HH", p.hour).replace("mm", p.minute).replace("ss", p.second);
}

// LCD 위 시계줄: { date: "2026.12.01 (화)", time: "21:58:07" } (24시간)
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
export function clockParts(timeMs, timeZone) {
  const p = parts(timeMs, timeZone);
  const wd = WEEKDAYS[new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay()];
  return { date: `${p.year}.${p.month}.${p.day} (${wd})`, time: `${p.hour}:${p.minute}:${p.second}` };
}

const trimChars = (s, chars, start = true, end = true) => {
  let a = 0;
  let b = s.length;
  while (start && a < b && chars.includes(s[a])) a++;
  while (end && b > a && chars.includes(s[b - 1])) b--;
  return s.slice(a, b);
};

// 파일 이름에 못 쓰는 글자와 공백을 '_'로, 30자까지
export function cleanSite(site) {
  let s = site.trim().replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, "_").replace(/_+/g, "_");
  s = trimChars(s, "_.").slice(0, 30);
  return trimChars(s, "_.", false, true);
}

// 예: WBVF_OO아파트_3호기_20261125_150927.txt
export function fileName(site, timeMs, timeZone) {
  const stamp = formatTime("yyyyMMdd_HHmmss", timeMs, timeZone);
  const clean = cleanSite(site);
  return clean ? `WBVF_${clean}_${stamp}.txt` : `WBVF_${stamp}.txt`;
}

const screenText = (lines) => lines.map((l) => "|" + l.trimEnd() + "\n").join("");

export function recordText({ site, savedAt, connection, appVersion, errTable, setup, rxErrors, current, history, log, logDropped = 0, timeZone }) {
  let t = "WBVF 키패드 현장 기록\n";
  if (site.trim()) t += `현장: ${site.trim()}\n`;
  t += `저장: ${formatTime("yyyy-MM-dd HH:mm:ss", savedAt, timeZone)}\n`;
  t += `연결: ${connection}\n`;
  if (setup) t += `설정: ${setup}\n`; // 접속 신호·누름 시간 등 (키가 안 먹을 때 무엇으로 보냈는지)
  if (rxErrors) t += `받기 오류: ${rxErrors}\n`; // 케이블 칩이 알린 패리티·프레임 오류 (통신 형식이 맞는지)
  t += `앱 버전: ${appVersion}\n`;
  if (errTable) t += `에러표: ${errTable}\n`; // 이 폰에 에러 설명표가 있었는지 (설명이 안 나올 때 원인 찾기용)
  t += "기호: ▲상승 ▼하강, 착상센서 ☰☱☳☴☶ = 위·가운데·아래 줄, 실선이 켜진 센서\n";
  t += "\n[현재 화면]\n" + screenText(current);

  const entries = history.entries;
  t += "\n[본 화면 기록] ";
  if (entries.length === 0) {
    t += "없음\n";
  } else {
    const first = formatTime("HH:mm:ss", entries[0].timeMs, timeZone);
    const last = formatTime("HH:mm:ss", entries[entries.length - 1].timeMs, timeZone);
    t += `${entries.length}개, ${first} ~ ${last}\n`;
    if (history.dropped > 0) t += `(앞쪽 화면 ${history.dropped}개는 개수 제한으로 빠졌습니다)\n`;
    for (const e of entries) t += "\n" + formatTime("HH:mm:ss", e.timeMs, timeZone) + "\n" + screenText(e.lines);
  }

  if (log) {
    t += `\n[통신 로그] ${log.length}줄\n`;
    if (logDropped > 0) t += `(앞쪽 ${logDropped}줄은 개수 제한으로 빠졌습니다)\n`;
    for (const line of log) t += line + "\n";
  }
  return t;
}
