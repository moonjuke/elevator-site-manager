/* 내 현장 추가 (팀원도)
   - 팀 버튼 줄 끝의 '+ 현장 추가'(관리자·팀원·혼자 쓸 때 모두)와 팀원 설정의 '내 현장 추가'를 누르면 QR·번호 시트(qr.js)가 열린다.
     찍거나 번호를 넣으면 같은 건물 호기를 골라, 팀원은 관리자가 정해 준 '내 팀'에 바로 넣는다.
   - 팀원은 settings/app 의 현장 목록(nos·groups)에 '넣기'만 할 수 있다. 빼기·다른 팀으로 옮기기·팀 이름 바꾸기·인증키 등은 관리자만
     (firestore.rules 의 memberAddOnly). 넣을 때는 서버의 지금 목록을 읽어 그 위에 붙인다(트랜잭션) → 다른 사람이 넣은 것을 덮어쓰지 않는다.
   - 누가 언제 무엇을 넣었는지 settings/app.added[승강기번호] = {uid, name, team, at, label} 로 남긴다 (최근 LOG_MAX건).
     관리자는 설정 '팀원이 추가한 현장'에서 보고 빼기를 한다. 아직 안 본 것이 있으면 설정 버튼에 숫자가 뜬다.
   - 관리자가 오래 켜 둔 앱으로 설정을 저장해도 그사이 팀원이 넣은 현장이 지워지지 않게, 저장 직전에 서버 목록을 다시 읽어 합친다 (Team.saveSettings 감싸기).
   - 앱으로 돌아올 때(5분에 한 번) 팀 설정을 다시 읽어, 다른 사람이 넣은 현장도 앱을 다시 열지 않고 보이게 한다.
   - index.html 본문 스크립트의 전역(loadCfg, teamGroups, myTeam, load, loadRunning, toast, esc, $, 설정 팀 칸 함수들)과 team.js(Team), qr.js(QRFind)를 쓴다.
     그 스크립트들 다음에 불러야 한다. */
(function(){
  const T = window.Team;
  const LOG_MAX = 200, SYNC_GAP = 5 * 60 * 1000, SEEN_KEY = "elv-addseen";
  const norm = v => String(v ?? "").replace(/\D/g, "").replace(/^0+/, "");   // 0057852 와 57852 를 같은 번호로
  const db = () => firebase.firestore();
  const teamOn = () => !!(T?.user && window.firebase);
  const isMember = () => !!(T?.user && !T.isAdmin && T.me?.status === "active");
  const canAdd = () => !T?.user || T.isAdmin || isMember();
  /* 팀원이 넣을 팀: 관리자가 정해 준 내 팀(설정에 그 팀이 있을 때). 없으면 "" → 시트에서 고른다 */
  const memberTeam = () => { const t = myTeam(); return t && teamGroups(loadCfg()).some(g=>g.name === t) ? t : ""; };
  const when = ms => { const d = new Date(ms); return `${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`; };

  /* ---------- 팀원: 서버 목록에 붙여 넣기 ---------- */
  async function add(nos, teamName, labels = {}){
    const ref = db().doc("settings/app");
    const who = {uid: T.user.uid, name: T.me?.name || T.user.displayName || ""};
    const r = await db().runTransaction(async tx=>{
      const d = await tx.get(ref);
      if (!d.exists) throw new Error("관리자가 아직 팀 설정을 저장하지 않았습니다.");
      const x = d.data(), nosNow = (x.nos || []).map(String);
      const groups = (Array.isArray(x.groups) ? x.groups : []).map(g=>({name: String(g.name || ""), nos: (g.nos || []).map(String)}));
      const gi = groups.findIndex(g=>g.name === teamName);
      if (gi < 0) throw new Error(`설정에 '${teamName}' 팀이 없습니다. 관리자에게 팀 설정을 한 번 저장해 달라고 해 주세요.`);
      const have = new Set([...nosNow, ...groups.flatMap(g=>g.nos)].map(norm));
      const fresh = [...new Set(nos.map(String))].filter(n=>!have.has(norm(n)));
      if (!fresh.length) return {data: x, added: []};                 // 그사이 다른 사람이 넣었으면 그대로
      groups[gi].nos.push(...fresh);
      const at = Date.now(), log = {...(x.added || {})};
      fresh.forEach(n=>{ log[n] = {uid: who.uid, name: who.name, team: teamName, at, label: String(labels[n] || "").slice(0, 60)}; });
      const up = {nos: [...nosNow, ...fresh], groups, added: Object.fromEntries(Object.entries(log).sort((a, b)=>(b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, LOG_MAX))};
      tx.update(ref, up);
      return {data: {...x, ...up}, added: fresh};
    });
    window.TEAM_CFG = r.data; syncAt = Date.now();
    return {added: r.added, already: nos.filter(n=>!r.added.includes(n))};
  }
  /* 권한 오류를 알아듣게 (규칙을 아직 게시하지 않았을 때 등) */
  function explainAdd(e){
    const m = String(e?.code || e?.message || e);
    if (/permission/i.test(m)) return "넣을 권한이 없습니다. 관리자가 Firebase 보안 규칙을 새로 게시해야 팀원도 현장을 넣을 수 있습니다.";
    if (/unavailable|network|offline/i.test(m)) return "인터넷 연결이 불안정합니다. 잠시 뒤 다시 눌러 주세요.";
    return e?.message || m;
  }

  /* ---------- 관리자가 저장할 때: 그사이 팀원이 넣은 번호를 지우지 않게 합친다 ---------- */
  if (T?.saveSettings){
    const orig = T.saveSettings;
    T.saveSettings = async c=>{
      let extra = [];
      try {
        const d = await db().doc("settings/app").get(), x = d.exists ? d.data() : null;
        if (x && window.TEAM_CFG && Array.isArray(c.nos) && Array.isArray(c.groups)){
          const base = new Set((TEAM_CFG.nos || []).map(norm)), out = new Set(c.nos.map(norm));
          // 이 앱이 마지막으로 받은 목록(TEAM_CFG)엔 없고 서버엔 있는 번호 = 그사이 다른 사람이 넣은 것. 관리자가 뺀 번호는 base 에 있어서 안 걸린다
          extra = (x.nos || []).map(String).filter(n=>!base.has(norm(n)) && !out.has(norm(n)));
          if (extra.length){
            const gs = c.groups.map(g=>({...g, nos: [...g.nos]}));
            extra.forEach(n=>{
              const sg = (x.groups || []).find(g=>(g.nos || []).map(String).includes(n));
              let i = sg ? gs.findIndex(g=>g.name === sg.name) : -1; if (i < 0) i = 0;
              gs[i].nos.push(n);
            });
            c = {...c, groups: gs, nos: [...c.nos, ...extra]};
          }
        }
      } catch(_){}                                                   // 못 읽으면 예전처럼 그대로 저장
      await orig(c);
      if (extra.length) setTimeout(()=>toast(`그사이 팀원이 넣은 현장 ${extra.length}대도 함께 저장했습니다.`), 600);
    };
  }

  /* ---------- 앱으로 돌아오면 팀 설정 다시 읽기 ---------- */
  let syncAt = Date.now();
  const sig = c => JSON.stringify([c?.nos || [], (c?.groups || []).map(g=>[g.name, g.nos]), c?.customs || [], c?.key || "", c?.proxy || ""]);
  async function syncCfg(){
    if (!teamOn() || T.me?.status !== "active" || !window.TEAM_CFG) return;
    if (Date.now() - syncAt < SYNC_GAP || !$("settings").hidden) return;      // 설정을 고치는 중이면 건드리지 않는다
    syncAt = Date.now();
    const d = await db().doc("settings/app").get(); if (!d.exists) return;
    const x = d.data(), changed = sig(x) !== sig(TEAM_CFG);
    window.TEAM_CFG = x;
    paintBadge();
    if (changed && !loadRunning) load();
  }
  document.addEventListener("visibilitychange", ()=>{ if (document.visibilityState === "visible") syncCfg().catch(()=>{}); });

  /* ---------- 관리자: 설정 버튼 숫자 · 설정 '팀원이 추가한 현장' ---------- */
  const logOf = c => Object.entries(c?.added || {}).filter(([n, v])=>n && v && v.at).map(([no, v])=>({no, ...v})).sort((a, b)=>b.at - a.at);
  const seenAt = () => +(localStorage.getItem(SEEN_KEY) || 0);
  function paintBadge(){
    const btn = $("openSettings"); if (!btn) return;
    let b = btn.querySelector(".add-badge");
    const n = teamOn() && T.isAdmin ? logOf(window.TEAM_CFG).filter(x=>x.at > seenAt()).length : 0;
    if (!n){ b?.remove(); btn.removeAttribute("title"); return; }
    if (!b){ b = document.createElement("span"); b.className = "add-badge"; btn.appendChild(b); }
    b.textContent = n > 99 ? "99+" : n;
    btn.title = `팀원이 새로 넣은 현장 ${n}대`;
  }

  const css = `
.add-badge{display:inline-block;min-width:17px;height:17px;line-height:17px;margin-left:4px;padding:0 4px;border-radius:9px;background:var(--risk);color:#fff;font-size:11px;font-weight:700;text-align:center;vertical-align:1px}
.rchip.add-site{position:sticky;right:0;margin-left:auto;color:var(--accent);border-color:var(--accent);background:var(--surface);box-shadow:-10px 0 8px -2px var(--bg)}
#addLogBox .alog{display:flex;flex-direction:column;gap:6px;margin-top:6px}
#addLogBox .alog-row{display:flex;align-items:center;gap:8px;padding:7px 9px;border:1px solid var(--line);border-radius:10px;background:var(--surface)}
#addLogBox .alog-row.new{border-color:var(--accent)}
#addLogBox .alog-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
#addLogBox .alog-t b{font-size:calc(14px * var(--fs,1));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#addLogBox .alog-t small{color:var(--muted);font-size:calc(12px * var(--fs,1))}
#addLogBox .alog-new{color:var(--accent);font-weight:700;margin-right:4px}
#addLogBox .alog-st{flex:none;font-size:calc(12px * var(--fs,1));color:var(--muted)}
#addLogBox .alog-st.gone{color:var(--risk)}
#addLogBox button.alog-drop{flex:none;border:1px solid var(--line);background:var(--bg);border-radius:8px;padding:4px 10px;font-weight:600}
#addLogBox .alog-foot{display:flex;justify-content:flex-end;margin-top:6px}
#addLogBox .alog-foot button{border:1px solid var(--line);background:var(--bg);border-radius:8px;padding:4px 10px;font-size:calc(12.5px * var(--fs,1))}
.ro-note .ro-add{align-self:flex-start;margin-top:4px;border:1px solid var(--accent);background:var(--accent);color:var(--surface);border-radius:9px;padding:7px 12px;font-weight:700}
`;
  const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);

  // 설정의 '번호로 건물 승강기 찾기' 바로 아래
  const box = document.createElement("div");
  box.className = "finder"; box.id = "addLogBox"; box.hidden = true;
  box.innerHTML = `<label>팀원이 추가한 현장</label>
    <p class="hint">팀원이 QR·번호로 넣은 현장입니다(최근 순). 넣자마자 팀 전체에 보입니다. 잘못 넣은 현장은 '빼기'를 누른 뒤 아래 '저장하고 불러오기'를 누르세요. 다른 팀으로 옮기려면 현장 카드의 '팀 옮기기'를 쓰세요.</p>
    <p class="hint" id="addLogMsg" hidden></p>
    <div class="alog" id="addLogList"></div>
    <div class="alog-foot"><button type="button" id="addLogClear" hidden>기록 지우기</button></div>`;
  (document.querySelector("#sharedCfg .finder") || $("sharedCfg"))?.after(box);

  const inDraft = no => { const k = norm(no); return currentGroups().find(g=>g.nos.some(n=>norm(n) === k)); };
  function paintLog(x){
    const list = logOf(x), seen = seenAt();
    $("addLogClear").hidden = !list.length;
    $("addLogList").innerHTML = !list.length ? `<p class="hint">아직 팀원이 넣은 현장이 없습니다.</p>` : list.map(v=>{
      const g = inDraft(v.no), nm = siteLabel(v.no) || v.label || `승강기 ${v.no}`;
      return `<div class="alog-row${v.at > seen ? " new" : ""}" data-no="${esc(v.no)}">
        <div class="alog-t"><b>${v.at > seen ? `<span class="alog-new">새로</span>` : ""}${esc(nm)}</b>
          <small><span class="num">${esc(v.no)}</span> · ${esc(g ? g.name : v.team || "")} · ${esc(v.name || "팀원")} · ${when(v.at)}</small></div>
        ${g ? `<span class="alog-st">등록됨</span><button type="button" class="alog-drop" data-alog-drop="${esc(v.no)}" aria-label="${esc(v.no)} 목록에서 빼기">빼기</button>`
            : `<span class="alog-st gone">빠짐</span>`}
      </div>`; }).join("");
  }
  async function openLog(){
    const on = teamOn() && T.isAdmin;
    box.hidden = !on; if (!on) return;
    $("addLogMsg").hidden = true;
    paintLog(window.TEAM_CFG);
    try {                                                            // 앱을 연 뒤에 팀원이 넣은 것도 보이게 서버에서 다시 읽는다
      const d = await db().doc("settings/app").get();
      if (d.exists && !box.hidden){ const a = d.data().added || {}; window.TEAM_CFG = {...(window.TEAM_CFG || {}), added: a}; paintLog(window.TEAM_CFG); }
    } catch(_){}
    localStorage.setItem(SEEN_KEY, String(Date.now()));             // 본 것으로 (목록의 '새로' 표시는 이번에 연 동안 그대로)
    paintBadge();
  }
  $("openSettings")?.addEventListener("click", ()=>{ if (!$("settings").hidden) openLog(); else box.hidden = true; });
  box.addEventListener("click", async e=>{
    const d = e.target.closest("[data-alog-drop]");
    if (d){
      // 설정 '번호로 찾기'의 빼기와 같다: 팀 칸에서 그 번호 줄만 지우고, '저장하고 불러오기'를 눌러야 반영
      const no = d.dataset.alogDrop, k = norm(no), gs = currentGroups(), ti = gs.findIndex(g=>g.nos.some(n=>norm(n) === k));
      if (ti >= 0){
        const ta = teamBoxes()[ti].querySelector(".tnos");
        ta.value = ta.value.split("\n").flatMap(line=>{ const ns = parseNos(line); if (!ns.some(n=>norm(n) === k)) return [line]; const rest = ns.filter(n=>norm(n) !== k); return rest.length ? [nosText(rest)] : []; }).join("\n");
        paintTeamCnt();
      }
      const row = d.closest(".alog-row");
      row.querySelector(".alog-st").textContent = "뺌"; row.querySelector(".alog-st").classList.add("gone"); d.remove();
      const m = $("addLogMsg"); m.hidden = false;
      m.textContent = `${no}${eulReul(no)} ${ti >= 0 ? gs[ti].name + " " : ""}목록에서 뺐습니다. 아래 '저장하고 불러오기'를 누르면 반영됩니다. 취소하려면 저장하지 말고 설정을 닫았다 여세요.`;
      return;
    }
    if (e.target.id === "addLogClear"){
      if (!confirm("팀원이 추가한 현장 기록을 모두 지울까요? 현장은 그대로 남고 이 목록만 지워집니다.")) return;
      e.target.disabled = true;
      try { await db().doc("settings/app").update({added: {}}); window.TEAM_CFG = {...(window.TEAM_CFG || {}), added: {}}; paintLog(window.TEAM_CFG); }
      catch(err){ toast("기록을 지우지 못했습니다: " + (err.message || err)); }
      e.target.disabled = false;
    }
  });

  /* ---------- 팀원 설정: 내 현장 추가 버튼 ---------- */
  const roBtn = document.createElement("button");
  roBtn.type = "button"; roBtn.className = "ro-add"; roBtn.textContent = "+ 내 현장 추가 (QR·번호)";
  roBtn.onclick = ()=>{ $("settings").hidden = true; open(); };
  $("myTeamLine")?.after(roBtn);

  /* ---------- 열기 ---------- */
  function open(){ if (window.QRFind) QRFind.open({camera: true, add: true}); }
  // 팀 버튼 줄 끝(applyTeams 가 그릴 때 붙임). 줄이 옆으로 밀려도 오른쪽에 붙어 보인다
  const chip = () => canAdd() && window.QRFind ? `<button type="button" class="rchip add-site" data-add-site aria-label="현장 추가 (QR·번호)">+ 현장 추가</button>` : "";
  $("teamPick")?.addEventListener("click", e=>{ if (e.target.closest("[data-add-site]")) open(); });

  window.SiteAdd = {isMember, canAdd, memberTeam, add, explainAdd, chip, open, paintBadge};
  // 로그인·첫 불러오기가 끝난 뒤 숫자 표시 (TEAM_CFG 는 로그인할 때 채워진다)
  (function wait(n){ if (window.TEAM_CFG || n > 120) return paintBadge(); setTimeout(()=>wait(n + 1), 1000); })(0);
})();
