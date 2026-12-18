/* QR·번호로 현장 찾기
   - 승강기 안 QR 스티커는 국가승강기정보센터 주소(https://m.elevator.go.kr/qrcode.do?no_plaq=승강기번호 7자리)를 담고 있다.
     폰 카메라로 찍거나 번호를 넣으면, 우리 팀 현장이면 그 현장 카드를 바로 열고,
     아니면 공개 정보(건물·호기·유지관리업체·검사·이번 달 점검)를 보여 주고 팀 현장으로 등록할 수 있게 한다.
   - QR 읽기: BarcodeDetector가 있으면(안드로이드 크롬·삼성 인터넷) 그걸로, 없으면(아이폰 사파리 등) vendor/jsQR.min.js.
     카메라를 못 쓰면 '사진으로 읽기'(사진을 찍어 읽기)나 번호 입력으로.
   - index.html 본문 스크립트의 전역(state, siteCard, siteInfo, callApi, teamGroups, load …)을 그대로 쓴다. 그 스크립트 다음에 불러야 한다.
   - 앱 주소에 ?no=2028966 을 붙여 열면 그 번호를, ?scan=1 이면 카메라를 바로 연다 (홈 화면 아이콘을 길게 누르면 나오는 바로가기). */
(function(){
  const INFO_QR = no => `https://m.elevator.go.kr/qrcode.do?no_plaq=${encodeURIComponent(no)}`;
  const digits = v => String(v ?? "").replace(/\D/g, "");
  const norm = v => digits(v).replace(/^0+/, "");               // 0057852 와 57852 를 같은 번호로 본다
  const pad7 = d => d.length >= 5 && d.length < 7 ? d.padStart(7, "0") : d;
  const unitNo = v => { const t = String(v ?? "").trim(); return /^\d{4}-?\d{3}$/.test(t) ? digits(t) : /^\d{5,7}$/.test(t) ? pad7(t) : ""; };

  /* QR 내용이나 입력한 값 → 승강기번호 7자리. 승강기 번호가 아니면 "" */
  function elevNoFrom(text){
    const t = String(text || "").trim(); if (!t) return "";
    let u = null; if (/^https?:\/\//i.test(t)) { try { u = new URL(t); } catch(_){} }
    if (u){
      for (const k of ["no_plaq", "elevator_no", "elevatorNo", "elvtrNo", "elevNo", "no"]){
        const n = unitNo(u.searchParams.get(k)); if (n) return n;
      }
      // 정보센터 주소인데 인자 이름이 다르면 주소 안의 7자리 번호
      if (/(^|\.)elevator\.go\.kr$|(^|\.)koelsa\.or\.kr$/i.test(u.hostname)){ const m = (u.pathname + u.search).match(/(?:^|\D)(\d{7})(?!\d)/); if (m) return m[1]; }
      return "";
    }
    const m = t.match(/(?:^|\D)(\d{4})-?(\d{3})(?!\d)/);            // 2028966, 2028-966
    if (m) return m[1] + m[2];
    return unitNo(t);                                               // 앞의 0을 빼고 적은 번호
  }

  const css = `
.toast{z-index:40}
.qr-sheet{max-height:calc(100vh - 12px);max-height:calc(100dvh - 12px);overflow-y:auto;overscroll-behavior:contain}
.qr-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.qr-x{border:1px solid var(--line);background:var(--bg);border-radius:9px;padding:5px 12px;font-weight:600;font-size:calc(13px * var(--fs,1))}
#qrScan{display:flex;flex-direction:column;gap:10px}
.qr-cam{position:relative;width:min(100%,46vh,420px);aspect-ratio:1/1;margin:0 auto;background:#0b1114;border-radius:14px;overflow:hidden}
.qr-cam video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.qr-aim{position:absolute;inset:10%;border:2px solid rgba(255,255,255,.92);border-radius:14px;box-shadow:0 0 0 999px rgba(0,0,0,.32)}
.qr-cam.off{aspect-ratio:auto;width:100%;min-height:96px;display:flex;align-items:center;justify-content:center;background:var(--bg);border:1px dashed var(--line)}
.qr-cam.off video,.qr-cam.off .qr-aim{display:none}
.qr-msg{position:absolute;left:8px;right:8px;bottom:8px;margin:0;text-align:center;color:#fff;font-size:calc(13px * var(--fs,1));line-height:1.45;background:rgba(0,0,0,.55);border-radius:8px;padding:6px 8px}
.qr-cam.off .qr-msg{position:static;background:none;padding:16px 14px;color:var(--muted)}
.qr-msg.bad{background:rgba(194,59,47,.85)}
.qr-cam.off .qr-msg.bad{background:none;color:var(--risk);font-weight:600}
.qr-torch{position:absolute;top:8px;right:8px;border:1px solid rgba(255,255,255,.6);background:rgba(0,0,0,.45);color:#fff;border-radius:999px;padding:4px 12px;font-weight:600;font-size:calc(12.5px * var(--fs,1))}
.qr-torch[aria-pressed="true"]{background:#ffd54a;color:#111;border-color:#ffd54a}
.qr-btns{display:flex;gap:8px}
.qr-btns button{flex:1;border:1px solid var(--line);background:var(--bg);border-radius:10px;padding:10px;font-weight:600}
.qr-btns button.primary{background:var(--accent);border-color:var(--accent);color:var(--surface)}
.qr-form input{flex:1;min-width:0;font:inherit;font-family:var(--font-num);font-size:calc(16px * var(--fs,1));color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:9px 10px}
.qr-form button{background:var(--accent);border-color:var(--accent);color:var(--surface)}
#qrOut{display:flex;flex-direction:column;gap:10px}
#qrOut:empty{display:none}
.qr-res-h{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;font-size:calc(12.5px * var(--fs,1));color:var(--muted)}
.qr-res-h .badge{align-self:center}
.qr-sheet .site{margin:0}
.qr-sheet .hint{font-size:calc(13px * var(--fs,1));color:var(--muted);margin:0}
.qr-sheet .hint.err{color:var(--risk)}
.qr-sheet label.check{display:flex;align-items:center;gap:8px;font-size:calc(14px * var(--fs,1));color:var(--fg)}
.qr-sheet label.check input{width:20px;height:20px;margin:0;flex:none;accent-color:var(--accent)}
.qr-sheet label.check small{color:var(--muted);font-size:calc(12px * var(--fs,1));margin-left:auto;text-align:right}
.qr-sheet .find-team select{background:var(--surface)}
.qr-link{align-self:flex-start;font-size:calc(13px * var(--fs,1));font-weight:600;color:var(--accent)}
.qr-sheet .note button{border:1px solid var(--line);background:var(--bg);border-radius:8px;padding:3px 10px;font-weight:600;margin-left:6px}
`;
  const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"/><path d="M8 12h8"/></svg>`;

  let sheet, video, canvas, stream = null, track = null, timer = 0, scanning = false, starting = false, wantCam = false, camGen = 0;
  let detector;                                                    // undefined: 아직 모름, null: 없음 → jsQR
  let seq = 0, cur = null, lastBad = "", addMode = false;          // addMode: '+ 현장 추가'로 열었을 때 (제목·안내만 다름)
  const q = id => document.getElementById(id);

  function build(){
    if (sheet) return;
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    sheet = document.createElement("div");
    sheet.className = "sheet-bg"; sheet.id = "qrSheet"; sheet.hidden = true;
    sheet.innerHTML = `
      <div class="sheet qr-sheet" role="dialog" aria-modal="true" aria-labelledby="qrTitle">
        <div class="qr-top"><h2 id="qrTitle">QR·번호로 현장 찾기</h2><button type="button" class="qr-x" data-qr="close">닫기</button></div>
        <div id="qrScan">
          <div class="qr-cam off" id="qrCam">
            <video id="qrVideo" playsinline muted autoplay></video>
            <div class="qr-aim" aria-hidden="true"></div>
            <p class="qr-msg" id="qrMsg" role="status"></p>
            <button type="button" class="qr-torch" id="qrTorch" aria-pressed="false" hidden>플래시</button>
          </div>
          <div class="qr-btns"><button type="button" data-qr="cam" id="qrCamBtn">카메라 켜기</button><button type="button" data-qr="photo">사진으로 읽기</button></div>
          <input type="file" id="qrFile" accept="image/*" capture="environment" hidden>
          <form class="finder-row qr-form" id="qrForm" autocomplete="off">
            <input id="qrNo" inputmode="numeric" enterkeyhint="search" placeholder="승강기 번호 7자리 (예: 2028966)" aria-label="승강기 번호">
            <button type="submit">열기</button>
          </form>
        </div>
        <div id="qrOut"></div>
      </div>`;
    // 다른 시트(지도·메모·팀 옮기기)가 이 시트 위에 뜨도록 그 앞에 둔다
    const before = q("mapSheet"); before ? before.before(sheet) : document.body.appendChild(sheet);
    video = q("qrVideo"); canvas = document.createElement("canvas");
    sheet.addEventListener("click", onClick);
    q("qrForm").addEventListener("submit", e=>{ e.preventDefault(); const v = q("qrNo").value; q("qrNo").blur(); lookup(v); });
    q("qrFile").addEventListener("change", e=>{ const f = e.target.files?.[0]; e.target.value = ""; if (f) readPhoto(f); });
    q("qrTorch").addEventListener("click", toggleTorch);
    // 메모·팀 옮기기 시트를 닫으면 카드(메모 줄·팀)를 새로 그린다
    const mo = new MutationObserver(()=>{ if (!sheet.hidden && cur?.kind === "mine") paintMine(); });
    ["memoSheet", "teamSheet"].forEach(id=>{ const el = q(id); if (el) mo.observe(el, {attributes: true, attributeFilter: ["hidden"]}); });
  }

  /* ---------- 열기·닫기 ---------- */
  const gated = ()=>!!document.querySelector(".app > .gate:not([hidden])");
  function openSheet(o = {}){
    if (gated()){ toast("로그인하고 승인된 뒤에 쓸 수 있습니다."); return false; }
    build();
    sheet.hidden = false; cur = null; seq++; lastBad = "";
    addMode = !!o.add; q("qrTitle").textContent = addMode ? "현장 추가 · QR·번호" : "QR·번호로 현장 찾기";
    showScan(true); setOut("");
    q("qrNo").value = "";
    const pc = document.documentElement.dataset.layout === "pc";
    if (o.camera !== false && !pc) startCam();
    else { camIdle(pc ? "번호를 넣거나 '카메라 켜기'를 눌러 주세요." : ""); if (pc) q("qrNo").focus(); }
    return true;
  }
  function closeSheet(){
    if (!sheet) return;
    stopCam(); sheet.hidden = true; cur = null; seq++;
  }
  function showScan(on){ q("qrScan").hidden = !on; }
  function setOut(html){ q("qrOut").innerHTML = html; }
  function setMsg(t, bad){ const m = q("qrMsg"); m.textContent = t; m.classList.toggle("bad", !!bad); }
  function camIdle(t, bad){ q("qrCam").classList.add("off"); setMsg(t || (addMode ? "승강기 안 QR 스티커를 찍거나 아래에 번호를 넣으면, 같은 건물 호기를 골라 내 현장으로 넣을 수 있습니다." : "승강기 안 QR 스티커를 찍으면 그 현장이 바로 열립니다."), bad); q("qrCamBtn").hidden = false; q("qrCamBtn").textContent = bad ? "카메라 다시 켜기" : "카메라 켜기"; }

  /* ---------- 카메라 ---------- */
  function loadJsQR(){
    if (window.jsQR) return Promise.resolve();
    return loadJsQR.p ||= new Promise((ok, no)=>{
      const s = document.createElement("script"); s.src = "vendor/jsQR.min.js";
      s.onload = ()=>ok(); s.onerror = ()=>{ loadJsQR.p = null; no(new Error("JSQR")); };
      document.head.appendChild(s);
    });
  }
  async function getDetector(){
    if (detector !== undefined) return detector;
    try {
      if ("BarcodeDetector" in window && (await BarcodeDetector.getSupportedFormats()).includes("qr_code"))
        return detector = new BarcodeDetector({formats: ["qr_code"]});
    } catch(_){}
    await loadJsQR();                                               // 실패하면 다음에 다시 시도
    return detector = null;
  }
  function camError(e){
    const n = e?.name || "";
    if (e?.message === "JSQR") return "QR 읽기 도구를 불러오지 못했습니다. 인터넷 연결을 확인하거나 번호를 넣어 주세요.";
    if (n === "NotAllowedError" || n === "SecurityError") return "카메라 권한이 꺼져 있습니다. 브라우저 설정에서 이 사이트의 카메라를 허용하거나, '사진으로 읽기'를 써 주세요.";
    if (n === "NotFoundError" || n === "OverconstrainedError" || n === "DevicesNotFoundError") return "카메라를 찾지 못했습니다. 번호를 넣어 주세요.";
    if (n === "NotReadableError" || n === "TrackStartError") return "다른 앱이 카메라를 쓰고 있습니다. 그 앱을 닫고 다시 켜 주세요.";
    return "카메라를 켜지 못했습니다. '사진으로 읽기'나 번호 입력을 써 주세요.";
  }
  async function startCam(){
    if (scanning || starting || !sheet || sheet.hidden) return;
    if (!navigator.mediaDevices?.getUserMedia){
      camIdle(window.isSecureContext === false ? "카메라는 https 주소에서만 켜집니다." : "이 브라우저는 카메라를 바로 쓸 수 없습니다. '사진으로 읽기'나 번호 입력을 써 주세요.", true);
      return;
    }
    wantCam = true; q("qrCamBtn").hidden = true; setMsg("카메라를 켜는 중…", false);
    const g = ++camGen; starting = true;
    let s;
    try {
      [s] = await Promise.all([
        navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: "environment"}, width: {ideal: 1280}, height: {ideal: 720}}}),
        getDetector(),
      ]);
    } catch(e){
      starting = false;
      if (g === camGen && !sheet.hidden){ wantCam = false; camIdle(camError(e), true); }
      return;
    }
    starting = false;
    if (g !== camGen || sheet.hidden || q("qrScan").hidden){ s.getTracks().forEach(t=>t.stop()); return; }   // 그사이 껐거나 닫았거나 결과를 보는 중
    stream = s; track = s.getVideoTracks()[0];
    video.srcObject = s;
    try { await video.play(); } catch(_){}
    q("qrCam").classList.remove("off");
    const caps = track?.getCapabilities?.() || {};
    q("qrTorch").hidden = !caps.torch; q("qrTorch").setAttribute("aria-pressed", "false");
    if ((caps.focusMode || []).includes("continuous")) track.applyConstraints({advanced: [{focusMode: "continuous"}]}).catch(()=>{});
    setMsg("승강기 안 QR 스티커를 네모 안에 맞춰 주세요");
    scanning = true; tick();
  }
  function stopCam(){
    scanning = false; camGen++; clearTimeout(timer);
    if (stream) stream.getTracks().forEach(t=>t.stop());
    stream = track = null;
    if (video) video.srcObject = null;
    if (sheet){ q("qrTorch").hidden = true; }
  }
  async function toggleTorch(){
    if (!track) return;
    const on = q("qrTorch").getAttribute("aria-pressed") !== "true";
    try { await track.applyConstraints({advanced: [{torch: on}]}); q("qrTorch").setAttribute("aria-pressed", String(on)); } catch(_){}
  }
  /* 화면 가운데 네모(80%)만 잘라 읽는다: jsQR은 작은 그림일수록 빠르다 */
  function decodeJsQR(src, w, h, frac, max, inv){
    const side = Math.min(w, h) * frac, size = Math.max(1, Math.min(max, Math.round(side)));
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d", {willReadFrequently: true});
    ctx.drawImage(src, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
    const r = window.jsQR(ctx.getImageData(0, 0, size, size).data, size, size, {inversionAttempts: inv || "dontInvert"});
    return r?.data || "";
  }
  async function tick(){
    if (!scanning) return;
    let text = "";
    try {
      if (video.readyState >= 2 && video.videoWidth){
        if (detector){ const r = await detector.detect(video); text = r?.[0]?.rawValue || ""; }
        else if (window.jsQR) text = decodeJsQR(video, video.videoWidth, video.videoHeight, 0.8, 480);
      }
    } catch(_){}
    if (!scanning) return;
    if (text && found(text)) return;
    timer = setTimeout(tick, 140);
  }
  /* 읽은 QR → 승강기 번호면 조회. 아니면 안내하고 계속 찍는다 */
  function found(text){
    const no = elevNoFrom(text);
    if (!no){
      if (text !== lastBad){ lastBad = text; setMsg("승강기 QR이 아닙니다. 승강기 안 QR 스티커를 찍어 주세요.", true); setTimeout(()=>{ if (scanning && lastBad === text) setMsg("승강기 안 QR 스티커를 네모 안에 맞춰 주세요"); }, 2500); }
      return false;
    }
    try { navigator.vibrate?.(60); } catch(_){}
    lookup(no, text);
    return true;
  }
  /* 사진으로 읽기: 카메라를 바로 못 쓰는 브라우저·권한 거부 때 */
  async function readPhoto(file){
    stopCam(); camIdle("사진에서 QR을 찾는 중…");
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no)=>{ const i = new Image(); i.onload = ()=>ok(i); i.onerror = no; i.src = url; });
      const d = await getDetector().catch(()=>null);
      let text = "";
      if (d){ const r = await d.detect(img).catch(()=>[]); text = r?.[0]?.rawValue || ""; }
      if (!text && !window.jsQR) await loadJsQR();
      const w = img.naturalWidth, h = img.naturalHeight;
      if (!text) text = decodeJsQR(img, w, h, 1, 1400, "attemptBoth") || decodeJsQR(img, w, h, 0.6, 1000, "attemptBoth");
      if (!text){ camIdle("사진에서 QR을 찾지 못했습니다. QR이 화면 가운데에 크게 나오게 다시 찍어 주세요.", true); return; }
      if (!found(text)) camIdle("승강기 QR이 아닙니다. 승강기 안 QR 스티커를 찍어 주세요.", true);
    } catch(e){ camIdle(e?.message === "JSQR" ? camError(e) : "사진을 읽지 못했습니다. 다시 찍어 주세요.", true); }
    finally { URL.revokeObjectURL(url); }
  }

  /* ---------- 조회 ---------- */
  const until = (fn, ms)=>new Promise(res=>{
    const t0 = Date.now();
    (function poll(){ let v = false; try { v = fn(); } catch(_){} if (v || Date.now() - t0 > ms) return res(!!v); setTimeout(poll, 250); })();
  });
  const siteByNo = no => state.sites.find(s=>!s.custom && norm(s.elevNo) === norm(no));   // 번호 없는 기기(id x…)는 QR·번호로 찾지 않는다
  function teamOf(no){                                             // 설정에 등록된 번호면 그 팀 이름
    const cfg = loadCfg(); if (!allNos(cfg).some(n=>norm(n) === norm(no))) return "";
    const g = teamGroups(cfg).find(g=>g.nos.some(n=>norm(n) === norm(no)));
    return g ? g.name : "우리 팀";
  }
  const canRegister = ()=>!window.Team?.user || Team.isAdmin || !!window.SiteAdd?.isMember();
  const asMember = ()=>!!(window.Team?.user && !Team.isAdmin && window.SiteAdd?.isMember());   // 팀원: 서버 목록에 '넣기'만 (add.js)
  const cmpDate = d => d ? `${d.getMonth()+1}/${d.getDate()}(${WD[d.getDay()]})` : "";
  const links = (no, qrUrl)=>`<a class="qr-link" href="${esc(qrUrl || INFO_QR(no))}" target="_blank" rel="noopener">국가승강기정보센터에서 보기 ↗</a>`;
  const foot = `<div class="sheet-actions"><button type="button" data-qr="again">다시 찍기</button><button type="button" data-qr="close">닫기</button></div>`;

  async function lookup(raw, qrText){
    const no = elevNoFrom(raw);
    if (!no){ setOut(`<p class="hint err">승강기 번호 7자리를 넣어 주세요. (예: 2028966)</p>`); return; }
    const my = ++seq;
    stopCam(); wantCam = false; showScan(false);
    const qrUrl = /^https:\/\/([a-z0-9-]+\.)*elevator\.go\.kr\//i.test(String(qrText || "")) ? String(qrText) : INFO_QR(no);
    setOut(`<p class="hint">승강기 <b class="num">${esc(no)}</b> 찾는 중…</p>`);
    // 우리 현장인데 현장 목록을 아직 불러오는 중이면 기다린다
    if (teamOf(no) && !siteByNo(no)){
      setOut(`<p class="hint">승강기 <b class="num">${esc(no)}</b> · 현장 목록을 불러오는 중…</p>`);
      await until(()=>siteByNo(no) || (state.sites.length && !loadRunning), 90000);
    }
    if (my !== seq) return;
    const s = siteByNo(no);
    if (s){ cur = {kind: "mine", site: s, no, qrUrl}; paintMine(); return; }
    const cfg = loadCfg();
    if (!(cfg.key || cfg.proxy)){
      setOut(`<p class="hint">승강기 <b class="num">${esc(no)}</b>는 지금 보이는 현장에 없습니다. 설정에서 공공데이터포털 인증키를 넣으면 정보센터에서 찾아 보여 줍니다.</p>${links(no, qrUrl)}${foot}`);
      return;
    }
    let info, chk, units;
    try {
      [info, chk, units] = await Promise.all([
        siteInfo({...cfg, nos: []}, no),                              // nos를 비워 두면 조회 오류를 그대로 알려 준다
        monthCheck(cfg, no).catch(()=>undefined),
        buildingUnits(cfg, no).catch(()=>null),
      ]);
    } catch(e){
      if (my === seq) setOut(`<p class="hint err">${esc(explain(e))}</p>${links(no, qrUrl)}${foot}`);
      return;
    }
    if (my !== seq) return;
    if (!info.addr && /^승강기 \d+$/.test(info.name)){
      setOut(`<p class="hint err">정보센터에서 승강기 <b class="num">${esc(no)}</b>를 찾지 못했습니다. 번호를 다시 확인해 주세요.</p>${links(no, qrUrl)}${foot}`);
      return;
    }
    const sc = jget(SITE_KEY); sc[no] = {at: Date.now(), site: info}; jset(SITE_KEY, sc);   // 등록하면 다시 부르지 않게
    cur = {kind: "pub", site: info, no, qrUrl, units, chk};
    paintPub();
  }
  async function monthCheck(cfg, no){
    const rows = await callApi(cfg, "ElevatorSelfCheckService/getSelfCheckList", {pageNo: 1, numOfRows: 1, yyyymm: ym(TODAY.getFullYear(), TODAY.getMonth()), elevator_no: no});
    const r = rows.find(x=>x.selchkBeginDate);
    return r ? {date: parseDate(r.selchkBeginDate), inspector: r.selchkUsnm || "", result: r.selchkResultNm || "", rg: rgDay(r.registDt)} : null;
  }
  async function buildingUnits(cfg, no){
    const rows = await callApi(cfg, "BuldElevatorService/getBuldElvtrList", {elevator_no: no, pageNo: 1, numOfRows: 100});
    return rows.filter(x=>x.elevatorNo).map(x=>({no: String(x.elevatorNo), asign: x.elvtrAsignNo || "", kind: x.elvtrKindNm || "", bld: x.buldNm || ""}))
      .sort((a, b)=>(+a.asign || 0) - (+b.asign || 0));
  }

  /* 우리 현장: 다른 탭과 같은 현장 카드를 그대로 (메모·브리핑·팀 옮기기·길찾기·완료 표시) */
  function paintMine(){
    const s = cur.site, c = state.checks.find(x=>x.siteId === s.id) || {siteId: s.id, done: false, date: null};
    const team = teamGroups(loadCfg()).filter(g=>g.nos.length).length > 1 ? teamOf(s.elevNo) : "";
    setOut(`<div class="qr-res-h"><span class="badge d">우리 현장</span><span>${team ? esc(team) + " · " : ""}${state.y !== TODAY.getFullYear() || state.m !== TODAY.getMonth() ? `${state.m+1}월 기준` : "이번 달 점검"}</span></div>
      ${siteCard(c, {actions: !c.done})}
      ${links(s.elevNo, cur.qrUrl)}${foot}`);
  }
  /* 우리 현장이 아닌 승강기: 공개 정보 + 팀 현장으로 등록 */
  function paintPub(){
    const {site: s, chk, units} = cur, mon = TODAY.getMonth() + 1;
    const team = teamOf(s.elevNo);
    const badge = chk ? `<span class="badge d">${mon}월 점검완료 ${cmpDate(chk.date)}</span>` : chk === null ? `<span class="badge t">${mon}월 점검 기록 없음</span>` : "";
    const meta = [
      `<span class="num">${esc(s.elevNo)}</span>`,
      s.kind && `<span>${esc(s.kind)}</span>`,
      s.company && `<span>유지관리 ${esc(s.company)}</span>`,
      chk?.inspector && `<span>점검자 ${esc(chk.inspector)}</span>`,
      chk?.result && `<span>결과 ${esc(chk.result)}</span>`,
      chk && inputTag({done: true, ...chk}),
      s.expire && `<span>검사 유효 ~${esc(s.expire)}</span>`,
      s.lastInsp && `<span>최근 검사 ${esc(s.lastInsp)} ${esc(s.lastKind)} ${esc(s.lastResult)}</span>`,
      expireBadge(s), riskBadge(s), ageBadge(s), mngrInfo(s),
    ].filter(Boolean).join("");
    const card = `<article class="site"><div class="name">${esc(s.name)}${placeTag(s)}</div>${badge}<div class="meta">${meta}</div>
      ${s.addr ? `<button class="addr" data-qr="nav" aria-label="${esc(s.addr)} 지도에서 보기">${esc(s.addr)} <span class="map-ic" aria-hidden="true">지도</span></button>` : ""}</article>`;
    let reg;
    if (team) reg = `<p class="note">${esc(team)} 현장으로 등록돼 있지만 아직 불러오지 않았습니다. ${asMember() ? "잠시 뒤 다시 찍거나 앱을 다시 열면 카드로 보입니다." : "설정에서 '저장하고 불러오기'를 누르면 카드로 보입니다."}</p>`;
    else if (!canRegister()) reg = `<p class="note">우리 팀 현장이 아닙니다. 현장 등록은 관리자만 할 수 있습니다.<button type="button" data-qr="copy">번호 복사</button></p>`;
    else {
      const have = new Set(allNos(loadCfg()).map(norm));
      const list = units?.length ? [...units] : [];
      if (!list.some(u=>norm(u.no) === norm(s.elevNo))) list.unshift({no: s.elevNo, asign: (s.name.match(/(\d+)호기$/) || [])[1] || "", kind: s.kind});
      const gs = teamGroups(loadCfg()), mem = asMember(), mine = mem ? SiteAdd.memberTeam() : "";
      const ti = mine ? gs.findIndex(g=>g.name === mine) : teamIndexFor(gs, s.elevNo, s.addr);
      // 팀원: 관리자가 정해 준 내 팀에 넣는다 (팀이 아직 없으면 고르게). 넣자마자 팀 전체에 보이고, 빼기·옮기기는 관리자가 한다
      const teamRow = mine ? `<input type="hidden" id="qrTeam" value="${ti}"><p class="find-team">넣을 팀 <b>${esc(mine)}</b> (내 팀)</p>`
        : `<label class="find-team">넣을 팀 <select id="qrTeam">${gs.map((g, i)=>`<option value="${i}" ${i === ti ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></label>`;
      reg = `<div class="found qr-reg">
        <div class="bld">${mem ? "내 현장으로 추가" : "우리 팀 현장으로 등록"}${list.length > 1 ? `<small>같은 건물 승강기 ${list.length}대 · 함께 넣을 호기를 고르세요</small>` : ""}</div>
        ${list.length > 2 ? `<label class="check all"><input type="checkbox" id="qrAll"> 전체 선택</label>` : ""}
        ${list.map(u=>{ const on = have.has(norm(u.no)), me = norm(u.no) === norm(s.elevNo);
          return `<label class="check"><input type="checkbox" class="qrpick" value="${esc(u.no)}" ${on ? "checked disabled" : me ? "checked" : ""}> ${esc(u.asign || "?")}호기 <small>${esc(u.no)}${u.kind ? ` · ${esc(u.kind)}` : ""}${on ? " · 등록됨" : me ? " · 찍은 승강기" : ""}</small></label>`; }).join("")}
        ${teamRow}
        ${mem ? `<p class="hint">넣으면 팀 전체에 바로 보입니다. 잘못 넣었으면 관리자에게 빼 달라고 해 주세요.</p>` : ""}
        <button type="button" class="primary" data-qr="reg">${mem ? "내 현장으로 추가" : "등록하고 불러오기"}</button></div>`;
    }
    setOut(`<div class="qr-res-h"><span class="badge t">우리 현장 아님</span><span>국가승강기정보센터 공개 정보</span></div>${card}${reg}${links(s.elevNo, cur.qrUrl)}${foot}`);
    q("qrAll")?.addEventListener("change", e=>sheet.querySelectorAll(".qrpick:not(:disabled)").forEach(c=>c.checked = e.target.checked));
  }
  /* 팀 현장으로 등록: 설정의 팀 목록에 넣고(팀 로그인 중이면 팀 공용 설정에) 새로 불러온 뒤 카드로 연다 */
  async function register(btn){
    const s = cur.site, my = seq;
    const picks = [...sheet.querySelectorAll(".qrpick:checked:not(:disabled)")].map(c=>c.value);
    if (!picks.length){ toast("넣을 호기를 골라 주세요."); return; }
    const cfg = loadCfg(), gs = teamGroups(cfg), ti = Math.min(gs.length - 1, +q("qrTeam").value || 0);
    const have = new Set(gs.flatMap(g=>g.nos).map(norm)), add = picks.filter(n=>!have.has(norm(n)));
    (cur.units || []).forEach(u=>{ if (add.includes(u.no)) nameHint[u.no] = `${u.bld || buldName(s)}${u.asign ? ` ${u.asign}호기` : ""}`.trim(); });
    if (asMember()) return registerMember(btn, add.length ? add : picks, gs[ti].name);
    gs[ti].nos.push(...add);
    const c = {key: cfg.key || "", nos: gs.flatMap(g=>g.nos), groups: gs, groupsVer: GROUPS_VER, inputUrl: cfg.inputUrl || "", proxy: cfg.proxy || ""};
    btn.disabled = true; btn.textContent = "등록하는 중…";
    try { if (window.Team?.user) await Team.saveSettings(c); }
    catch(e){ btn.disabled = false; btn.textContent = "등록하고 불러오기"; toast("등록하지 못했습니다: " + (e.message || e)); return; }
    saveCfg({...c, sample: false});
    if (!q("settings").hidden) fillSettings();
    if (my !== seq) return;
    setOut(`<p class="hint">${esc(gs[ti].name)}에 ${add.length}대를 넣었습니다. 현장 정보를 불러오는 중…</p>`);
    await load();
    if (my === seq && !sheet.hidden) lookup(s.elevNo, cur?.qrUrl);
  }

  /* 팀원: 서버의 지금 목록에 붙여 넣는다(add.js). 그사이 다른 사람이 넣은 번호면 넣지 않고 불러오기만 */
  async function registerMember(btn, picks, teamName){
    const s = cur.site, my = seq, label = btn.textContent;
    const labels = Object.fromEntries(picks.map(n=>[n, nameHint[n] || (norm(n) === norm(s.elevNo) ? s.name : "")]));
    btn.disabled = true; btn.textContent = "넣는 중…";
    let r;
    try { r = await SiteAdd.add(picks, teamName, labels); }
    catch(e){ btn.disabled = false; btn.textContent = label; toast(SiteAdd.explainAdd(e)); return; }
    if (my !== seq) return;
    setOut(`<p class="hint">${r.added.length ? `${esc(teamName)}에 ${r.added.length}대를 넣었습니다.` : "이미 우리 팀 현장으로 등록돼 있었습니다."} 현장 정보를 불러오는 중…</p>`);
    await load();
    if (my === seq && !sheet.hidden) lookup(s.elevNo, cur?.qrUrl);
  }

  /* ---------- 시트 안 버튼 ---------- */
  async function onClick(e){
    if (e.target === sheet){ closeSheet(); return; }
    const cp = e.target.closest("[data-copyno]");
    if (cp){ const no = cp.dataset.copyno; copyText(no).then(ok=>toast(ok ? `승강기번호 ${no} 복사 완료. 정보센터 입력 화면에 붙여 넣으세요.` : `승강기번호 ${no}`)); return; }
    const b = e.target.closest("[data-qr]");
    if (b){
      const a = b.dataset.qr;
      if (a === "close") closeSheet();
      else if (a === "again"){ cur = null; seq++; setOut(""); showScan(true); q("qrNo").value = ""; startCam(); }
      else if (a === "cam") startCam();
      else if (a === "photo"){ stopCam(); wantCam = false; camIdle("QR이 화면 가운데에 크게 나오게 사진을 찍어 주세요."); q("qrFile").click(); }
      else if (a === "nav" && cur) openMapSheet(cur.site);
      else if (a === "copy" && cur) copyText(cur.site.elevNo).then(ok=>toast(ok ? `승강기번호 ${cur.site.elevNo}를 복사했습니다.` : `승강기번호 ${cur.site.elevNo}`));
      else if (a === "reg" && cur) register(b);
      return;
    }
    const act = e.target.closest("[data-act]");
    if (!act || cur?.kind !== "mine") return;
    const s = cur.site, c = state.checks.find(x=>x.siteId === s.id), k = act.dataset.act;
    if (k === "nav") openMapSheet(s);
    else if (k === "memo") openMemo(s);
    else if (k === "brief") copyBrief(s);
    else if (k === "team") openTeamSheet(s);
    else if (k === "done" && c){
      const first = new Date(state.y, state.m, 1), last = new Date(state.y, state.m, daysIn(state.y, state.m));
      const def = TODAY < first ? first : TODAY > last ? last : TODAY;
      act.closest(".actions").innerHTML = `
        <label class="pick">점검한 날짜<input type="date" id="qrPick" min="${isoDay(first)}" max="${isoDay(last)}" value="${isoDay(def)}"></label>
        <button data-act="done-cancel" data-id="${esc(s.id)}">취소</button>
        <button class="primary" data-act="done-save" data-id="${esc(s.id)}">완료 저장</button>`;
    } else if (k === "done-cancel") paintMine();
    else if (k === "done-save" && c){
      const v = q("qrPick").value, d = v && new Date(v + "T00:00:00");
      if (!d || d.getFullYear() !== state.y || d.getMonth() !== state.m){ q("qrPick").focus(); return; }
      act.disabled = true;
      try { const entry = await Manual.set(ym(state.y, state.m), s.id, v); applyManual(c, entry); state.manual = {...state.manual, [String(s.id)]: entry}; }
      catch(err){ toast("저장하지 못했습니다: " + (err.message || err)); }
      render(); if (cur?.site === s) paintMine();
    } else if (k === "undo" && c){
      if (!confirmUndo(s, c)) return;
      act.disabled = true;
      try { await Manual.remove(ym(state.y, state.m), s.id); undoManual(c); if (state.manual) delete state.manual[String(s.id)]; }
      catch(err){ toast("취소하지 못했습니다. 표시한 사람이나 관리자만 취소할 수 있습니다."); }
      render(); if (cur?.site === s) paintMine();
    }
  }

  /* ---------- 머리글 버튼 · 주소로 바로 열기 ---------- */
  const btn = document.createElement("button");
  btn.type = "button"; btn.id = "openScan"; btn.className = "gear qr-open";
  btn.setAttribute("aria-label", "QR·번호로 현장 찾기");
  btn.innerHTML = `${ICON}<span>QR</span>`;
  btn.onclick = ()=>openSheet({camera: true});
  const gear = q("openSettings"); if (gear) gear.before(btn);
  // 머리글이 좁으면(폴드 커버 화면) 제목이 두 줄로 접히고 버튼 글자는 줄바꿈하지 않는다
  if (!document.getElementById("qrBtnCss")){ const st = document.createElement("style"); st.id = "qrBtnCss"; st.textContent = `.qr-open{display:inline-flex;align-items:center;gap:4px;padding-inline:8px}.qr-open svg{width:15px;height:15px;flex:none}.top-r>*{white-space:nowrap;flex:none}`; document.head.appendChild(st); }

  document.addEventListener("keydown", e=>{
    if (e.key !== "Escape" || !sheet || sheet.hidden) return;
    if (["mapSheet", "memoSheet", "teamSheet"].some(id=>q(id) && !q(id).hidden)) return;   // 위에 뜬 시트가 먼저
    closeSheet();
  });
  // 다른 앱으로 넘어가면 카메라를 끄고, 돌아오면 다시 켠다
  document.addEventListener("visibilitychange", ()=>{
    if (!sheet || sheet.hidden) return;
    if (document.hidden){ const was = scanning; stopCam(); wantCam = was; }
    else if (wantCam && !q("qrScan").hidden) startCam();
  });

  const P = new URLSearchParams(location.search), pNo = P.get("no"), pScan = P.has("scan");
  if (pNo || pScan){
    P.delete("no"); P.delete("scan");
    try { history.replaceState(null, "", location.pathname + (P.toString() ? "?" + P : "") + location.hash); } catch(_){}
    const ready = ()=>(!window.Team || (Team.user && Team.me?.status === "active")) && !gated() && (state.sites.length > 0 || loadRunning);
    until(ready, 30000).then(ok=>{ if (ok && openSheet({camera: !pNo}) && pNo) lookup(pNo); });
  }

  window.QRFind = {open: openSheet, lookup: no=>{ if (!sheet || sheet.hidden) openSheet({camera: false}); return lookup(no); }, elevNoFrom};
})();
