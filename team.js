/* 팀 모드: 구글 로그인 + Firestore 공유
   - 처음 로그인한 사람이 관리자가 된다 (meta/admin)
   - 다른 사람은 로그인하면 '승인 대기'가 되고, 관리자가 설정 화면에서 승인한다
   - 승인된 팀원은 관리자가 저장한 인증키·현장 목록(settings/app, 번호 없는 기기는 customs), 직접 완료 기록(manual), 현장 메모(memos)를 함께 쓴다
   - 설정은 관리자만 바꾼다. 팀원마다 팀(members/{uid}.team)을 관리자가 정하고, 팀원은 앱을 열면 그 팀 현장부터 본다 */
(function(){
  if (!window.FIREBASE_CONFIG || !window.firebase) return;
  firebase.initializeApp(window.FIREBASE_CONFIG);
  const auth = firebase.auth(), db = firebase.firestore();
  const ts = () => firebase.firestore.FieldValue.serverTimestamp();
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const T = window.Team = { user:null, me:null, isAdmin:false };
  // 통신 상태(net.js)에 알린다. net.js 를 불러오기 전 소식은 쌓아 두었다가 넘긴다
  const netTell = ev => { try { window.netObs ? window.netObs(ev) : (window.netQ ||= []).push(ev); } catch(_){} };

  let gate;
  function show(html){
    if (!gate){ gate = document.createElement("section"); gate.className = "gate"; document.querySelector(".top").after(gate); }
    gate.innerHTML = html; gate.hidden = false;
    document.querySelectorAll(".app > :not(.top):not(.gate):not(.toast)").forEach(el => el.classList.add("gated"));
  }
  function hideGate(){
    if (gate) gate.hidden = true;
    document.querySelectorAll(".gated").forEach(el => el.classList.remove("gated"));
  }
  function chip(){
    let el = document.getElementById("who");
    if (!el){ el = document.createElement("div"); el.id = "who"; el.className = "who"; document.querySelector(".top").after(el); }
    const pushOn = pushReady() && Notification.permission === "granted" && localStorage.getItem("elv-push") === "1";
    el.innerHTML = T.user ? `${esc(T.me?.name || T.user.displayName)}${T.me?.team ? " · " + esc(T.me.team) : ""}${T.isAdmin ? " · 관리자" : ""}`
      + (T.me?.status === "active" && pushReady() ? ` <button class="push" id="pushBtn">${pushOn ? "알림 켜짐" : "검사 알림 켜기"}</button>` : "")
      + ` <button id="logout">로그아웃</button>` : "";
    const b = document.getElementById("logout"); if (b) b.onclick = () => { forgetMemos(); auth.signOut().then(() => location.reload()); };
    const pb = document.getElementById("pushBtn");
    if (pb) pb.onclick = () => (pushOn ? T.disablePush() : T.enablePush()).then(chip).catch(e => alert("알림을 켜지 못했습니다: " + (e.message || e)));
  }

  async function login(){
    const p = new firebase.auth.GoogleAuthProvider();
    try { await auth.signInWithPopup(p); }
    catch(e){
      if (/popup-blocked|operation-not-supported|popup-closed-by-user/.test(e.code||"")) { if (e.code !== "auth/popup-closed-by-user") await auth.signInWithRedirect(p); }
      else throw e;
    }
  }
  /* 초대 링크(?invite=1, 설정 > 팀원 관리 '팀원 초대하기')로 왔으면 로그인 화면 글을 가입 요청 안내로 */
  const INVITED = new URLSearchParams(location.search).has("invite");
  /* 카톡 같은 앱 안 브라우저(인앱)에서는 구글이 로그인을 막는다(403 disallowed_useragent).
     카톡은 바깥 브라우저(안드로이드 크롬·아이폰 사파리)로 넘기는 주소(kakaotalk://web/openExternal)가 있어 한 번 바로 넘긴다.
     다른 인앱은 안드로이드면 크롬으로 여는 단추, 아이폰이면 메뉴에서 '사파리로 열기' 안내 */
  const UA = navigator.userAgent || "";
  const IN_KAKAO = /KAKAOTALK/i.test(UA);
  const IN_APP = IN_KAKAO || /Instagram|FBAN|FBAV|FB_IAB|\bLine\/|DaumApps|; wv\)/i.test(UA);
  const outUrl = () => IN_KAKAO ? "kakaotalk://web/openExternal?url=" + encodeURIComponent(location.href)
    : /Android/i.test(UA) ? `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=https;package=com.android.chrome;end` : "";
  function loginHtml(){
    const out = IN_APP && outUrl();
    const away = !IN_APP ? "" : `<p class="gate-warn">${IN_KAKAO ? "카카오톡" : "이 앱"} 안에서는 구글 로그인이 막혀 있습니다.<br>`
      + (out ? "아래 단추로 크롬(아이폰은 사파리)에서 열어 주세요." : "메뉴(… 또는 ⋮)에서 '다른 브라우저로 열기' 또는 'Safari로 열기'를 눌러 주세요.") + `</p>`
      + (out ? `<button id="gOutside">크롬·사파리로 열기</button>` : "");
    return `<h2>${INVITED ? "팀 초대" : "로그인"}</h2>`
      + (INVITED ? `<p>승강기 현장 관리 앱에 초대받았습니다.<br>구글로 로그인하면 관리자에게 가입 요청이 갑니다.<br>관리자가 승인하면 바로 쓸 수 있습니다.</p>`
                 : `<p>팀에서 함께 쓰려면 구글 계정으로 로그인해 주세요.<br>처음 로그인한 사람이 관리자가 됩니다.</p>`)
      + away + `<button id="gLogin"${IN_APP ? ` class="ghost"` : ""}>Google로 로그인</button><p id="gErr"></p>`;
  }
  function bindLogin(){
    document.getElementById("gLogin").onclick = () => login().catch(e => { document.getElementById("gErr").textContent = "로그인하지 못했습니다: " + (e.message||e); });
    const o = document.getElementById("gOutside");
    if (o) o.onclick = () => { location.href = outUrl(); };
    // 카톡: 한 번은 바로 바깥 브라우저로 (카톡 화면은 이 안내가 남는다. 다시 열어도 되풀이하지 않게 이 탭에서 한 번만)
    let once = true; try { once = !sessionStorage.getItem("elv-out"); sessionStorage.setItem("elv-out", "1"); } catch(_){}
    if (IN_KAKAO && once) location.href = outUrl();
  }
  /* 로그인했으면 주소의 ?invite=1 은 치운다 (새로고침·홈 화면 추가 때 남지 않게) */
  function dropInvite(){
    if (!INVITED) return;
    try { const P = new URLSearchParams(location.search); P.delete("invite"); history.replaceState(history.state, "", location.pathname + (P.toString() ? "?" + P : "") + location.hash); } catch(_){}
  }

  async function enter(user){
    const adminRef = db.doc("meta/admin");
    let adm = await adminRef.get();
    if (!adm.exists){ await adminRef.set({ uid:user.uid, at:ts() }); adm = await adminRef.get(); }
    T.isAdmin = adm.data().uid === user.uid;
    const meRef = db.doc("members/" + user.uid);
    let me = await meRef.get();
    if (!me.exists){
      await meRef.set({ name:user.displayName || user.email, email:user.email || "", status:T.isAdmin ? "active" : "pending", at:ts() });
      me = await meRef.get();
    }
    T.me = me.data();
    if (T.me.status === "active"){
      const s = await db.doc("settings/app").get();
      window.TEAM_CFG = s.exists ? s.data() : null;
    }
  }

  /* 최종 접속: 앱을 열거나 (켜 둔 앱으로) 다시 돌아올 때 seen/{uid} 에 서버 시각만 남긴다.
     members 는 승인된 팀원 모두가 읽으므로 따로 두고, 규칙에서 관리자만 읽게 한다. 10분 안에 다시 오면 쓰지 않는다 */
  const SEEN_GAP = 10 * 60 * 1000;
  let seenAt = 0;
  function markSeen(){
    if (!T.user || !T.me || Date.now() - seenAt < SEEN_GAP) return;
    seenAt = Date.now();
    db.doc("seen/" + T.user.uid).set({ at: ts() }).catch(() => { seenAt = 0; });
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") markSeen(); });

  T.boot = () => new Promise(resolve => {
    auth.onAuthStateChanged(async user => {
      T.user = user; chip();
      if (!user){ show(loginHtml()); bindLogin(); return; }
      dropInvite();
      try { await enter(user); }
      catch(e){ netTell({ k: "fs", err: e.code || e.message || "error", what: "로그인 확인" }); show(`<h2>연결 오류</h2><p>${esc(e.message||e)}</p><button id="gRetry">다시 시도</button>`); document.getElementById("gRetry").onclick = () => location.reload(); return; }
      seenAt = 0; markSeen();
      chip();
      if (T.me.status !== "active"){
        forgetMemos();                                  // 내보낸 팀원 기기에 남은 팀 메모(출입 비밀번호 등)를 지운다
        show(`<h2>승인 대기 중</h2><p>${esc(T.me.name)}님의 가입 요청을 관리자에게 보냈습니다.<br>관리자가 승인하면 이 화면을 새로고침해 주세요.</p><button id="gReload">새로고침</button><button class="ghost" id="gOut">다른 계정으로 로그인</button>`);
        document.getElementById("gReload").onclick = () => location.reload();
        document.getElementById("gOut").onclick = () => auth.signOut();
        return;
      }
      hideGate(); refreshPush();
      syncWbvfErr().catch(e => netTell({ k: "fs", err: e.code || e.message || "error", what: "WBVF 에러표 받기" }));
      syncCpiHelp().catch(e => netTell({ k: "fs", err: e.code || e.message || "error", what: "CPI 도움말 받기" }));
      if (!window.TEAM_CFG && T.isAdmin) setTimeout(() => { document.getElementById("openSettings").click(); }, 0);
      resolve();
    });
  });

  T.saveSettings = async c => {
    const data = { key:c.key || "", nos:c.nos || [], groups:(c.groups || []).map(g => ({ name:g.name, nos:g.nos })), groupsVer:c.groupsVer || 0, inputUrl:c.inputUrl || "", proxy:c.proxy || "", by:T.user.uid, at:ts() };
    // 번호 없는 기기(화물용 리프트·덤웨이터 등): 넘겨받았을 때만 바꾼다 (QR 등록처럼 안 넘기는 저장은 그대로 둔다).
    // nos 와 따로 두어 GitHub Actions 미리 조회(scripts/prefetch.mjs, nos 만 읽음)가 포털에 묻지 않는다
    if (Array.isArray(c.customs)) data.customs = c.customs.map(x => ({ id:String(x.id), name:String(x.name || ""), unit:String(x.unit || ""), kind:String(x.kind || ""), addr:String(x.addr || ""), team:String(x.team || "") }));
    await db.doc("settings/app").set(data, { merge:true });          // 여기서 다루지 않는 칸이 생겨도 지우지 않게
    window.TEAM_CFG = { ...(window.TEAM_CFG || {}), ...data };
  };

  /* 정보센터(로그인 화면) 검사일정 자동 조회용 아이디·비밀번호.
     GitHub Actions가 만든 공개키(cache/elvlogin.pub)로 이 기기에서 암호화해 settings/app.elvLogin 에 넣는다.
     푸는 개인키는 서비스 계정만 읽는 곳(vault/elv)에 있어 팀원·이 앱은 다시 볼 수 없다. 로그인 결과는 cache/elvlogin.status */
  T.readElvLogin = async () => {
    const [c, s] = await Promise.all([db.doc("cache/elvlogin").get(), db.doc("settings/app").get()]);
    const x = c.exists ? c.data() : {}, l = (s.exists ? s.data() : {}).elvLogin;
    const ms = v => v?.toMillis?.() || 0;
    return { pub: x.pub || "", ok: x.ok, status: x.status || "", specStatus: x.specStatus || "", specAt: ms(x.specAt), statusAt: ms(x.statusAt), credAt: x.credAt || 0,
             saved: l?.c ? { at: ms(l.at), idHint: l.idHint || "", byName: l.byName || "" } : null };
  };
  T.saveElvLogin = async (id, pw) => {
    const { pub } = await T.readElvLogin();
    if (!pub) throw new Error("자동 조회 준비가 아직 안 됐습니다. 몇 분 뒤 다시 저장해 주세요.");
    const der = Uint8Array.from(atob(pub.replace(/-----[^-]+-----|\s/g, "")), ch => ch.charCodeAt(0));
    const key = await crypto.subtle.importKey("spki", der, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, key, new TextEncoder().encode(JSON.stringify({ id, pw }))));
    let b = ""; ct.forEach(x => b += String.fromCharCode(x));
    const idHint = id.slice(0, 2) + "*".repeat(Math.max(2, id.length - 2));
    await db.doc("settings/app").set({ elvLogin: { c: btoa(b), idHint, at: ts(), by: T.user.uid, byName: T.me?.name || "" } }, { merge: true });
  };
  // GitHub Actions가 정보센터 '검사일정 조회(유지관리업체)'에서 가져온 인천·김포·부천 검사일정 (cache/elvschedule)
  T.readElvSchedule = async () => {
    const d = await db.doc("cache/elvschedule").get(), x = d.exists ? d.data() : {};
    return { at: x.at?.toMillis?.() || 0, from: x.from || "", to: x.to || "", regions: x.regions || [], counts: x.counts || {}, items: x.items || [] };
  };
  // GitHub Actions가 정보센터(로그인 화면) '유지관리 현장 관리'에서 가져온 팀 현장 승강기 제원
  // (cache/elvspec0~9: 팀 현장이 많아 승강기번호 끝자리로 열 문서에 나눠 둠)
  T.readElvSpec = async () => {
    const ds = await Promise.all(Array.from({ length: 10 }, (_, i) => db.doc("cache/elvspec" + i).get()));
    const items = {}; let at = 0;
    ds.forEach(d => { if (!d.exists) return; const x = d.data(); Object.assign(items, x.items || {}); at = Math.max(at, x.at?.toMillis?.() || 0); });
    return { at, items };
  };
  // 통신 상태 창: 정보센터 자동 로그인 결과만 (작은 문서), 미리 조회 기록이 언제 만들어졌는지
  T.readElvStatus = async () => {
    const d = await db.doc("cache/elvlogin").get(), x = d.exists ? d.data() : {}, ms = v => v?.toMillis?.() || 0;
    return { ok: x.ok, status: x.status || "", statusAt: ms(x.statusAt), credAt: x.credAt || 0, specAt: ms(x.specAt), specStatus: x.specStatus || "" };
  };
  T.readCacheAt = async ym => (await db.doc("cache/" + ym).get()).get("at")?.toMillis?.() || 0;
  T.clearElvLogin = () => db.doc("settings/app").update({ elvLogin: firebase.firestore.FieldValue.delete() });

  // 매일 새벽·낮에 GitHub Actions가 미리 조회해 둔 기록 (cache/{yyyymm}, cache/sites)
  T.readShared = async ym => {
    const [c, s] = await Promise.all([db.doc("cache/" + ym).get(), db.doc("cache/sites").get()]);
    const cd = c.exists ? c.data() : {}, sd = s.exists ? s.data() : {};
    return { at: cd.at?.toMillis?.() || 0, checks: cd.checks || {}, siteAt: sd.at?.toMillis?.() || 0, sites: sd.sites || {} };
  };

  // 오늘 남은 포털 조회 수(기능별, 팀 전체): GitHub 미리 조회가 응답 머리(x-ratelimit-remaining)에서 본 것 (cache/quota)
  T.readQuota = async () => { const d = await db.doc("cache/quota").get(); return d.exists ? d.data() : null; };

  T.readRecptn = async () => {
    const d = await db.doc("cache/recptn").get(), x = d.exists ? d.data() : {};
    return { at: x.at?.toMillis?.() || 0, items: x.items || {} };
  };

  /* 검사 접수 알림 (웹 푸시). 새 검사 접수가 생기면 GitHub Actions가 등록된 기기로 보낸다 */
  function pushReady(){
    return !!(window.FIREBASE_VAPID_KEY && firebase.messaging && "Notification" in window && "serviceWorker" in navigator && location.protocol === "https:");
  }
  async function pushToken(){
    if (!(await firebase.messaging.isSupported())) throw new Error("이 브라우저는 푸시 알림을 지원하지 않습니다. 아이폰은 홈 화면에 추가한 앱에서 켜 주세요.");
    const reg = await navigator.serviceWorker.ready;
    return firebase.messaging().getToken({ vapidKey: window.FIREBASE_VAPID_KEY, serviceWorkerRegistration: reg });
  }
  T.enablePush = async () => {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("알림 권한이 꺼져 있습니다. 브라우저 설정에서 이 사이트의 알림을 허용해 주세요.");
    const token = await pushToken();
    await db.doc("push/" + T.user.uid).set({ tokens: firebase.firestore.FieldValue.arrayUnion(token), name: T.me?.name || "", at: ts() }, { merge: true });
    localStorage.setItem("elv-push", "1"); localStorage.setItem("elv-push-token", token);
    alert("검사 일정이 새로 접수되면 이 기기로 알려 드립니다.");
  };
  T.disablePush = async () => {
    const token = localStorage.getItem("elv-push-token");
    if (token) await db.doc("push/" + T.user.uid).set({ tokens: firebase.firestore.FieldValue.arrayRemove(token) }, { merge: true });
    localStorage.removeItem("elv-push");
  };
  async function refreshPush(){                         // 토큰이 바뀌었으면 다시 등록
    try {
      if (!pushReady() || Notification.permission !== "granted" || localStorage.getItem("elv-push") !== "1") return;
      const token = await pushToken();
      if (token && token !== localStorage.getItem("elv-push-token")){
        await db.doc("push/" + T.user.uid).set({ tokens: firebase.firestore.FieldValue.arrayUnion(token), at: ts() }, { merge: true });
        localStorage.setItem("elv-push-token", token);
      }
    } catch(e){}
  }

  T.manualStore = {
    async list(k){
      const q = await db.collection("manual").where("ym", "==", k).get();
      const o = {}; q.forEach(d => { const x = d.data(); o[x.siteId] = { date:x.date, name:x.name, uid:x.uid }; });
      return o;
    },
    async set(k, id, date){
      const e = { ym:k, siteId:String(id), date, uid:T.user.uid, name:T.me.name, at:ts() };
      await db.doc(`manual/${k}_${id}`).set(e);
      return e;
    },
    async remove(k, id){ await db.doc(`manual/${k}_${id}`).delete(); }
  };

  /* 현장 메모 (출입 비밀번호·관리소장 연락처·주차·제어반·특이사항): 승인된 팀원이 함께 보는 문서 하나
     memos/all = { b: { "주소|건물명": {pw, contact, park, at, by, uid, prev} }, u: { 승강기번호: {ctrl, note, at, by, uid, prev} } }
     항목 하나만 통째로 바꾸므로 다른 사람이 같은 때 다른 현장을 고쳐도 서로 덮어쓰지 않는다 */
  const memoRef = () => db.doc("memos/all");
  T.memoStore = {
    listen(onData, onErr){
      return memoRef().onSnapshot({ includeMetadataChanges: true }, d => {
        netTell({ k: "fs", live: !d.metadata.fromCache });            // 팀 서버에 붙어 있는지 (끊기면 fromCache 로 다시 알려 줌)
        if (d.metadata.hasPendingWrites || d.metadata.fromCache) return;   // 서버가 확인해 준 내용만 본다 (안 터질 때 빈 내용으로 지우지 않게)
        const x = d.exists ? d.data() : {};
        onData({ b: x.b || {}, u: x.u || {} });
      }, e => { netTell({ k: "fs", err: e.code || e.message || "error", what: "실시간 연결" }); onErr(e); });
    },
    async put(kind, key, entry){
      const path = new firebase.firestore.FieldPath(kind, key);
      const val = entry || firebase.firestore.FieldValue.delete();
      try { await memoRef().update(path, val); }
      catch(e){
        if (e.code !== "not-found") throw e;            // 처음 쓰는 팀: 문서를 만든 뒤 다시
        await memoRef().set({ b: {}, u: {} }, { merge: true });
        await memoRef().update(path, val);
      }
    }
  };
  // 로그아웃하거나 내보낸 팀원 기기: 팀 메모와 함께 받아 둔 WBVF 에러표도 지운다
  function forgetMemos(){ try { window.memoForget?.(); } catch(e){} try { localStorage.removeItem(WBVF_ERR_KEY); localStorage.removeItem(CPI_HELP_KEY); } catch(e){} }

  /* WBVF 키패드 에러표 (트러블슈팅 매뉴얼의 에러별 조건·동작·점검). 공개 저장소에 넣지 않고 팀 서버에만 둔다.
     settings/wbvfErr = { src, list:[{c,n,t,cond,act,check}], io, by, at }  (관리자만 올림, 승인된 팀원이 읽음 — settings 규칙 그대로)
     io = 같은 매뉴얼의 I/O 신호표(INPUT_1 같은 줄의 비트별 신호 이름) — 없어도 됨
     settings/app.wbvfErrVer 가 바뀌었을 때만 받아서 이 기기 localStorage(wbvf.errTable)에 넣는다 → WBVF 키패드(wbvf/)가 기계실에서도 읽음 */
  const WBVF_ERR_KEY = "wbvf.errTable";
  const readWbvfLocal = () => { try { return JSON.parse(localStorage.getItem(WBVF_ERR_KEY)); } catch(e){ return null; } };
  async function syncWbvfErr(){
    const ver = window.TEAM_CFG?.wbvfErrVer || 0, have = readWbvfLocal();
    if (!ver){ if (have) localStorage.removeItem(WBVF_ERR_KEY); return; }
    if (have && have.ver === ver) return;
    const d = await db.doc("settings/wbvfErr").get();
    if (!d.exists){ localStorage.removeItem(WBVF_ERR_KEY); return; }
    const x = d.data();
    localStorage.setItem(WBVF_ERR_KEY, JSON.stringify({ ver, src: x.src || "", list: x.list || [], io: x.io || null, at: Date.now() }));
  }
  // I/O 신호표: 줄 { k, g, p, b:[8칸] 또는 d, alt } · 단자 설명 terms. 모양만 맞춰 남김
  const str = (v, n = 200) => String(v ?? "").slice(0, n);
  function cleanWbvfIo(io){
    if (!io || !Array.isArray(io.rows)) return null;
    const side = a => !a ? null : Array.isArray(a.b) ? (a.b.length === 8 ? { p:Number(a.p) || 0, b:a.b.map(x => str(x, 40)) } : null)
      : a.d ? { p:Number(a.p) || 0, d:str(a.d) } : null;
    const rows = io.rows.filter(r => r && r.k && (Array.isArray(r.b) ? r.b.length === 8 : r.d)).slice(0, 300).map(r => {
      const o = { k:str(r.k, 30), g:str(r.g, 40), p:Number(r.p) || 0 };
      if (Array.isArray(r.b)) o.b = r.b.map(x => str(x, 40)); else o.d = str(r.d);
      const alt = side(r.alt); if (alt) o.alt = alt;
      return o;
    });
    if (!rows.length) return null;
    const terms = {};
    for (const [k, t] of Object.entries(io.terms || {}).slice(0, 100)) if (t && t.d) terms[str(k, 20)] = { p:Number(t.p) || 0, o:str(t.o, 40), d:str(t.d) };
    return { src:str(io.src), legend:str(io.legend), rows, terms };
  }
  T.wbvfErrLocal = readWbvfLocal;
  // 관리자: 에러표 파일(JSON { src, list }) 올리기 / 지우기
  T.uploadWbvfErr = async table => {
    const list = (table?.list || []).filter(e => e && e.n && Number.isFinite(Number(e.c)))
      .map(e => ({ c:Number(e.c), n:String(e.n), t:String(e.t || ""), cond:String(e.cond || ""), act:String(e.act || ""), check:String(e.check || "") }));
    if (!list.length) throw new Error("에러표 파일이 아닙니다 (에러 목록이 없음)");
    const src = String(table.src || ""), io = cleanWbvfIo(table.io);
    await db.doc("settings/wbvfErr").set({ src, list, io, by:T.user.uid, at:ts() });
    const ver = Date.now();
    await db.doc("settings/app").set({ wbvfErrVer: ver }, { merge:true });
    window.TEAM_CFG = { ...(window.TEAM_CFG || {}), wbvfErrVer: ver };
    localStorage.setItem(WBVF_ERR_KEY, JSON.stringify({ ver, src, list, io, at: Date.now() }));
    return { n: list.length, io: io ? io.rows.length : 0 };
  };
  T.clearWbvfErr = async () => {
    await db.doc("settings/app").set({ wbvfErrVer: 0 }, { merge:true });
    await db.doc("settings/wbvfErr").delete();
    window.TEAM_CFG = { ...(window.TEAM_CFG || {}), wbvfErrVer: 0 };
    localStorage.removeItem(WBVF_ERR_KEY);
  };

  /* CPI 터미널 도움말 (PC 프로그램 help.txt 글). 공개 저장소에 넣지 않고 팀 서버에만 둔다.
     settings/cpiHelp = { text, src, by, at } (관리자만 올림, 승인된 팀원이 읽음 — settings 규칙 그대로)
     settings/app.cpiHelpVer 가 바뀌었을 때만 받아서 이 기기 localStorage(cpi.helpTeam)에 넣는다 → CPI 터미널(cpi/)이 읽음 */
  const CPI_HELP_KEY = "cpi.helpTeam";
  const readCpiLocal = () => { try { return JSON.parse(localStorage.getItem(CPI_HELP_KEY)); } catch(e){ return null; } };
  async function syncCpiHelp(){
    const ver = window.TEAM_CFG?.cpiHelpVer || 0, have = readCpiLocal();
    if (!ver){ if (have) localStorage.removeItem(CPI_HELP_KEY); return; }
    if (have && have.ver === ver) return;
    const d = await db.doc("settings/cpiHelp").get();
    if (!d.exists){ localStorage.removeItem(CPI_HELP_KEY); return; }
    const x = d.data();
    localStorage.setItem(CPI_HELP_KEY, JSON.stringify({ ver, text: String(x.text || ""), src: String(x.src || ""), at: Date.now() }));
  }
  T.cpiHelpLocal = readCpiLocal;
  T.uploadCpiHelp = async (text, src) => {
    text = String(text || "").slice(0, 50000);
    const lines = text.split(/\r?\n/).filter(l => l.trim()).length;
    if (!lines) throw new Error("빈 파일입니다");
    src = String(src || "").slice(0, 100);
    await db.doc("settings/cpiHelp").set({ text, src, by:T.user.uid, at:ts() });
    const ver = Date.now();
    await db.doc("settings/app").set({ cpiHelpVer: ver }, { merge:true });
    window.TEAM_CFG = { ...(window.TEAM_CFG || {}), cpiHelpVer: ver };
    localStorage.setItem(CPI_HELP_KEY, JSON.stringify({ ver, text, src, at: Date.now() }));
    return { lines };
  };
  T.clearCpiHelp = async () => {
    await db.doc("settings/app").set({ cpiHelpVer: 0 }, { merge:true });
    await db.doc("settings/cpiHelp").delete();
    window.TEAM_CFG = { ...(window.TEAM_CFG || {}), cpiHelpVer: 0 };
    localStorage.removeItem(CPI_HELP_KEY);
  };

  /* 최종 접속 표시: 방금 전 / N분 전 / 오늘 14:32 / 어제 09:10 / 12월 1일 (2일 전). 7일 넘게 안 들어오면 색을 바꾼다 */
  function seenText(ms, now = Date.now()){
    if (!ms) return { t:"기록 없음", old:false };
    const d = new Date(ms), hm = `${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`;
    const day = x => { const y = new Date(x); y.setHours(0,0,0,0); return y.getTime(); };
    const days = Math.round((day(now) - day(ms)) / 864e5), min = Math.floor((now - ms) / 6e4);
    const t = min < 5 ? "방금 전" : min < 60 ? `${min}분 전`
      : days <= 0 ? `오늘 ${hm}` : days === 1 ? `어제 ${hm}`
      : `${d.getFullYear() !== new Date(now).getFullYear() ? d.getFullYear() + "년 " : ""}${d.getMonth()+1}월 ${d.getDate()}일 (${days}일 전)`;
    return { t, old: days >= 7 };
  }
  T.seenText = seenText;

  /* 팀원 관리 (관리자만): 승인·거절·내보내기, 그리고 팀원마다 팀 정하기.
     팀은 members/{uid}.team 에 팀 이름으로 둔다 (규칙상 members 고치기는 관리자만 → 팀원은 자기 팀을 못 바꾼다).
     팀원이 앱을 열면 그 팀이 골라져 있다(index.html openMyTeam). teams = 지금 설정의 팀 이름 목록 */
  const teamNames = () => [...new Set((window.TEAM_CFG?.groups || []).map(g => String(g?.name || "").trim()).filter(Boolean))];
  // 으로/로: 끝 글자에 받침이 있으면(ㄹ 받침 빼고) '으로'
  const euro = w => { const c = String(w).trim().slice(-1).charCodeAt(0) - 0xAC00, j = c >= 0 && c < 11172 ? c % 28 : 0; return j && j !== 8 ? "으로" : "로"; };
  /* 팀원 초대 (관리자): 앱 주소(?invite=1)와 가입 순서를 폰 공유 창(카톡·문자)으로, PC 는 복사.
     받은 사람이 구글로 로그인하면 members/{uid} 가 '승인 대기'로 생긴다 → 아래 팀원 관리에서 팀을 골라 승인 */
  T.inviteLink = () => new URL("./", location.href).href + "?invite=1";
  T.inviteText = () => [
    "[승강기 현장 관리] 팀 초대",
    `${T.me?.name || "관리자"}님이 승강기 현장 관리 앱에 초대했습니다.`,
    "",
    "1. 아래 주소 누르기 (카톡에서 누르면 크롬·사파리로 넘어갑니다)",
    T.inviteLink(),
    "2. 'Google로 로그인' 누르기",
    "3. 관리자가 승인하면 '새로고침' 누르고 바로 사용",
    "",
    "※ 크롬 ⋮ 메뉴 → '홈 화면에 추가'(아이폰 사파리는 공유 → '홈 화면에 추가')하면 앱처럼 쓸 수 있습니다."
  ].join("\n");
  async function copyOut(t){
    try { await navigator.clipboard.writeText(t); return true; }
    catch(_){
      const ta = document.createElement("textarea"); ta.value = t; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
      document.body.appendChild(ta); ta.select(); let ok = false; try { ok = document.execCommand("copy"); } catch(_){} ta.remove(); return ok;
    }
  }
  T.invite = async say => {
    const text = T.inviteText();
    if (navigator.share && matchMedia("(pointer:coarse)").matches){         // 폰: 공유 창(카톡 등)
      try { await navigator.share({ title: "승강기 현장 관리 팀 초대", text }); say("받은 사람이 로그인하면 아래 '승인 대기'에 나옵니다. 설정을 닫았다 다시 열면 새로 보입니다."); return; }
      catch(e){ if (e.name === "AbortError") return; }
    }
    const ok = await copyOut(text);
    say(ok ? "초대 글을 복사했습니다. 카톡·문자 창에 붙여 넣어 보내 주세요." : "복사하지 못했습니다. '보낼 글 보기'의 주소를 직접 보내 주세요: " + T.inviteLink());
  };
  T.renderMembers = async (box, teams = []) => {
    // 팀 이름을 안 넘겨받았으면(배포 직후 예전 화면 코드와 섞여 열렸을 때 등) 팀 공용 설정의 팀으로
    if (!teams.length) teams = teamNames();
    box.innerHTML = `<h3>팀원 관리</h3><p class="hint">불러오는 중…</p>`;
    const [q, seen] = await Promise.all([
      db.collection("members").get(),
      db.collection("seen").get().then(s => { const o = {}; s.forEach(d => o[d.id] = d.data().at?.toMillis?.() || 0); return o; }, () => null)
    ]);
    const rows = []; q.forEach(d => rows.push({ id:d.id, ...d.data(), seen: seen?.[d.id] || 0 }));
    const teamOf = m => teams.includes(m.team) ? m.team : "";
    const bySeen = (a, b) => b.seen - a.seen;
    const seenLine = m => { if (!seen) return ""; const s = seenText(m.seen); return `<small class="seen${s.old ? " old" : ""}">최종 접속 ${s.t}</small>`; };
    // 팀 고르기: 승인 대기 줄에서는 승인할 때 넣을 팀, 승인된 줄에서는 고르면 바로 옮긴다
    const pick = (m, pending) => {
      const cur = pending ? "" : teamOf(m);
      return `<select class="${cur ? "" : "none"}" data-team-of="${m.id}" aria-label="${esc(m.name)} 팀">`
        + `<option value="">${pending ? "팀 고르기" : "팀 없음"}</option>`
        + teams.map(t => `<option value="${esc(t)}" ${t === cur ? "selected" : ""}>${esc(t)}</option>`).join("") + `</select>`;
    };
    const row = m => {
      const me = m.id === T.user.uid, pending = m.status !== "active";
      const lost = !pending && m.team && !teamOf(m) ? ` · 예전 팀 ${esc(m.team)}` : "";
      return `<div class="member"><div class="nm">${esc(m.name)}${me ? " (나)" : ""}<small>${esc(m.email)} · ${me ? "관리자" : pending ? "승인 대기" : "승인됨"}${lost}</small>${seenLine(m)}</div>
        <div class="m-ctl">${teams.length && !me ? pick(m, pending) : ""}${me ? "" : pending
          ? `<button data-m="${m.id}" data-op="del">거절</button><button class="primary" data-m="${m.id}" data-op="on">승인</button>`
          : `<button data-m="${m.id}" data-op="off">내보내기</button>`}</div></div>`;
    };
    // 관리자(나)는 팀과 상관없이 설정·전체를 다루므로 맨 위에 따로, 팀 고르기 없이
    const pend = rows.filter(m => m.status !== "active").sort(bySeen), mine = rows.filter(m => m.id === T.user.uid && m.status === "active"),
          act = rows.filter(m => m.status === "active" && m.id !== T.user.uid);
    const groups = [...teams.map(t => ({ name:t, list: act.filter(m => teamOf(m) === t) })), { name:"팀 없음", none:true, list: act.filter(m => !teamOf(m)) }]
      .filter(g => g.list.length);
    const head = (name, n, none) => `<h4 class="m-group">${esc(name)} <span class="num">${n}명</span>${none && teams.length ? `<small class="m-hint">· 팀을 골라 넣어 주세요</small>` : ""}</h4>`;
    box.innerHTML = `<h3>팀원 관리</h3>`
      + `<div class="m-invite"><button class="primary" data-invite>팀원 초대하기</button>`
      + `<p class="hint">앱 주소와 가입 방법을 카톡·문자로 보냅니다. 받은 사람이 구글로 로그인하면 아래 '승인 대기'에 나오고, 팀을 골라 승인하면 됩니다.</p>`
      + `<details><summary>보낼 글 보기</summary><pre>${esc(T.inviteText())}</pre></details></div>`
      + (teams.length ? `<p class="hint">팀원 옆에서 팀을 고르면 바로 옮겨집니다. 팀원이 앱을 열면 그 팀 현장이 먼저 보이고, 전체·다른 팀도 눌러 볼 수 있습니다. 팀원은 설정을 바꿀 수 없습니다.</p>` : "")
      + (seen ? `<p class="hint">최종 접속은 관리자인 나에게만 보입니다.</p>`
              : `<p class="hint">최종 접속을 보려면 Firebase 콘솔에서 새 Firestore 규칙을 게시해 주세요.</p>`)
      + mine.map(row).join("")
      + (pend.length ? head("승인 대기", pend.length) + pend.map(row).join("") : "")
      + groups.map(g => head(g.name, g.list.length, g.none) + g.list.sort(bySeen).map(row).join("")).join("");
    const say = t => { let p = box.querySelector(".m-say"); if (!p){ p = document.createElement("p"); p.className = "hint m-say"; p.setAttribute("role", "status"); box.querySelector("h3").after(p); } p.textContent = t; };
    box.onchange = async e => {
      const sel = e.target.closest("[data-team-of]"); if (!sel) return;
      const m = rows.find(x => x.id === sel.dataset.teamOf);
      if (!m || m.status !== "active") { sel.classList.toggle("none", !sel.value); return; }      // 승인 대기: 승인할 때 넣는다
      sel.disabled = true;
      try { await db.doc("members/" + m.id).update({ team: sel.value }); }
      catch(err){ sel.disabled = false; say("팀을 바꾸지 못했습니다: " + (err.message || err)); return; }
      if (m.id === T.user.uid){ T.me = { ...T.me, team: sel.value }; chip(); }
      await T.renderMembers(box, teams);
      say(sel.value ? `${m.name}님을 ${sel.value}${euro(sel.value)} 옮겼습니다. 다음에 앱을 열 때부터 그 팀 현장이 먼저 보입니다.`
                    : `${m.name}님을 팀에서 뺐습니다. 다음에 앱을 열 때부터 마지막으로 보던 화면이 그대로 보입니다.`);
    };
    box.onclick = async e => {
      const inv = e.target.closest("[data-invite]");
      if (inv) return T.invite(t => {                                     // 알림 글은 단추 바로 아래에
        let p = box.querySelector(".m-inv-say");
        if (!p){ p = document.createElement("p"); p.className = "m-inv-say"; p.setAttribute("role", "status"); inv.after(p); }
        p.textContent = t;
      });
      const b = e.target.closest("[data-m]"); if (!b) return;
      b.disabled = true;
      const ref = db.doc("members/" + b.dataset.m);
      if (b.dataset.op === "on"){
        const t = box.querySelector(`[data-team-of="${b.dataset.m}"]`)?.value || "";
        await ref.update({ status:"active", team:t });                 // 팀은 관리자가 고른 것만 (가입할 때 스스로 적은 값은 지운다)
      }
      else if (b.dataset.op === "off") await ref.update({ status:"pending" });
      else { await ref.delete(); db.doc("seen/" + b.dataset.m).delete().catch(() => {}); }
      T.renderMembers(box, teams);
    };
  };
  /* 설정에서 팀 이름을 고치거나 팀을 지웠을 때: { 예전 이름: 새 이름 } 대로 팀원의 팀도 바꾼다 (관리자만). 바꾼 사람 수 */
  T.moveMemberTeams = async map => {
    const from = Object.keys(map).filter(k => map[k] !== k);
    if (!from.length) return 0;
    const q = await db.collection("members").get(), b = db.batch();
    let n = 0;
    q.forEach(d => { const t = d.data().team; if (t && from.includes(t)){ b.update(d.ref, { team: map[t] }); n++; } });
    if (n) await b.commit();
    if (from.includes(T.me?.team)){ T.me = { ...T.me, team: map[T.me.team] }; chip(); }
    return n;
  };
})();
