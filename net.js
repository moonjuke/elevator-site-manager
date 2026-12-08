/* 통신 상태: 위쪽 표시(색 점 + 한마디)와 누르면 나오는 '통신 상태' 창.
   점 색은 지금 일하는 데 필요한 세 가지(이 기기 인터넷·팀 서버·공공데이터포털)로 정하고, 창에는 뒤에서 도는 자동 조회까지 보여 준다.
   - 이 기기 인터넷: 브라우저의 연결 표시, 연결 종류(안드로이드 크롬만), 확인용 접속
   - 팀 서버(Firebase): 메모 실시간 연결(team.js)이 서버에 붙어 있는지, 아직 안 올라간 메모
   - 공공데이터포털: 앱이 실제로 보낸 조회의 결과·응답 시간(index.html callApi), 초당 제한 대기, 일일 한도
   - 정보센터 사이트: 창을 열어 둔 동안만 확인용 접속
   - 팀 자동 조회(GitHub): 공용 점검 기록(cache/yyyymm)이 언제 만들어졌는지, 예정보다 늦었는지
   - 정보센터 자동 로그인: cache/elvlogin(로그인 결과), cache/elvschedule(검사일정 받은 시각)
   확인용 접속은 인증키 없이 첫 화면에만 보내므로 포털 조회 횟수(API별 하루 10,000건)에 들어가지 않는다.
   '지금 확인'을 누를 때만 실제 조회 1건을 보낸다.
   index.html 본문 스크립트의 전역(Data, ApiSource, loadRunning, prog, apiPausedUntil, apiRate, nextTeamAfter, TEAM_RUN_LATE,
   memoAll, memoPending, loadCfg, allNos, callApi, ym, TODAY, API_COUNT_KEY)을 쓴다. 그 스크립트 다음에 불러야 한다. */
(function(){
  const KEY = "elv-net", FAIL_HOLD_MS = 10*60e3, PING_MS = 60e3, OPEN_PING_MS = 15e3, CENTER_PING_MS = 30e3, SLOW_MS = 3000, PING_SLOW_MS = 1500, RECONNECT_MS = 20e3;
  // 포털 일일 한도는 기능(API)마다 따로 (팀 미리 조회가 cache/quota 에 기능 이름으로 남긴다)
  const OPS = {getSelfCheckList: "자체점검", getRecptnV1: "검사 접수", getElevatorViewM: "승강기 정보", getElvtrInspctInqireM: "검사이력", getSafeMngrList: "안전관리자"};
  const SVC = {
    ElevatorSelfCheckService: "자체점검", ElevatorInformationService: "승강기 정보·검사이력", ElevatorRecptnService: "검사 접수",
    ElevatorSafeMngrService: "안전관리자", BuldElevatorService: "건물별 승강기", ElevatorInspctExpService: "검사 유효만료",
    ElevatorInspectsafeService: "안전검사 이력", ElevatorSpecService: "제원"
  };
  // 위쪽 표시에 쓰는 말. 이 말이 떠 있을 때만 바꾼다 (불러오는 중 %·저장된 기록 같은 다른 안내는 그대로 둔다)
  const LABELS = new Set(["실시간 연결", "통신 정상", "통신 확인 중", "인터넷 끊김", "인터넷 불안정", "통신 느림",
    "팀 서버 끊김", "팀 서버 재연결", "팀 서버 오류", "조회 한도 초과", "포털 대기", "포털 응답 없음", "포털 오류", "포털 느림"]);
  const read = ()=>{ try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch(_){ return {}; } };
  const saved = read();
  const N = {
    api: saved.api || {},      // okAt, ms[최근 응답 시간], fail(net|server), failAt, msg, netAt(재시도한 끊김), limitedAt, quota{서비스: 날짜}
    team: saved.team || {},    // at: 팀 공용 점검 기록을 만든 시각, seen: 그걸 이 기기가 확인한 시각
    quota: saved.quota || null, // 팀 전체 오늘 남은 조회 수 (cache/quota): {day, at, ops:{기능:{rem, lim, at, gh, app, out}}}
    elv: saved.elv || null,    // 정보센터 자동 로그인 결과 + sched(검사일정 받은 시각)
    log: saved.log || [],      // 위쪽 표시가 바뀐 기록 [{t, lv, label}]
    fs: null,                  // 팀 서버: {live, since, err, errAt, what}
    ping: {}                   // portal / center: {ok, ms, at, busy}
  };
  let savedT = 0;
  function persist(){
    clearTimeout(savedT);
    savedT = setTimeout(()=>{ try { localStorage.setItem(KEY, JSON.stringify({api: N.api, team: N.team, elv: N.elv, quota: N.quota, log: N.log.slice(-20)})); } catch(_){} }, 400);
  }
  // index.html 전역 (이 파일은 그 스크립트 다음에 불러서 모두 있다)
  const pausedUntil = ()=>{ try { return apiPausedUntil; } catch(_){ return 0; } };
  const rateNow = ()=>{ try { return Math.round(apiRate); } catch(_){ return 0; } };
  const loading = ()=>{ try { return !!loadRunning; } catch(_){ return false; } };
  const progPct = ()=>{ try { return prog.total > 20 ? Math.min(99, Math.floor(prog.done*100/prog.total)) : -1; } catch(_){ return -1; } };
  const runLate = ()=>{ try { return TEAM_RUN_LATE; } catch(_){ return 40*60e3; } };
  const isLive = ()=>{ try { return Data === ApiSource; } catch(_){ return false; } };
  const teamOn = ()=>!!window.Team?.user;
  const dayStr = ()=>new Date().toDateString();
  const esc = v=>String(v ?? "").replace(/[&<>"]/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const sec = ms => ms >= 10000 ? `${Math.round(ms/1000)}초` : `${(ms/1000).toFixed(ms < 1000 ? 2 : 1)}초`;
  const hm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`; };
  function when(t){                                       // 14:32 (3분 전) / 어제 14:32 / 12/3 14:32
    if (!t) return "";
    const now = Date.now(), d = new Date(t), min = Math.floor((now - t)/6e4);
    const day = x => { const y = new Date(x); y.setHours(0,0,0,0); return +y; };
    const days = Math.round((day(now) - day(t))/864e5);
    const ago = min < 1 ? "방금" : min < 60 ? `${min}분 전` : min < 24*60 ? `${Math.floor(min/60)}시간 전` : `${days}일 전`;
    const head = days <= 0 ? hm(t) : days === 1 ? `어제 ${hm(t)}` : `${d.getMonth()+1}/${d.getDate()} ${hm(t)}`;
    return `${head} (${ago})`;
  }
  const median = a => { if (!a?.length) return 0; const s = [...a].sort((x,y)=>x-y); return s[Math.floor(s.length/2)]; };

  /* ---------- 소식 받기 ---------- */
  function classify(status, head){                        // 포털 응답 → 통신 결과
    const h = String(head || ""), xml = h.trim().startsWith("<");
    if (/REQUESTS_EXCEEDS/.test(h)) return {fail: "quota"};
    if (/PER_SECOND_EXCEEDS/.test(h)) return {limited: true};
    if (status >= 500) return {fail: "server", msg: "HTTP " + status};
    if (xml && /SERVICE ERROR|SERVICE_TIMEOUT|HTTP_ERROR|APPLICATION_ERROR|DB_ERROR|UNKNOWN_ERROR/i.test(h))
      return {fail: "server", msg: (h.match(/SERVICE ERROR|[A-Z_]*(TIMEOUT|ERROR)/i) || ["오류"])[0]};
    if (status >= 400 && status !== 429) return {fail: "server", msg: "HTTP " + status};
    return {ok: true};                                    // 정상·자료 없음·활용신청 전(NOT_REGISTERED)은 연결은 된 것
  }
  function onEvent(ev){
    const now = Date.now();
    if (ev.k === "api"){
      const a = N.api;
      if (ev.limited){ a.limitedAt = now; }
      else if (ev.fail === "net"){ a.netAt = now; if (ev.last){ a.fail = "net"; a.failAt = now; a.msg = ""; } }
      else {
        const v = classify(ev.status, ev.head);
        if (v.ok){
          a.okAt = now; a.ms = [...(a.ms || []), Math.round(ev.ms || 0)].slice(-8); a.fail = "";
          if (a.quota?.[ev.svc]) delete a.quota[ev.svc];
        }
        else if (v.limited) a.limitedAt = now;
        else if (v.fail === "quota"){ (a.quota ||= {})[ev.svc] = dayStr(); }
        else { a.fail = v.fail; a.failAt = now; a.msg = v.msg || ""; }
      }
    } else if (ev.k === "fs"){
      if ("live" in ev){
        if (!N.fs || N.fs.live !== ev.live) N.fs = {live: ev.live, since: now};
        if (ev.live){ N.fs.err = ""; N.fs.okAt = now; }
      } else if (ev.err){
        N.fs = {...(N.fs || {live: false, since: now}), err: String(ev.err), errAt: now, what: ev.what || ""};
      }
    } else if (ev.k === "team"){
      if (ev.at) N.team = {at: ev.at, seen: now};
    } else if (ev.k === "quota"){
      if (ev.q) N.quota = ev.q;
    } else if (ev.k === "elvsched"){
      if (ev.at) N.elv = {...(N.elv || {}), sched: ev.at};
    }
    persist(); schedulePaint();
  }
  // 불러오는 중에는 조회 소식이 초당 수십 건 오므로 0.5초에 한 번만 그린다
  let paintQ = 0, paintedAt = 0;
  const schedulePaint = ()=>{
    if (paintQ) return;
    paintQ = setTimeout(()=>{ paintQ = 0; paint(); }, Math.max(0, 500 - (Date.now() - paintedAt)));
  };
  window.netObs = onEvent;
  (window.netQ || []).splice(0).forEach(onEvent);

  /* ---------- 확인용 접속 (조회 횟수 안 씀) ---------- */
  function portalBase(){
    try { const p = loadCfg().proxy; if (p) return new URL(p).origin; } catch(_){}
    return "https://apis.data.go.kr";
  }
  async function ping(which){
    const p = N.ping[which] ||= {};
    if (p.busy || navigator.onLine === false){ if (navigator.onLine === false){ p.ok = false; p.at = Date.now(); schedulePaint(); } return; }
    p.busy = true; schedulePaint();
    // 포털: 인증키 없이 첫 화면만 (작은 오류 응답) / 정보센터: robots.txt
    const url = which === "portal" ? portalBase() + "/" : "https://www.elevator.go.kr/robots.txt";
    const ctl = new AbortController(), to = setTimeout(()=>ctl.abort(), 8000), t0 = performance.now();
    try {
      await fetch(url, {mode: "no-cors", cache: "no-store", credentials: "omit", signal: ctl.signal});
      p.ok = true; p.ms = Math.round(performance.now() - t0); p.okAt = Date.now();
    } catch(_){ p.ok = false; p.ms = 0; p.failAt = Date.now(); }
    clearTimeout(to); p.at = Date.now(); p.busy = false;
    schedulePaint();
  }

  /* ---------- 줄마다 상태 ---------- */
  function rowInet(){
    const c = navigator.connection, p = N.ping.portal || {};
    const kind = c?.type === "wifi" ? "와이파이" : c?.type === "cellular" ? "모바일 데이터" : c?.type === "ethernet" ? "유선" : "";
    const weak = /2g/.test(c?.effectiveType || "");
    const r = {id: "inet", name: "이 기기 인터넷", sub: []};
    if (navigator.onLine === false){
      Object.assign(r, {lv: "bad", st: "끊김", short: "인터넷 끊김"});
      r.sub.push("데이터·와이파이가 꺼져 있거나 신호가 없습니다. 화면은 이 기기에 저장된 기록입니다.");
    } else if (p.ok === false && N.fs?.live === false){
      Object.assign(r, {lv: "bad", st: "연결 안 됨", short: "인터넷 끊김"});
      r.sub.push("신호 표시는 있지만 밖으로 나가지 않습니다. 지하·기계실이면 신호 좋은 곳에서 다시 확인해 보세요.");
    } else if (p.ok === false){
      Object.assign(r, {lv: "warn", st: "불안정", short: "인터넷 불안정"});
      r.sub.push(`확인용 접속이 ${hm(p.at)}에 실패했습니다.`);
    } else if (p.ok){
      const slow = weak || p.ms > PING_SLOW_MS;
      Object.assign(r, {lv: slow ? "warn" : "ok", st: slow ? "느림" : "연결됨", short: slow ? "통신 느림" : ""});
    } else Object.assign(r, {lv: "off", st: p.busy ? "확인 중" : "확인 전", short: ""});
    const bits = [kind, p.ok ? `확인 접속 ${sec(p.ms)}` : "", weak ? "신호 약함" : ""].filter(Boolean);
    if (bits.length) r.sub.unshift(bits.join(" · "));
    return r;
  }
  function memoWaiting(){
    try { const m = memoAll(); return [...Object.values(m.b || {}), ...Object.values(m.u || {})].filter(memoPending).length; } catch(_){ return 0; }
  }
  function rowFs(){
    const r = {id: "fs", name: "팀 서버 (로그인·메모·직접 완료)", sub: []};
    if (!teamOn()) return Object.assign(r, {lv: "off", st: window.Team ? "로그인 전" : "안 씀", short: ""});
    const f = N.fs, wait = memoWaiting(), now = Date.now();
    if (navigator.onLine === false){
      Object.assign(r, {lv: "bad", st: "멈춤", short: "팀 서버 끊김"});
      r.sub.push("인터넷이 끊겨 멈췄습니다. 메모는 이 기기에 저장되고, 연결되면 팀에 올라갑니다.");
    } else if (f?.err && f.what === "실시간 연결" && !(f.okAt > f.errAt)){
      Object.assign(r, {lv: "bad", st: "오류", short: "팀 서버 오류"});
      r.sub.push(`실시간 연결이 끊겼습니다 (${esc(f.err)}). 앱을 다시 열면 다시 붙습니다.`);
    } else if (!f){
      Object.assign(r, {lv: "off", st: "연결 중", short: ""});
    } else if (f.live){
      Object.assign(r, {lv: "ok", st: "연결됨", short: ""});
      r.sub.push(`실시간으로 맞추는 중 · ${when(f.since)}부터`);
    } else {
      const fresh = now - f.since < RECONNECT_MS;
      Object.assign(r, {lv: fresh ? "warn" : "bad", st: fresh ? "다시 연결 중" : "끊김", short: fresh ? "팀 서버 재연결" : "팀 서버 끊김"});
      r.sub.push(`${when(f.since)}부터 서버와 떨어져 있습니다. 메모는 이 기기에 저장되고, 연결되면 팀에 올라갑니다.`);
    }
    if (wait) r.sub.push(`아직 팀에 안 올라간 메모 ${wait}건`);
    if (f?.err && f.what !== "실시간 연결" && now - f.errAt < 30*60e3) r.sub.push(`${hm(f.errAt)} ${esc(f.what || "읽기")} 실패 (${esc(f.err)})`);
    return r;
  }
  function apiCounts(){
    try {
      const c = JSON.parse(localStorage.getItem(API_COUNT_KEY) || "{}");
      if (c.d !== dayStr()) return {n: 0, by: {}};
      return {n: c.n || 0, by: c.by || {}};
    } catch(_){ return {n: 0, by: {}}; }
  }
  function rowApi(){
    const r = {id: "api", name: "공공데이터포털 (점검 기록·승강기 정보)", sub: []};
    const a = N.api, p = N.ping.portal || {}, now = Date.now();
    if (!isLive()) return Object.assign(r, {lv: "off", st: "샘플 데이터", short: "", sub: ["샘플 데이터를 보고 있어 포털에 묻지 않습니다."]});
    const tq = teamQuota();
    const quota = [...new Set([...Object.entries(a.quota || {}).filter(([, d])=>d === dayStr()).map(([s])=>SVC[s] || s),
                               ...Object.entries(tq?.ops || {}).filter(([, o])=>o.out || o.rem === 0).map(([op])=>OPS[op] || op)])];
    const med = median((a.ms || []).slice(-5));
    const failNow = a.fail && a.failAt > (a.okAt || 0) && (now - a.failAt < FAIL_HOLD_MS || !(p.okAt > a.failAt));
    const paused = pausedUntil() > now || now - (a.limitedAt || 0) < 4000;
    const busy = loading();
    if (navigator.onLine === false){
      Object.assign(r, {lv: "bad", st: "멈춤", short: "인터넷 끊김"});
      r.sub.push("인터넷이 끊겨 포털에 묻지 못합니다. 화면은 이 기기에 저장된 기록입니다.");
    } else if (quota.length){
      Object.assign(r, {lv: "bad", st: "한도 초과", short: "조회 한도 초과"});
      r.sub.push(`${esc(quota.join(", "))}: 오늘 조회 한도(API별 하루 10,000건, 팀 전체가 같이 씀)를 다 썼습니다. 밤 12시에 다시 됩니다. 그동안 이 기능은 묻지 않고 팀 자동 조회·저장된 기록으로 보여 줍니다.`);
    } else if (failNow && a.fail === "net"){
      Object.assign(r, {lv: "bad", st: "응답 없음", short: "포털 응답 없음"});
      r.sub.push(`${when(a.failAt)} 다섯 번 다시 물어도 답이 없었습니다.`);
    } else if (failNow && a.fail === "server"){
      Object.assign(r, {lv: "bad", st: "포털 오류", short: "포털 오류"});
      r.sub.push(`${when(a.failAt)} 포털 쪽 오류 (${esc(a.msg)}). 잠시 뒤 저절로 풀리는 경우가 많습니다.`);
    } else if (p.ok === false && !(a.okAt > (p.at || 0) - 60e3)){
      Object.assign(r, {lv: "bad", st: "접속 안 됨", short: "포털 응답 없음"});
      r.sub.push(`${hm(p.at)} 확인용 접속에 답이 없습니다.`);
    } else if (paused){
      Object.assign(r, {lv: "warn", st: "잠시 대기", short: "포털 대기"});
      r.sub.push(`초당 조회 제한에 걸려 모든 조회가 잠깐 쉬었다 갑니다. 지금 속도 초당 ${rateNow()}건.`);
    } else if (med > SLOW_MS){
      Object.assign(r, {lv: "warn", st: "느림", short: "포털 느림"});
    } else if (a.okAt || p.ok){
      Object.assign(r, {lv: "ok", st: busy ? "조회 중" : "정상", short: ""});
    } else Object.assign(r, {lv: "off", st: "확인 전", short: ""});
    if (busy){
      const pct = progPct();
      r.sub.unshift(`지금 불러오는 중${pct >= 0 ? ` ${pct}%` : ""} · 초당 ${rateNow()}건까지`);
    }
    const bits = [];
    if (a.okAt) bits.push(`마지막 성공 ${when(a.okAt)}`);
    if (med) bits.push(`응답 ${sec(med)}`);
    if (!a.okAt && p.ok) bits.push(`확인 접속 ${sec(p.ms)} (이번엔 직접 조회 안 함)`);
    if (bits.length) r.sub.push(bits.join(" · "));
    if (a.netAt && now - a.netAt < 10*60e3 && a.okAt > a.netAt) r.sub.push(`${hm(a.netAt)} 한 번 끊겼다가 다시 물어서 받았습니다.`);
    if (a.fail && !failNow && a.failAt > (a.okAt || 0)) r.sub.push(`${when(a.failAt)} ${a.fail === "net" ? "응답 없음" : "포털 오류"} 뒤로는 직접 조회하지 않았습니다. 확인용 접속은 됩니다.`);
    const c = apiCounts();
    if (c.n){
      const top = Object.entries(c.by).sort((x, y)=>y[1] - x[1]).slice(0, 4).map(([s, n])=>`${SVC[s] || s} ${n.toLocaleString()}`).join(" · ");
      r.sub.push(`이 기기 오늘 조회 ${c.n.toLocaleString()}건${top ? ` (${esc(top)})` : ""}`);
    }
    // 팀 전체 오늘 한도: 기능마다 몇 % 남았는지 막대로 (GitHub 미리 조회가 마지막에 본 남은 수 + 이 기기가 오늘 받은 '한도 다 씀')
    r.quotaHtml = quotaBlock(tq);
    return r;
  }
  /* 한도 퍼센트: 남은 % 는 내림(남은 걸 부풀리지 않게), 1건이라도 남았으면 1%. 사용 % = 100 - 남은 %.
     사용 중 팀 자동 조회·앱 몫은 쓴 건수 비율로 나눈다 (두 몫을 더하면 사용 % 와 같게) */
  function quotaPct(o){
    const lim = Number(o.lim) > 0 ? Number(o.lim) : 10000, rem = Math.max(0, Math.min(lim, Number(o.rem) || 0));
    const left = o.out || rem <= 0 ? 0 : Math.max(1, Math.floor(rem * 100 / lim)), used = 100 - left;
    const gh = Math.max(0, Number(o.gh) || 0), app = Math.max(0, Number(o.app) || 0);
    const ghP = gh + app > 0 ? Math.round(used * gh / (gh + app)) : 0, appP = gh + app > 0 ? used - ghP : 0;
    // 색: 자체점검 미리 조회는 남은 3,000건(30%) 이하면 덜 급한 조회를 멈추고 500건(5%)은 현장 몫으로 남긴다 → 그 두 선에 맞춤
    const lv = left === 0 ? "bad" : rem <= lim * 0.05 ? "bad" : rem <= lim * 0.3 ? "warn" : "ok";
    return {lim, rem: o.out ? 0 : rem, left, used, gh, app, ghP, appP, unP: gh + app > 0 ? 0 : used, lv};
  }
  // 이 기기가 오늘 '한도 다 씀'을 받은 기능 (index.html elv-quota: {"서비스/기능": "2026-12-08"})
  function deviceOut(){
    const d = new Date(Date.now() + 9*3600e3).toISOString().slice(0, 10), out = {};
    try { Object.entries(JSON.parse(localStorage.getItem("elv-quota") || "{}")).forEach(([k, v])=>{ if (v === d) out[k.split("/").pop()] = true; }); } catch(_){}
    return out;
  }
  function quotaBlock(tq){
    const mine = deviceOut(), ops = {...(tq?.ops || {})};
    Object.keys(mine).forEach(op=>{ ops[op] = {...(ops[op] || {lim: 10000}), out: true, rem: 0, mine: true}; });
    const order = Object.keys(OPS), list = Object.entries(ops).sort(([x], [y])=>((order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99)));
    if (!list.length) return "";
    const at = Math.max(0, ...list.map(([, o])=>o.at || 0));
    const items = list.map(([op, o])=>{
      const p = quotaPct(o), name = OPS[op] || op;
      const tiny = (n, pc)=>pc === 0 && n > 0 ? "1% 미만" : `${pc}%`;   // 쓴 건 있는데 0% 로 보이지 않게
      const usedTxt = p.used === 1 && (p.lim - p.rem) * 100 < p.lim ? "1% 미만" : `${p.used}%`;
      const split = p.gh + p.app > 0 && p.used && usedTxt !== "1% 미만" ? ` (자동 조회 ${tiny(p.gh, p.ghP)} · 앱 ${tiny(p.app, p.appP)})` : "";
      const own = o.at && at - o.at > 5*60e3 ? ` · ${hm(o.at)} 기준` : "";
      const tail = o.mine && !tq?.ops?.[op]?.out ? "이 기기가 오늘 '한도 다 씀'을 받음" : `${p.rem.toLocaleString()} / ${p.lim.toLocaleString()}건 남음${own}`;
      return `<li data-lv="${p.lv}"><div class="nq-top"><b>${esc(name)}</b><strong>${p.left === 0 ? "다 씀 · 남은 0%" : `남은 ${p.left}%`}</strong></div>
        <div class="nq-bar" role="img" aria-label="${esc(name)} 사용 ${p.used}%, 남은 ${p.left}%"><i class="nq-gh" style="width:${p.ghP}%"></i><i class="nq-app" style="width:${p.appP}%"></i><i class="nq-un" style="width:${p.unP}%"></i><i class="nq-left" style="width:${p.left}%"></i></div>
        <small><span>사용 ${usedTxt}${split}</span><span>${esc(tail)}</span></small></li>`;
    }).join("");
    return `<div class="net-quota"><div class="nq-head"><b>팀 전체 오늘 조회 한도</b><span>${at ? `${hm(at)} 기준 · ` : ""}기능별 하루 10,000건, 밤 12시 초기화</span></div>
      <ul>${items}</ul>
      <p class="nq-key"><span><i class="nq-left"></i>남은 양</span><span><i class="nq-gh"></i>팀 자동 조회가 씀</span><span><i class="nq-app"></i>앱(팀원 기기)이 씀</span>${ops.getSelfCheckList ?
        `<span class="nq-rule">자체점검은 남은 30%(3,000건) 이하면 자동 조회가 지난 달·완료 다시 확인을 멈추고, 5%(500건)는 현장 몫으로 남깁니다.</span>` : ""}</p></div>`;
  }
  // 오늘(한국 날짜) 것만
  function teamQuota(){
    const q = N.quota, d = new Date(Date.now() + 9*3600e3).toISOString().slice(0, 10).replace(/-/g, "");
    return q && q.day === d ? q : null;
  }
  function rowCenter(){
    const p = N.ping.center || {}, r = {id: "center", name: "정보센터 사이트 (점검 입력)", sub: []};
    if (navigator.onLine === false) Object.assign(r, {lv: "bad", st: "멈춤", sub: ["인터넷이 끊겼습니다."]});
    else if (p.ok) Object.assign(r, {lv: p.ms > PING_SLOW_MS ? "warn" : "ok", st: p.ms > PING_SLOW_MS ? "느림" : "접속됨", sub: [`www.elevator.go.kr · 확인 접속 ${sec(p.ms)}`]});
    else if (p.ok === false) Object.assign(r, {lv: "bad", st: "접속 안 됨", sub: [`${hm(p.at)} 정보센터가 답하지 않습니다. 사이트 점검 중이거나 인터넷이 약할 수 있습니다.`]});
    else Object.assign(r, {lv: "off", st: p.busy ? "확인 중" : "확인 전", sub: ["이 창을 열어 둔 동안만 확인합니다."]});
    return r;
  }
  function rowTeam(){
    const r = {id: "team", name: "팀 자동 조회 (GitHub, 점검 기록 미리 받기)", sub: []};
    const at = N.team.at, now = Date.now();
    if (!at) return Object.assign(r, {lv: "off", st: "기록 없음", sub: ["이번 달 공용 기록을 아직 못 봤습니다."]});
    let next = 0; try { next = nextTeamAfter(at); } catch(_){}   // 90분 안의 예정은 건너뛰므로 16:13 실행 → 다음 18:10
    const late = next && now > next + runLate();
    Object.assign(r, {lv: late ? "warn" : "ok", st: late ? "늦음" : "정상"});
    r.sub.push(`마지막 실행 ${when(at)}${!next ? "" : now < next ? ` · 다음 예정 ${hm(next)}` : late ? ` · ${hm(next)} 예정분이 안 옴` : ` · ${hm(next)} 예정분 기다리는 중`}`);
    if (late) r.sub.push("예정 시각이 지났는데 새 기록이 없습니다. 그동안은 이 기기가 포털에 직접 물어서 조금 느릴 수 있습니다.");
    return r;
  }
  function rowElv(){
    const r = {id: "elv", name: "정보센터 자동 로그인 (검사일정)", sub: []};
    const l = window.TEAM_CFG?.elvLogin, e = N.elv || {};
    if (!l?.c) return Object.assign(r, {lv: "off", st: "설정 안 됨", sub: ["관리자가 설정에서 정보센터 로그인 정보를 저장하면 검사일정을 자동으로 가져옵니다."]});
    const savedAt = l.at?.toMillis?.() || 0;
    if (e.ok == null && !e.statusAt) Object.assign(r, {lv: "off", st: "확인 전"});
    else if (savedAt && e.credAt && e.credAt !== savedAt) Object.assign(r, {lv: "warn", st: "확인 대기", sub: ["새로 저장한 로그인 정보를 30분 안에 확인합니다."]});
    else if (e.ok === false) Object.assign(r, {lv: "bad", st: "로그인 실패", sub: [`${esc(e.status)}. 관리자가 설정에서 아이디·비밀번호를 다시 저장해 주세요.`]});
    else Object.assign(r, {lv: "ok", st: "정상"});
    const bits = [];
    if (e.statusAt) bits.push(`마지막 로그인 ${when(e.statusAt)}`);
    if (e.sched) bits.push(`검사일정 받은 시각 ${when(e.sched)}`);
    if (bits.length) r.sub.push(bits.join(" · "));
    return r;
  }
  function rows(){
    const rs = [rowInet(), rowFs(), rowApi()];
    if (sheetOpen()) rs.push(rowCenter());
    if (teamOn()){ rs.push(rowTeam()); rs.push(rowElv()); }
    return rs;
  }
  // 위쪽 표시: 인터넷 → 팀 서버 → 포털 순으로 가장 나쁜 것 하나
  function headOf(rs){
    const core = rs.filter(r=>["inet", "fs", "api"].includes(r.id));
    for (const lv of ["bad", "warn"]){ const r = core.find(x=>x.lv === lv && x.short); if (r) return {lv, label: r.short}; }
    return core.some(r=>r.lv === "ok") ? {lv: "ok", label: "통신 정상"} : {lv: "off", label: "통신 확인 중"};
  }
  let lastHead = null;
  function paint(){
    paintedAt = Date.now();
    const rs = rows(), h = headOf(rs), b = document.getElementById("modeBadge");
    if (b){
      b.dataset.net = h.lv;
      if (isLive() && LABELS.has(b.textContent.trim())) b.textContent = h.label;
      b.title = `통신 상태: ${h.label} (눌러서 자세히)`;
    }
    if (h.lv !== "off" && (!lastHead || lastHead.label !== h.label)){
      const prev = N.log[N.log.length - 1];
      if (!prev || prev.label !== h.label){ N.log.push({t: Date.now(), lv: h.lv, label: h.label}); N.log = N.log.slice(-20); persist(); }
    }
    if (h.lv !== "off") lastHead = h;
    if (sheetOpen()) paintSheet(rs, h);
  }
  window.Net = { label: ()=>headOf(rows()).label, open, refresh: ()=>check(false), rows: ()=>rows(), state: N };

  /* ---------- 자세한 창 ---------- */
  const css = `
.net-sheet{max-height:88vh;overflow-y:auto;gap:12px}
.net-top{display:flex;align-items:center;gap:10px}
.net-top h2{margin-right:auto}
.net-clock{font-weight:500;color:var(--muted);font-size:calc(12px * var(--fs,1));display:flex;align-items:center;gap:5px;font-variant-numeric:tabular-nums;white-space:nowrap}
.net-clock b{width:6px;height:6px;border-radius:50%;background:var(--accent);animation:netbeat 2s ease-in-out infinite}
.net-top .net-x{border:1px solid var(--line);background:var(--bg);border-radius:9px;padding:4px 12px;font-weight:600;font-size:calc(13px * var(--fs,1))}
.net-now{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:12px;background:var(--bg);font-weight:700}
.net-now i,.net-row i{width:10px;height:10px;border-radius:50%;background:var(--muted);flex:none}
@keyframes netbeat{50%{opacity:.25}}
.net-sheet [data-lv="ok"]>i{background:var(--done)} .net-sheet [data-lv="warn"]>i{background:var(--todo)} .net-sheet [data-lv="bad"]>i{background:var(--risk)}
.net-rows{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.net-row{display:grid;grid-template-columns:10px 1fr auto;column-gap:10px;row-gap:2px;align-items:center;padding:10px 2px;border-top:1px solid var(--line)}
.net-row:first-child{border-top:0}
.net-row b{font-size:calc(14px * var(--fs,1));font-weight:600;min-width:0}
.net-row .st{font-size:calc(13px * var(--fs,1));font-weight:700;white-space:nowrap;color:var(--muted)}
.net-row[data-lv="ok"] .st{color:var(--done)} .net-row[data-lv="warn"] .st{color:var(--todo)} .net-row[data-lv="bad"] .st{color:var(--risk)}
.net-row small{grid-column:2 / 4;color:var(--muted);font-size:calc(12px * var(--fs,1));line-height:1.45}
.net-quota{grid-column:2 / 4;margin-top:8px;word-break:keep-all;padding:10px 12px;border-radius:12px;background:var(--bg);display:flex;flex-direction:column;gap:8px}
.nq-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:2px 10px}
.nq-head b{font-size:calc(13px * var(--fs,1));font-weight:700}
.nq-head span,.nq-key{font-size:calc(11.5px * var(--fs,1));color:var(--muted)}
.net-quota ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
.nq-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.nq-top b{font-size:calc(13px * var(--fs,1));font-weight:600}
.nq-top strong{font-size:calc(16px * var(--fs,1));font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--muted)}
.net-quota li[data-lv="ok"] .nq-top strong{color:var(--done)} .net-quota li[data-lv="warn"] .nq-top strong{color:var(--todo)} .net-quota li[data-lv="bad"] .nq-top strong{color:var(--risk)}
.nq-bar{display:flex;height:9px;margin:4px 0 3px;border-radius:5px;background:var(--line);overflow:hidden}
.nq-bar i{display:block;height:100%;flex:none;border-radius:0}
.net-quota .nq-gh{background:var(--muted)} .net-quota .nq-app{background:var(--muted);opacity:.45} .net-quota .nq-un{background:var(--muted);opacity:.7}
.net-quota .nq-left{background:var(--done)} .net-quota li[data-lv="warn"] .nq-left{background:var(--todo)} .net-quota li[data-lv="bad"] .nq-left{background:var(--risk)}
.net-quota li small{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 10px;color:var(--muted);font-size:calc(11.5px * var(--fs,1));line-height:1.4;font-variant-numeric:tabular-nums}
.net-quota li small span{white-space:nowrap}
.nq-key{margin:0;display:flex;flex-wrap:wrap;align-items:center;gap:3px 12px;line-height:1.4}
.nq-key span{display:inline-flex;align-items:center;gap:5px}
.nq-key i{width:12px;height:7px;border-radius:2px;display:inline-block}
.nq-key .nq-rule{display:block;flex-basis:100%}
.net-log{font-size:calc(12.5px * var(--fs,1))}
.net-log summary{cursor:pointer;color:var(--muted);font-weight:600}
.net-log ol{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:3px}
.net-log li{display:flex;align-items:center;gap:8px}
.net-log li i{width:7px;height:7px;border-radius:50%;background:var(--muted);flex:none}
.net-log li time{font-family:var(--font-num);color:var(--muted);min-width:4.2em}
.net-hint{margin:0;font-size:calc(12px * var(--fs,1));color:var(--muted)}
.net-sheet .sheet-actions button:disabled{opacity:.55}
@media (prefers-reduced-motion:reduce){.net-clock b{animation:none}}
html[data-layout="pc"] .net-sheet,html[data-layout="wide"] .net-sheet{max-width:620px}
`;
  let sheet = null, openTimers = [];
  const q = id => document.getElementById(id);
  const sheetOpen = ()=>!!sheet && !sheet.hidden;
  function build(){
    if (sheet) return;
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    sheet = document.createElement("div");
    sheet.className = "sheet-bg"; sheet.id = "netSheet"; sheet.hidden = true;
    sheet.innerHTML = `<div class="sheet net-sheet" role="dialog" aria-modal="true" aria-labelledby="netTitle">
      <div class="net-top"><h2 id="netTitle">통신 상태</h2><span class="net-clock" id="netClock"></span><button type="button" class="net-x" data-net-act="close">닫기</button></div>
      <div class="net-now" id="netNow"></div>
      <ul class="net-rows" id="netRows"></ul>
      <details class="net-log" id="netLogBox"><summary>최근 변화</summary><ol id="netLog"></ol></details>
      <p class="net-hint">점은 이 기기 인터넷·팀 서버·공공데이터포털로 정합니다. 확인용 접속은 조회 횟수에 들어가지 않고, '지금 확인'만 포털에 실제 조회 1건을 보냅니다.</p>
      <div class="sheet-actions"><button type="button" id="netCheck" data-net-act="check">지금 확인</button><button type="button" class="primary" data-net-act="close">닫기</button></div>
    </div>`;
    const before = q("mapSheet"); before ? before.before(sheet) : document.body.appendChild(sheet);
    sheet.addEventListener("click", e=>{
      const act = e.target.closest("[data-net-act]")?.dataset.netAct;
      if (e.target === sheet || act === "close") close();
      else if (act === "check") check(true);
    });
    document.addEventListener("keydown", e=>{ if (e.key === "Escape" && sheetOpen()) close(); });
    window.addEventListener("popstate", ()=>{ if (sheetOpen() && !history.state?.net) close(true); });   // 폰 뒤로 가기
  }
  function open(){
    build();
    if (sheetOpen()) return;
    sheet.hidden = false;
    if (!history.state?.net) try { history.pushState({...(history.state || {}), net: 1}, ""); } catch(_){}
    paint();
    check(false);
    openTimers = [
      setInterval(()=>ping("portal"), OPEN_PING_MS),
      setInterval(()=>ping("center"), CENTER_PING_MS),
      setInterval(paint, 2000)                           // '3분 전' 같은 시각과 '다시 연결 중 → 끊김'
    ];
    requestAnimationFrame(()=>sheet.querySelector(".net-x")?.focus({preventScroll: true}));
  }
  function close(fromHistory){
    if (!sheetOpen()) return;
    sheet.hidden = true; openTimers.forEach(clearInterval); openTimers = [];
    if (!fromHistory && history.state?.net) history.back();
    paint();
    q("modeBadge")?.focus({preventScroll: true});
  }
  let checking = false, elvAt = 0;
  async function check(real){
    if (checking) return; checking = true;
    const btn = q("netCheck"); if (btn){ btn.disabled = true; btn.textContent = "확인 중…"; }
    const jobs = [ping("portal"), ping("center")];
    // 팀 공용 기록: 앱을 연 지 오래됐으면 언제 만들어졌는지 다시 본다 (30분에 한 번까지)
    if (teamOn() && Team.readCacheAt && isLive() && (real || Date.now() - (N.team.seen || 0) > 30*60e3)){
      jobs.push(Team.readCacheAt(ym(TODAY.getFullYear(), TODAY.getMonth())).then(at=>{ if (at) onEvent({k: "team", at}); else { N.team.seen = Date.now(); } })
        .catch(e=>onEvent({k: "fs", err: e.code || e.message || "error", what: "공용 기록 읽기"})));
    }
    if (teamOn() && Team.readQuota && isLive() && (real || Date.now() - (N.quota?.seen || 0) > 30*60e3)){
      jobs.push(Team.readQuota().then(x=>{ N.quota = {...(x || N.quota || {}), seen: Date.now()}; if (x) try { setTeamQuota(x); } catch(_){} persist(); }).catch(()=>{}));
    }
    if (teamOn() && Team.readElvStatus && window.TEAM_CFG?.elvLogin?.c && (real || Date.now() - elvAt > 2*60e3)){
      jobs.push(Team.readElvStatus().then(x=>{ elvAt = Date.now(); N.elv = {...(N.elv || {}), ...x}; persist(); })
        .catch(e=>onEvent({k: "fs", err: e.code || e.message || "error", what: "자동 로그인 결과 읽기"})));
    }
    // '지금 확인'을 누르면 포털에 실제 조회 1건 (2분 안에 성공한 조회가 있으면 생략)
    const a = N.api, failed = a.fail && a.failAt > (a.okAt || 0);
    if (real && isLive() && navigator.onLine !== false && (failed || !(Date.now() - (a.okAt || 0) < 2*60e3))){
      const no = (()=>{ try { return allNos(loadCfg())[0]; } catch(_){ return ""; } })();
      if (no) jobs.push(callApi(loadCfg(), "ElevatorInformationService/getElevatorViewM", {elevator_no: no}).catch(()=>{}));
    }
    await Promise.allSettled(jobs);
    checking = false;
    if (btn){ btn.disabled = false; btn.textContent = "지금 확인"; }
    paint();
  }
  function paintSheet(rs, h){
    const now = q("netNow");
    const msg = {ok: "지금 통신이 잘 됩니다", warn: "통신이 느리거나 잠시 멈췄습니다", bad: "통신이 안 되는 곳이 있습니다", off: "통신 상태를 확인하고 있습니다"}[h.lv];
    now.dataset.lv = h.lv;
    now.innerHTML = `<i></i><span>${msg}</span>`;
    q("netClock").innerHTML = `<b></b>실시간 ${hm(Date.now())}:${String(new Date().getSeconds()).padStart(2, "0")}`;
    q("netRows").innerHTML = rs.map(r=>`<li class="net-row" data-lv="${r.lv}"><i></i><b>${esc(r.name)}</b><span class="st">${esc(r.st)}</span>${
      r.sub.length ? `<small>${r.sub.join("<br>")}</small>` : ""}${r.quotaHtml || ""}</li>`).join("");
    const log = N.log.slice(-10).reverse();
    q("netLogBox").hidden = !log.length;
    q("netLog").innerHTML = log.map(x=>`<li data-lv="${x.lv}"><i></i><time>${esc(when(x.t).replace(/ \(.*\)$/, ""))}</time><span>${esc(x.label)}</span></li>`).join("");
  }

  /* ---------- 위쪽 표시를 누르면 창, 평소에는 1분마다 확인용 접속 ---------- */
  const badge = q("modeBadge");
  if (badge) badge.addEventListener("click", open);
  const wanted = ()=>document.visibilityState === "visible" && (isLive() || teamOn());
  setInterval(()=>{ if (wanted() && !sheetOpen()) ping("portal"); }, PING_MS);
  setInterval(()=>{ if (document.visibilityState === "visible") paint(); }, 5000);
  setTimeout(()=>{ if (wanted()) ping("portal"); else paint(); }, 2500);
  addEventListener("online", ()=>{ paint(); ping("portal"); });
  addEventListener("offline", ()=>{ N.ping.portal = {...(N.ping.portal || {}), ok: false, at: Date.now()}; paint(); });
  document.addEventListener("visibilitychange", ()=>{ if (wanted()) ping("portal"); });
  navigator.connection?.addEventListener?.("change", ()=>{ paint(); ping("portal"); });
  paint();
})();
