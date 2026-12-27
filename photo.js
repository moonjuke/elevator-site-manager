/* 특이사항 사진: 현장 메모 '이 호기'의 특이사항 아래에 사진을 붙인다.
   - 사진은 이 폰(브라우저 IndexedDB 'elv-photo')에만 저장한다. 팀 메모(Firestore)·서버에는 올리지 않으므로 팀원에게는 보이지 않는다.
   - 카메라로 찍거나 앨범에서 여러 장 고르면 긴 변 1600px JPEG로 줄여(보통 장당 0.2~0.5MB) 바로 저장한다. 메모 '저장'을 누르지 않아도 남는다.
   - 작은 사진을 누르면 크게 보기: 넘겨 보기(밀기·화살표), 사진을 누르면 확대, 보내기(카톡 등), 내려받기, 지우기. 폰 뒤로 가기·Esc로 닫힌다.
   - 승강기번호(호기)별로 묶는다. 현장 카드 메모 줄에 '사진 N장', 정보 전체(detail.js) 현장 메모 칸에도 작은 사진.
   - 로그아웃해도 지우지 않는다(이 폰 사람이 찍은 사진). 앱·사이트 데이터를 지우면 함께 지워진다.
   index.html 본문 스크립트의 전역($, esc, toast, memoTeam)을 쓴다. 그 스크립트 다음에 불러야 한다.
   사진 수가 바뀌면 window에 'sitephoto' 이벤트를 보낸다(카드·정보 전체 다시 그리기). */
(function(){
  const DB = "elv-photo", ST = "photos", MAX = 1600, QUAL = 0.82, TH = 300;
  const q = id => document.getElementById(id);
  const counts = new Map();        // 승강기번호 → 장수 (카드에 바로 쓰려고 미리 센다)
  const lists = new Map();         // 승강기번호 → [{id, no, at, w, h, size}] 새것부터
  const turls = new Map();         // 사진 id → 작은 사진 주소
  let dbp = null, broken = "", box = null, boxNo = null, busy = "";
  const norm = no => String(no || "").trim();
  const team = ()=>{ try { return typeof memoTeam === "function" && memoTeam(); } catch(_){ return false; } };
  const when = t => { const d = new Date(t); return `${d.getFullYear() !== new Date().getFullYear() ? d.getFullYear() + "." : ""}${d.getMonth()+1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const md = t => { const d = new Date(t); return `${d.getMonth()+1}/${d.getDate()}`; };
  const mb = n => n >= 1048576 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;
  const changed = ()=>{ try { window.dispatchEvent(new Event("sitephoto")); } catch(_){} };

  /* ---------- 이 폰 저장소 (IndexedDB) ---------- */
  function db(){
    if (dbp) return dbp;
    dbp = new Promise((ok, no)=>{
      if (!window.indexedDB) return no(new Error("NOIDB"));
      let r; try { r = indexedDB.open(DB, 1); } catch(e){ return no(e); }
      r.onupgradeneeded = ()=>{ const s = r.result.createObjectStore(ST, {keyPath: "id"}); s.createIndex("no", "no"); };
      r.onsuccess = ()=>{ const d = r.result; d.onversionchange = ()=>{ d.close(); dbp = null; }; ok(d); };
      r.onerror = ()=>no(r.error || new Error("IDB"));
      r.onblocked = ()=>no(new Error("BLOCKED"));
    });
    dbp.catch(e=>{ broken = e?.name || e?.message || "IDB"; dbp = null; });
    return dbp;
  }
  async function run(mode, fn){
    const d = await db();
    return new Promise((ok, no)=>{
      const t = d.transaction(ST, mode), s = t.objectStore(ST); let out;
      Promise.resolve(fn(s, v=>{ out = v; })).catch(no);
      t.oncomplete = ()=>ok(out);
      t.onerror = ()=>no(t.error);
      t.onabort = ()=>no(t.error || new Error("ABORT"));
    });
  }
  const req = (r, set)=>{ r.onsuccess = ()=>set(r.result); };
  async function loadCounts(){
    const m = new Map();
    await run("readonly", s=>{
      const ix = s.index("no"), c = ix.openKeyCursor ? ix.openKeyCursor() : ix.openCursor();
      c.onsuccess = ()=>{ const k = c.result; if (!k) return; m.set(k.key, (m.get(k.key) || 0) + 1); k.continue(); };
    });
    counts.clear(); m.forEach((n, no)=>counts.set(no, n));
    if (m.size) changed();
  }
  async function listOf(no){
    no = norm(no);
    if (lists.has(no)) return lists.get(no);
    const rows = await run("readonly", (s, set)=>req(s.index("no").getAll(no), set)) || [];
    rows.sort((a, b)=>b.at - a.at);
    rows.forEach(r=>{ if (!turls.has(r.id) && r.thumb) turls.set(r.id, URL.createObjectURL(r.thumb)); });
    const meta = rows.map(({id, no, at, w, h, size})=>({id, no, at, w, h, size}));
    lists.set(no, meta); counts.set(no, meta.length);
    return meta;
  }
  const getOne = id => run("readonly", (s, set)=>req(s.get(id), set));

  /* ---------- 줄이기: 긴 변 1600px JPEG + 작은 사진(짧은 변 300px) ---------- */
  function loadImg(file){
    return new Promise((ok, no)=>{
      const u = URL.createObjectURL(file), i = new Image();
      i.onload = ()=>ok({i, u}); i.onerror = ()=>{ URL.revokeObjectURL(u); no(new Error("IMG")); };
      i.src = u;
    });
  }
  function draw(img, w0, h0, s, qual){
    const w = Math.max(1, Math.round(w0 * s)), h = Math.max(1, Math.round(h0 * s));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, w, h);             // 투명 PNG는 흰 바탕으로
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
    x.drawImage(img, 0, 0, w, h);                             // 폰 사진의 회전 정보(EXIF)는 브라우저가 맞춰서 그린다
    return new Promise((ok, no)=>c.toBlob(b=>{ c.width = c.height = 0; b ? ok({b, w, h}) : no(new Error("CANVAS")); }, "image/jpeg", qual));
  }
  async function shrink(file){
    const {i, u} = await loadImg(file);
    try {
      const w0 = i.naturalWidth, h0 = i.naturalHeight; if (!w0 || !h0) throw new Error("IMG");
      const big = await draw(i, w0, h0, Math.min(1, MAX / Math.max(w0, h0)), QUAL);
      const small = await draw(i, w0, h0, Math.min(1, TH / Math.min(w0, h0)), 0.72);
      return {blob: big.b, w: big.w, h: big.h, thumb: small.b};
    } finally { URL.revokeObjectURL(u); }
  }
  const isImg = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(f.name || "");
  async function addFiles(no, files){
    no = norm(no);
    const fs = [...files].filter(isImg); if (!fs.length || !no) return;
    let ok = 0, bad = 0, full = false;
    for (const [k, f] of fs.entries()){
      setBusy(fs.length > 1 ? `사진 줄여서 저장하는 중… ${k+1}/${fs.length}` : "사진 줄여서 저장하는 중…");
      let r;
      try { r = await shrink(f); } catch(_){ bad++; continue; }
      const rec = {id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, no, at: Date.now(), w: r.w, h: r.h, size: r.blob.size, blob: r.blob, thumb: r.thumb};
      try { await run("readwrite", s=>{ s.put(rec); }); }
      catch(e){ if (/Quota/i.test(e?.name || "")){ full = true; break; } bad++; continue; }
      const list = lists.get(no) || [];
      list.unshift({id: rec.id, no, at: rec.at, w: rec.w, h: rec.h, size: rec.size});
      lists.set(no, list); counts.set(no, list.length);
      turls.set(rec.id, URL.createObjectURL(rec.thumb));
      ok++; paintBox();
    }
    setBusy("");
    if (ok){ try { navigator.storage?.persist?.(); } catch(_){} changed(); }
    toast(full ? `폰 저장 공간이 모자라 ${ok ? `${ok}장만 ` : ""}저장했습니다. 폰 저장 공간을 비워 주세요.`
      : bad && !ok ? "사진을 열지 못했습니다. JPG·PNG 사진으로 다시 골라 주세요."
      : `사진 ${ok}장을 이 폰에 저장했습니다.${bad ? ` (${bad}장은 열지 못함)` : ""}`);
  }
  async function remove(no, id){
    await run("readwrite", s=>{ s.delete(id); });
    const list = (lists.get(no) || []).filter(p=>p.id !== id);
    lists.set(no, list); counts.set(no, list.length);
    const u = turls.get(id); if (u){ URL.revokeObjectURL(u); turls.delete(id); }
    paintBox(); changed();
  }

  /* ---------- 메모 시트 안 '특이사항 사진' ---------- */
  const css = `
.ph-box{display:flex;flex-direction:column;gap:8px;border:1px dashed var(--line);border-radius:12px;padding:10px;background:var(--bg)}
.ph-h{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;font-size:calc(12.5px * var(--fs,1));color:var(--muted)}
.ph-h b{color:var(--fg);font-weight:600}
.ph-h small{font-size:calc(11.5px * var(--fs,1));color:var(--accent);font-weight:600}
.ph-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:6px}
.ph-grid[hidden]{display:none}
.ph-th{position:relative;display:block;aspect-ratio:1/1;padding:0;border:1px solid var(--line);border-radius:9px;overflow:hidden;background:var(--surface);cursor:zoom-in}
.ph-th img{width:100%;height:100%;object-fit:cover;display:block}
.ph-th span{position:absolute;left:0;right:0;bottom:0;padding:10px 4px 2px;font-size:calc(10.5px * var(--fs,1));font-weight:600;color:#fff;text-align:left;background:linear-gradient(transparent,rgba(0,0,0,.55))}
.ph-msg{margin:0;font-size:calc(12px * var(--fs,1));color:var(--muted)}
.ph-msg.busy{color:var(--accent);font-weight:600}
.ph-msg.err{color:var(--risk)}
.ph-msg[hidden]{display:none}
.ph-acts{display:flex;gap:8px}
.ph-acts button{flex:1;border:1px solid var(--line);background:var(--surface);color:var(--fg);border-radius:10px;padding:10px 6px;font:inherit;font-size:calc(13.5px * var(--fs,1));font-weight:600;white-space:nowrap}
.ph-acts button[hidden]{display:none}
.ph-acts button:disabled{opacity:.5}
.ph-strip{display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:6px;max-width:520px}
.ph-strip + small{display:block;margin-top:4px}
html[data-layout="cover"] .ph-grid{grid-template-columns:repeat(auto-fill,minmax(64px,1fr))}
html[data-layout="cover"] .ph-acts button{font-size:calc(12.5px * var(--fs,1));padding:9px 4px}
html[data-layout="pc"] .ph-grid{grid-template-columns:repeat(auto-fill,minmax(96px,1fr))}
.ph-view{position:fixed;inset:0;z-index:60;background:#000;color:#fff;display:flex;flex-direction:column}
.ph-view[hidden]{display:none}
.ph-top,.ph-bot{flex:none;display:flex;align-items:center;gap:8px;padding:10px max(12px,env(safe-area-inset-right,0px)) 10px max(12px,env(safe-area-inset-left,0px))}
.ph-top{padding-top:max(10px,env(safe-area-inset-top,0px))}
.ph-bot{padding-bottom:max(12px,env(safe-area-inset-bottom,0px));justify-content:center}
.ph-pos{flex:1;min-width:0;font-size:calc(13px * var(--fs,1));line-height:1.35}
.ph-pos small{display:block;color:#b9c3ca;font-size:calc(11.5px * var(--fs,1))}
.ph-view button{border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.08);color:#fff;border-radius:10px;padding:9px 14px;font:inherit;font-size:calc(13.5px * var(--fs,1));font-weight:600}
.ph-view button[hidden]{display:none}
.ph-bot button{flex:1;max-width:160px}
.ph-bot button.del{color:#ffb3ab;border-color:rgba(255,140,128,.55)}
.ph-stage{position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:pan-y pinch-zoom}
.ph-stage img{max-width:100%;max-height:100%;object-fit:contain;user-select:none;-webkit-user-drag:none;cursor:zoom-in}
.ph-stage.zoom{display:block;overflow:auto;touch-action:auto}
.ph-stage.zoom img{max-width:none;max-height:none;cursor:zoom-out}
.ph-nav{position:absolute;top:50%;transform:translateY(-50%);width:44px;height:64px;padding:0!important;font-size:calc(26px * var(--fs,1))!important;line-height:1;border-radius:10px;background:rgba(0,0,0,.35)!important}
.ph-nav.prev{left:max(8px,env(safe-area-inset-left,0px))} .ph-nav.next{right:max(8px,env(safe-area-inset-right,0px))}
.ph-stage.zoom .ph-nav{display:none}
.ph-load{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#b9c3ca;font-size:calc(13px * var(--fs,1));pointer-events:none}
html[data-layout="pc"] .ph-bot button{max-width:180px}
@media (pointer:coarse){.ph-nav{display:none}}
`;
  const coarse = ()=>{ try { return matchMedia("(pointer: coarse)").matches; } catch(_){ return true; } };
  function build(){
    if (box) return;
    const note = q("mNote")?.closest("label"); if (!note) return;
    box = document.createElement("div");
    box.className = "ph-box"; box.id = "phBox";
    box.innerHTML = `<div class="ph-h"><b>특이사항 사진</b><small id="phHint"></small></div>
      <div class="ph-grid" id="phGrid" hidden></div>
      <p class="ph-msg" id="phMsg" hidden></p>
      <div class="ph-acts"><button type="button" data-ph="cam" id="phCamBtn">사진 찍기</button><button type="button" data-ph="pick" id="phPickBtn">앨범에서 고르기</button></div>
      <input type="file" id="phCam" accept="image/*" capture="environment" hidden>
      <input type="file" id="phPick" accept="image/*" multiple hidden>`;
    note.after(box);
    box.addEventListener("click", e=>{
      const b = e.target.closest("[data-ph]"); if (!b || busy) return;
      q(b.dataset.ph === "cam" ? "phCam" : "phPick").click();
    });
    for (const id of ["phCam", "phPick"]) q(id).addEventListener("change", e=>{
      const fs = [...(e.target.files || [])]; e.target.value = "";
      if (fs.length && boxNo) addFiles(boxNo, fs);
    });
    // 메모 시트를 닫으면 붙인 곳을 비운다 (작은 사진 주소는 다시 열 때 쓰려고 남긴다)
    new MutationObserver(()=>{ if (q("memoSheet")?.hidden){ boxNo = null; } }).observe(q("memoSheet"), {attributes: true, attributeFilter: ["hidden"]});
  }
  function setBusy(t){ busy = t; paintBox(); }
  function thumbs(no, list){
    return list.map((p, k)=>`<button type="button" class="ph-th" data-ph-open="${esc(p.id)}" aria-label="특이사항 사진 ${k+1} 크게 보기 (${md(p.at)})">${turls.has(p.id) ? `<img src="${turls.get(p.id)}" alt="" loading="lazy" decoding="async">` : ""}<span>${md(p.at)}</span></button>`).join("");
  }
  function paintBox(){
    if (!box || !boxNo) return;
    const list = lists.get(boxNo), g = q("phGrid"), m = q("phMsg");
    q("phHint").textContent = team() ? "이 폰에만 저장 · 팀원에게는 안 보임" : "이 폰에만 저장";
    g.dataset.phNo = boxNo;
    g.innerHTML = list ? thumbs(boxNo, list) : "";
    g.hidden = !list?.length;
    const cam = coarse();
    q("phCamBtn").hidden = !cam;                                  // PC(마우스)는 카메라 대신 파일 고르기만
    q("phPickBtn").textContent = cam ? "앨범에서 고르기" : "사진 파일 넣기";
    box.querySelectorAll("[data-ph]").forEach(b=>b.disabled = !!busy || !!broken);
    m.className = "ph-msg" + (busy ? " busy" : broken ? " err" : "");
    m.textContent = busy || (broken ? "이 브라우저에서는 사진을 저장할 수 없습니다. (사생활 보호 모드면 일반 창에서 열어 주세요)"
      : !list ? "사진 불러오는 중…"
      : !list.length ? "사진을 찍거나 고르면 바로 이 폰에 저장됩니다. 메모 '저장'을 누르지 않아도 남습니다."
      : `${list.length}장 · ${mb(list.reduce((a, p)=>a + (p.size || 0), 0))} · 누르면 크게 봅니다`);
    m.hidden = false;
  }
  /* 메모 시트를 열 때 (index.html openMemo) */
  function mount(site){
    build(); if (!box) return;
    boxNo = norm(site?.elevNo || site?.id);
    paintBox();
    if (!lists.has(boxNo)) listOf(boxNo).then(()=>{ if (boxNo) paintBox(); }, ()=>paintBox());
  }

  /* ---------- 정보 전체(detail.js)의 작은 사진 줄 ---------- */
  function fill(root){
    (root || document).querySelectorAll(".ph-strip[data-ph-no]").forEach(el=>{
      const no = el.dataset.phNo, put = list=>{ if (el.isConnected) el.innerHTML = thumbs(no, list); };
      if (lists.has(no)) put(lists.get(no)); else listOf(no).then(put, ()=>{});
    });
  }
  const strip = no => counts.get(norm(no)) ? `<div class="ph-strip" data-ph-no="${esc(norm(no))}"></div>` : "";

  /* ---------- 크게 보기 ---------- */
  let view = null, vNo = null, vIdx = 0, vUrl = null, vGen = 0, canShareFiles = false;
  function buildView(){
    if (view) return;
    view = document.createElement("div");
    view.className = "ph-view"; view.id = "phView"; view.hidden = true;
    view.setAttribute("role", "dialog"); view.setAttribute("aria-modal", "true"); view.setAttribute("aria-label", "특이사항 사진");
    view.innerHTML = `<div class="ph-top"><div class="ph-pos" id="phPos"></div><button type="button" data-pv="close">닫기</button></div>
      <div class="ph-stage" id="phStage"><img id="phImg" alt=""><div class="ph-load" id="phLoad" hidden>불러오는 중…</div>
        <button type="button" class="ph-nav prev" data-pv="prev" aria-label="이전 사진">‹</button><button type="button" class="ph-nav next" data-pv="next" aria-label="다음 사진">›</button></div>
      <div class="ph-bot"><button type="button" data-pv="share" id="phShare" hidden>보내기</button><button type="button" data-pv="save">내려받기</button><button type="button" class="del" data-pv="del">지우기</button></div>`;
    document.body.appendChild(view);
    try { canShareFiles = !!(navigator.share && navigator.canShare && navigator.canShare({files: [new File([new Blob(["x"], {type: "image/jpeg"})], "x.jpg", {type: "image/jpeg"})]})); } catch(_){}
    view.addEventListener("click", e=>{
      const b = e.target.closest("[data-pv]");
      if (b){ act(b.dataset.pv); return; }
      if (e.target.id === "phImg" && !moved) zoom(e);
    });
    // 밀어서 넘기기 (확대하지 않았을 때)
    let sx = 0, sy = 0, down = false, moved = false;
    const stage = q("phStage");
    stage.addEventListener("pointerdown", e=>{ down = !stage.classList.contains("zoom") && e.isPrimary; moved = false; sx = e.clientX; sy = e.clientY; });
    stage.addEventListener("pointermove", e=>{ if (down && Math.hypot(e.clientX - sx, e.clientY - sy) > 12) moved = true; });
    stage.addEventListener("pointerup", e=>{
      if (!down) return; down = false;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) step(dx < 0 ? 1 : -1);
      setTimeout(()=>{ moved = false; }, 0);
    });
    stage.addEventListener("pointercancel", ()=>{ down = false; });
    window.addEventListener("popstate", ()=>{ if (!view.hidden && !history.state?.phview) closeView(true); });
    document.addEventListener("keydown", e=>{
      if (!view || view.hidden) return;
      if (e.key === "Escape"){ e.preventDefault(); e.stopImmediatePropagation(); closeView(); }
      else if (e.key === "ArrowLeft"){ e.preventDefault(); step(-1); }
      else if (e.key === "ArrowRight"){ e.preventDefault(); step(1); }
    }, true);
  }
  async function openView(no, id){
    buildView();
    const list = await listOf(no).catch(()=>null); if (!list?.length) return;
    vNo = no; vIdx = Math.max(0, list.findIndex(p=>p.id === id));
    if (view.hidden){
      view.hidden = false;
      if (!history.state?.phview) try { history.pushState({...(history.state || {}), phview: 1}, ""); } catch(_){}
    }
    q("phShare").hidden = !canShareFiles;
    show();
    requestAnimationFrame(()=>view.querySelector("[data-pv=close]")?.focus({preventScroll: true}));
  }
  function closeView(fromHistory){
    if (!view || view.hidden) return;
    view.hidden = true; vGen++;
    q("phImg").removeAttribute("src");
    if (vUrl){ URL.revokeObjectURL(vUrl); vUrl = null; }
    if (!fromHistory && history.state?.phview) history.back();
  }
  async function show(){
    const list = lists.get(vNo) || [], p = list[vIdx]; if (!p){ closeView(); return; }
    const g = ++vGen, img = q("phImg"), stage = q("phStage");
    stage.classList.remove("zoom"); img.style.width = img.style.height = "";
    q("phPos").innerHTML = `${vIdx + 1} / ${list.length} · ${esc(p.no)}<small>${when(p.at)} 저장 · ${p.w}×${p.h} · ${mb(p.size || 0)} · 이 폰에만 있음</small>`;
    view.querySelectorAll(".ph-nav").forEach(b=>b.hidden = list.length < 2);
    if (turls.has(p.id)){ img.src = turls.get(p.id); }          // 원본을 읽는 동안 작은 사진부터
    q("phLoad").hidden = false;
    const r = await getOne(p.id).catch(()=>null);
    if (g !== vGen) return;
    q("phLoad").hidden = true;
    if (!r?.blob){ q("phPos").innerHTML += `<small>사진을 읽지 못했습니다.</small>`; return; }
    if (vUrl) URL.revokeObjectURL(vUrl);
    vUrl = URL.createObjectURL(r.blob); img.src = vUrl;
  }
  function step(d){
    const n = (lists.get(vNo) || []).length; if (n < 2) return;
    vIdx = (vIdx + d + n) % n; show();
  }
  function zoom(e){
    const stage = q("phStage"), img = q("phImg"), p = (lists.get(vNo) || [])[vIdx]; if (!p) return;
    if (stage.classList.contains("zoom")){ stage.classList.remove("zoom"); img.style.width = img.style.height = ""; return; }
    const r = img.getBoundingClientRect(), fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
    const k = Math.max(2, p.w / Math.max(1, r.width)) , w = Math.round(r.width * Math.min(k, 4)), h = Math.round(r.height * Math.min(k, 4));
    stage.classList.add("zoom"); img.style.width = w + "px"; img.style.height = h + "px";
    stage.scrollLeft = Math.max(0, fx * w - stage.clientWidth / 2); stage.scrollTop = Math.max(0, fy * h - stage.clientHeight / 2);
  }
  const fileName = p => { const d = new Date(p.at), z = n=>String(n).padStart(2, "0"); return `${p.no}_특이사항_${d.getFullYear()}${z(d.getMonth()+1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}.jpg`; };
  async function act(a){
    if (a === "close") return closeView();
    if (a === "prev") return step(-1);
    if (a === "next") return step(1);
    const p = (lists.get(vNo) || [])[vIdx]; if (!p) return;
    if (a === "del"){
      if (!confirm("이 사진을 지울까요?\n이 폰에만 있던 사진이라 지우면 되살릴 수 없습니다.")) return;
      try { await remove(vNo, p.id); } catch(_){ toast("사진을 지우지 못했습니다."); return; }
      toast("사진을 지웠습니다.");
      const n = (lists.get(vNo) || []).length;
      if (!n) closeView(); else { vIdx = Math.min(vIdx, n - 1); show(); }
      return;
    }
    const r = await getOne(p.id).catch(()=>null); if (!r?.blob){ toast("사진을 읽지 못했습니다."); return; }
    const name = fileName(p);
    if (a === "share"){
      const f = new File([r.blob], name, {type: "image/jpeg"});
      try { await navigator.share({files: [f], title: `${p.no} 특이사항 사진`}); }
      catch(e){ if (e?.name !== "AbortError") toast("보내지 못했습니다. '내려받기'로 저장한 뒤 보내 주세요."); }
    } else if (a === "save"){
      const u = URL.createObjectURL(r.blob), l = document.createElement("a");
      l.href = u; l.download = name; document.body.appendChild(l); l.click(); l.remove();
      setTimeout(()=>URL.revokeObjectURL(u), 60000);
      toast("사진을 내려받았습니다. (폰: 갤러리 '다운로드' 앨범 또는 내 파일)");
    }
  }
  document.addEventListener("click", e=>{
    const b = e.target.closest("[data-ph-open]"); if (!b) return;
    const host = b.closest("[data-ph-no]"); if (!host) return;
    e.preventDefault(); e.stopPropagation();
    openView(host.dataset.phNo, b.dataset.phOpen);
  }, true);
  if (history.state?.phview) try { const h = {...history.state}; delete h.phview; history.replaceState(h, ""); } catch(_){}     // 연 채 새로고침했으면 닫힌 상태로 시작

  { const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st); }
  loadCounts().catch(()=>{});
  window.SitePhoto = {mount, fill, strip, count: no => counts.get(norm(no)) || 0, open: openView};
})();
