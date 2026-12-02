/* 현장 정보 전체: 현장 카드를 두 번 누르면(PC 더블 클릭) 그 승강기에 대해 국가승강기정보센터(공공데이터포털)가 주는 정보를 한 화면에 모두 보여 준다.
   - 승강기 상세정보 getElevatorViewM: 건물·주소·설치장소·구분·형식·종류·모델·상태·운행구간·층수·속도·정원·하중·기계실·설치일·관리주체·제조/보수업체·운행관리자
   - 건물별 승강기 getBuldElvtrList: 같은 건물 호기(누르면 그 호기로), 이 호기의 세부형식·최종 판정·건물 층수
   - 검사유효만료 getInspctExpV1: 유효만료일·유지관리업체·FM 여부
   - 검사이력 getElvtrInspctInqireM: 지난 검사의 일자·종류·결과·기관·운행기간
   - 검사접수 getRecptnV1: 잡힌 검사의 예정일시·종류·지역사무소·접수일·대수·업체(원장·신청서)
   - 안전관리자 getSafeMngrList: 이름·선임일·교육 이수일·교육 유효기간
   - 자체점검 getSelfCheckList: 고른 달의 점검 항목별 결과(처음엔 보고 있는 달). 달 버튼의 완료 표시는 기기에 이미 있는 기록으로
   요청은 모두 앱 공용 속도 제한기(callApi → apiSlot)를 지난다. 한 번 받은 정보는 이 기기에 보관해 다시 묻지 않는다
   (승강기·검사·관리자 6시간, 이번 달 점검 2시간, 지난 달 점검 7일, 최근 본 15대까지). '새로 조회'를 누르면 다시 묻는다.
   index.html 본문 스크립트의 전역(state, Data, callApi, loadCfg, esc, ymdStr, openMemo …)을 쓴다. 그 스크립트(와 qr.js) 다음에 불러야 한다. */
(function(){
  const KEY = "elv-detail", KEEP = 15, H = 3600e3;
  const INFO_QR = no => `https://m.elevator.go.kr/qrcode.do?no_plaq=${encodeURIComponent(no)}`;
  const PARTS = {
    view:  ["ElevatorInformationService/getElevatorViewM", no=>({elevator_no: no})],
    units: ["BuldElevatorService/getBuldElvtrList", no=>({elevator_no: no, pageNo: 1, numOfRows: 100})],
    exp:   ["ElevatorInspctExpService/getInspctExpV1", no=>({elevator_no: no, pageNo: 1, numOfRows: 10})],
    hist:  ["ElevatorInformationService/getElvtrInspctInqireM", no=>({elevator_no: no, pageNo: 1, numOfRows: 50})],
    rec:   ["ElevatorRecptnService/getRecptnV1", no=>({elevator_no: no, pageNo: 1, numOfRows: 50})],
    mngr:  ["ElevatorSafeMngrService/getSafeMngrList", no=>({elevator_no: no, pageNo: 1, numOfRows: 20})],
    spec:  ["ElevatorSpecService/getElvtrSpecV1", no=>({elevator_no: no, pageNo: 1, numOfRows: 10})],     // 카 치수·출입구 치수 (건물별승강기제원정보)
  };
  const SPEC_PAGE = "https://www.data.go.kr/data/15151220/openapi.do";
  /* 활용신청이 안 된 API는 하루 동안 다시 묻지 않는다 (현장을 열 때마다 헛조회가 쌓이지 않게) */
  const NOREG_KEY = "elv-detail-noreg";
  const noreg = path => { try { return Date.now() - (JSON.parse(localStorage.getItem(NOREG_KEY) || "{}")[path] || 0) < 24*H; } catch(_){ return false; } };
  const setNoreg = path => { try { const o = JSON.parse(localStorage.getItem(NOREG_KEY) || "{}"); o[path] = Date.now(); localStorage.setItem(NOREG_KEY, JSON.stringify(o)); } catch(_){} };
  const q = id => document.getElementById(id);
  let sheet = null, cur = null, gen = 0;
  const mem = {};                                     // 승강기번호 → {p: {view, units, …}, chk: {yyyymm: …}}  각 값 {at, rows} | {at, err} (+ loading)
  const fly = {};                                     // 같은 것을 두 번 묻지 않게

  /* ---------- 기기 보관 ---------- */
  const nowYm = ()=>ym(TODAY.getFullYear(), TODAY.getMonth());
  const ttl = (k, m, x)=> k !== "chk" ? 6*H : (m < nowYm() && x.rows?.length) ? 7*24*H : 2*H;
  const fresh = (x, k, m)=> !!x && Array.isArray(x.rows) && Date.now() - x.at < ttl(k, m, x);
  function readStore(){ try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch(_){ return {}; } }
  function entry(no){
    if (!mem[no]){
      const s = readStore()[no] || {};
      mem[no] = {p: s.p || {}, chk: s.chk || {}, seen: s.seen || 0};
    }
    return mem[no];
  }
  function persist(no){
    const d = mem[no]; if (!d) return;
    const keep = o => Object.fromEntries(Object.entries(o).filter(([, x])=>x && Array.isArray(x.rows)).map(([k, x])=>[k, {at: x.at, rows: x.rows}]));
    const all = readStore();
    all[no] = {p: keep(d.p), chk: keep(d.chk), seen: Date.now()};
    Object.keys(all).sort((a, b)=>(all[b].seen || 0) - (all[a].seen || 0)).slice(KEEP).forEach(k=>delete all[k]);   // 최근 본 15대만
    try { localStorage.setItem(KEY, JSON.stringify(all)); }
    catch(_){ try { localStorage.setItem(KEY, JSON.stringify({[no]: all[no]})); } catch(__){} }                       // 저장 공간이 모자라면 이것만
  }

  /* ---------- 조회 ---------- */
  const live = ()=>{ const c = loadCfg(); return Data === ApiSource && !!(c.key || c.proxy); };
  function errText(e){
    const m = String(e?.message || e || "");
    if (m.startsWith("NOT_REGISTERED")) return "이 인증키로는 아직 볼 수 없는 정보입니다. 공공데이터포털에서 이 API 활용신청이 필요합니다.";
    if (m === "NETWORK") return "정보센터가 응답하지 않았습니다. 잠시 뒤 '새로 조회'를 눌러 주세요.";
    return m || "불러오지 못했습니다.";
  }
  /* 자체점검: 점검 항목마다 한 줄씩 온다 → 점검(날짜)별로 묶고 항목만 짧게 남긴다 */
  function slimChk(rows){
    const g = new Map();
    rows.filter(r=>r.selchkBeginDate || r.selChkItemNm || r.titNo).forEach(r=>{
      const d = String(r.selchkBeginDate || "");
      if (!g.has(d)) g.set(d, {d, u: r.selchkUsnm || "", su: r.subSelchkUsnm || "", st: hhmm(r.selChkStDt), en: hhmm(r.selChkEnDt),
                              cf: String(r.cnfirmDt || ""), rg: String(r.registDt || ""), co: r.companyNm || "", rn: r.selchkResultNm || "", items: []});
      if (r.selChkItemNm || r.titNo || r.selChkItemDtlNm) g.get(d).items.push([String(r.titNo ?? ""), r.selChkItemNm || "", r.selChkItemDtlNm || "", String(r.selChkResult ?? "")]);
    });
    return [...g.values()].sort((a, b)=>b.d.localeCompare(a.d));
  }
  function getPart(no, k, m, force){
    const d = entry(no), box = k === "chk" ? d.chk : d.p, slot = k === "chk" ? m : k, x = box[slot];
    if (!force && fresh(x, k, m)) return Promise.resolve();
    const id = `${no}|${k}|${m || ""}`;
    if (fly[id]) return fly[id];
    const [path, params] = k === "chk"
      ? ["ElevatorSelfCheckService/getSelfCheckList", {pageNo: 1, numOfRows: 300, yyyymm: m, elevator_no: no}]
      : [PARTS[k][0], PARTS[k][1](no)];
    if (noreg(path) && !force){ box[slot] = {at: Date.now(), err: errText(new Error("NOT_REGISTERED")), noreg: true}; return Promise.resolve(); }
    box[slot] = {...(x || {}), loading: true, err: ""};
    const call = p => { if (cur?.no === no) cur.calls++; return callApi(loadCfg(), path, p); };
    const run = k === "spec" ? specRows(no, call, params) : call(params);
    return fly[id] = run
      .then(rows=>{ box[slot] = {at: Date.now(), rows: k === "chk" ? slimChk(rows) : rows}; })
      .catch(e=>{
        const nr = String(e?.message || "").startsWith("NOT_REGISTERED"); if (nr) setNoreg(path);
        box[slot] = {...(x && x.rows ? {at: x.at, rows: x.rows} : {at: Date.now()}), err: errText(e), noreg: nr};
      })
      .finally(()=>{ delete fly[id]; persist(no); if (cur?.no === no) paint(); });
  }
  /* 제원(카 치수): 승강기번호로 먼저 묻고, 그 호기가 없으면 건물명·시도·시군구를 더해 한 번 더 (설명서에 셋 다 필수로 적혀 있음) */
  const sameNo = (a, b)=> String(a ?? "").replace(/\D/g, "").replace(/^0+/, "") === String(b ?? "").replace(/\D/g, "").replace(/^0+/, "");
  async function specRows(no, call, params){
    let rows = await call(params), mine = rows.filter(r=>sameNo(r.elvtrUniqueNo, no));
    if (!mine.length){
      if (fly[`${no}|view|`]) await fly[`${no}|view|`].catch(()=>{});
      const v = entry(no).p.view?.rows?.[0], [sido, sigungu] = String(v?.address1 || "").trim().split(/\s+/);
      if (v && has(v.buldNm) && sido && sigungu){
        rows = await call({...params, buld_nm: val(v.buldNm), sido, sigungu, numOfRows: 100});
        mine = rows.filter(r=>sameNo(r.elvtrUniqueNo, no));
      }
    }
    return mine.length ? mine : rows.length === 1 && !has(rows[0].elvtrUniqueNo) ? rows : [];
  }
  function fetchAll(force){
    if (!cur || !live()) return;
    const no = cur.no;
    Object.keys(PARTS).forEach(k=>getPart(no, k, null, force));
    getPart(no, "chk", cur.month, force);
  }

  /* ---------- 글자 만들기 ---------- */
  const val = v => String(v ?? "").trim();
  const has = v => { const t = val(v); return t !== "" && t !== "-" && t !== "null"; };
  const day = v => ymdStr(v) || val(v);
  const dtm = v => { const d = val(v).replace(/\D/g, ""); return d.length >= 12 && d.slice(8, 12) !== "0000" ? `${day(v)} ${d.slice(8,10)}:${d.slice(10,12)}` : day(v); };
  const wd = v => { const d = parseYmd(v); return d ? `${day(v)}(${WD[d.getDay()]})` : day(v); };
  const tel = v => has(v) ? `<a href="tel:${esc(val(v).replace(/[^0-9+]/g, ""))}">${esc(val(v))}</a>` : "";
  const withTel = (n, t)=> [has(n) ? esc(val(n)) : "", tel(t)].filter(Boolean).join(" · ");
  const yn = (v, y, n)=> /^(y|yes|예|유|있음|1|true)$/i.test(val(v)) ? y : /^(n|no|아니오|무|없음|0|false)$/i.test(val(v)) ? n : esc(val(v));
  const unit = (v, u)=> /^[\d.,]+$/.test(val(v)) ? `${esc(val(v))}${u}` : esc(val(v));
  const left = v => { const d = parseYmd(v); return d ? dday(d) : null; };
  const dTag = (v, warn = 60)=>{ const n = left(v); if (n === null) return "";
    return `<span class="dt-tag ${n < 0 ? "r" : n <= warn ? "t" : ""}">${n < 0 ? `${-n}일 지남` : `D-${n}`}</span>`; };
  const resCls = r => /불합격|^C$|긴급/.test(r) ? "r" : /조건부|^B$|주의/.test(r) ? "t" : /합격|^A$|양호/.test(r) ? "d" : "";
  const CODE = {A: "양호", B: "주의관찰", C: "긴급수리", D: "해당없음"};
  const kv = rows => { const r = rows.filter(([, v])=>v); return r.length ? `<div class="dt-kv">${r.map(([k, v, w])=>`<div${w ? ' class="w"' : ""}><span class="k">${k}</span><span class="v">${v}</span></div>`).join("")}</div>` : ""; };
  const msg = (t, cls = "")=> `<p class="dt-msg ${cls}">${t}</p>`;
  function partState(x, empty){
    if (!x || (x.loading && !x.rows)) return msg("불러오는 중…");
    if (x.err && !x.rows) return msg(esc(x.err), "err");
    if (!x.rows.length) return msg(empty);
    return "";
  }
  const secH = (t, x, extra = "")=> `<h3>${t}${x?.loading ? `<small class="dt-ld">불러오는 중</small>` : x?.err && x.rows ? `<small class="err">새로 받지 못함</small>` : ""}${extra}</h3>`;

  /* ---------- 그리기 ---------- */
  const sortNum = (a, b)=> (parseFloat(a) || 0) - (parseFloat(b) || 0) || String(a).localeCompare(String(b), "ko", {numeric: true});
  const teamSiteOf = no => state.sites.find(s=>String(s.elevNo) === String(no));
  function teamNameOf(no){
    if (Data !== ApiSource) return "";
    const gs = teamGroups(loadCfg()); if (gs.filter(g=>g.nos.length).length < 2) return "";
    return gs.find(g=>g.nos.map(String).includes(String(no)))?.name || "";
  }
  const VIEW_KNOWN = new Set(["buldNm","address1","address2","zipCd1","zipCd2","buldPrpos","installationPlace","elevatorNo","elvtrAsignNo","elvtrDivNm","elvtrFormNm","elvtrKindNm","elvtrModel","elvtrStts",
    "shuttleSection","shuttleFloorCnt","divGroundFloorCnt","divUndgrndFloorCnt","ratedSpeed","ratedCap","liveLoad","mrYn","frstInstallationDe","installationDe","elvtrResmptDe","pauseAblDe","pauseAbleResn","subcntrCpny",
    "applcBeDt","applcEnDt","lastInspctDe","lastInspctKind","lastResultNm","inspctInstt","mntCpnyNm","mntCpnyTelno","mntCpnyCd","manufacturerName","manufacturerTelno","mnfcturCpnyCd","partcpntNm","partcpntTelno",
    "shuttleMngrNm","shuttleMngrTelno","standardKey","elvtrMgtNo1","elvtrMgtNo2","buldMgtNo1","buldMgtNo2","areaNo","sigunguCd"]);

  function head(){
    const {site: s, no} = cur, d = entry(no), v = d.p.view?.rows?.[0] || {}, me = teamSiteOf(no);
    const name = s?.name && !/^승강기 \d+$/.test(s.name) ? s.name : has(v.buldNm) ? `${v.buldNm}${has(v.elvtrAsignNo) ? ` ${v.elvtrAsignNo}호기` : ""}` : `승강기 ${no}`;
    q("dtTitle").textContent = name;
    const team = teamNameOf(no);
    q("dtSub").textContent = [no, s?.kind || val(v.elvtrKindNm), team, me ? "" : "우리 현장 아님"].filter(Boolean).join(" · ");
  }
  function badges(){
    const me = teamSiteOf(cur.no); if (!me) return "";
    const c = state.checks.find(x=>String(x.siteId) === String(me.id)), mon = `${state.m + 1}월`;
    const chk = !c ? "" : c.manual ? `<span class="badge m">${mon} 직접 완료 ${fmtDate(c.manualDate)} · 정보센터 미입력</span>`
      : c.done ? `<span class="badge d">${mon} 점검완료${c.date ? " " + fmtDate(c.date) : ""}${timeRange(c) ? " " + timeRange(c) : ""}</span>`
      : `<span class="badge t">${mon} 미점검</span>`;
    let rest = ""; try { rest = expireBadge(me) + riskBadge(me) + ageBadge(me); } catch(_){}
    return chk || rest ? `<div class="dt-badges">${chk}${rest}</div>` : "";
  }
  function actions(){
    const me = teamSiteOf(cur.no), s = me || pseudo();
    const memo = me ? (Object.values(memoOf(me)).some(v=>typeof v === "string" && v) ? "메모 보기" : "메모 쓰기") : "";
    return `<div class="dt-acts">
      ${s.addr ? `<button type="button" data-dt="nav">길찾기</button>` : ""}
      ${me ? `<button type="button" data-dt="memo">${memo}</button><button type="button" data-dt="brief">브리핑 복사</button>` : ""}
      <a href="${esc(INFO_QR(cur.no))}" target="_blank" rel="noopener">정보센터 ↗</a>
    </div>`;
  }
  /* 우리 현장이 아닌 호기(같은 건물 버튼으로 넘어온 경우): 받은 정보로 현장 모양을 만든다 */
  function pseudo(){
    const v = entry(cur.no).p.view?.rows?.[0] || {}, s = cur.site || {};
    return {id: cur.no, elevNo: cur.no, name: s.name || `${val(v.buldNm)}${has(v.elvtrAsignNo) ? ` ${val(v.elvtrAsignNo)}호기` : ""}`.trim() || `승강기 ${cur.no}`,
            addr: s.addr || [v.address1, v.address2].filter(has).map(val).join(" "), kind: s.kind || val(v.elvtrKindNm)};
  }
  function unitsSec(){
    const x = entry(cur.no).p.units; if (!x?.rows || x.rows.length < 2) return "";
    const mine = new Set(state.sites.map(s=>String(s.elevNo)));
    const list = x.rows.filter(r=>has(r.elevatorNo)).slice().sort((a, b)=>sortNum(a.elvtrAsignNo, b.elvtrAsignNo));
    return `<div class="dt-units"><span class="dt-units-h">같은 건물 ${list.length}대</span><div class="chips-row" role="group" aria-label="같은 건물 호기">${list.map(r=>{
      const n = String(r.elevatorNo), on = n === String(cur.no), ours = mine.has(n);
      return `<button type="button" class="rchip${ours ? "" : " out"}" data-dt-unit="${esc(n)}" aria-pressed="${on}" title="${esc(n)}${has(r.elvtrKindNm) ? " · " + esc(r.elvtrKindNm) : ""}${ours ? "" : " · 우리 현장 아님"}">${has(r.elvtrAsignNo) ? esc(r.elvtrAsignNo) + "호기" : esc(n)}</button>`;
    }).join("")}</div></div>`;
  }
  /* 건물·위치 */
  function placeSec(){
    const d = entry(cur.no), x = d.p.view, v = x?.rows?.[0] || {}, s = teamSiteOf(cur.no) || cur.site || {};
    const u = unitRow(d), sp = d.p.spec?.rows?.[0] || {};
    const st = partState(x, "정보센터에 이 승강기 정보가 없습니다.");
    const zip = [v.zipCd1, v.zipCd2].filter(has).map(val).join("-");
    const bFloors = [first(u.groundFloorCnt, sp.groundFloorCnt) ? `지상 ${esc(first(u.groundFloorCnt, sp.groundFloorCnt))}층` : "", first(u.undgrndFloorCnt, sp.undgrndFloorCnt) ? `지하 ${esc(first(u.undgrndFloorCnt, sp.undgrndFloorCnt))}층` : ""].filter(Boolean).join(" · ");
    const body = st && !x?.rows?.length ? (s.addr ? kv([["주소", esc(s.addr)]]) : "") + st : kv([
      ["건물명", esc(val(v.buldNm)), true],
      ["소재지", esc([v.address1, v.address2].filter(has).map(val).join(" ")) + (zip ? ` <small>(${esc(zip)})</small>` : ""), true],
      ["건물 용도", esc(val(v.buldPrpos))],
      ["건물 층수", bFloors],
      ["승강기번호", `<span class="num">${esc(val(v.elevatorNo) || cur.no)}</span>${has(v.elvtrAsignNo) ? ` · ${esc(val(v.elvtrAsignNo))}호기` : ""}`],
    ]);
    return `<section class="dt-sec">${secH("건물 · 위치", x)}${body}</section>`;
  }
  /* 승강기 제원: 정보센터 세 곳(승강기 상세정보·건물별 승강기·제원정보)에서 받은 제원 항목을 빠짐없이. 값이 없으면 '-'로 칸은 남긴다 */
  const first = (...a)=> { const t = a.find(has); return t === undefined ? "" : val(t); };
  const unitRow = d => (d.p.units?.rows || []).find(r=>sameNo(r.elevatorNo, cur.no)) || {};
  const dash = `<span class="dt-none">-</span>`;
  const size = (a, b, la, lb)=> a || b ? `${a ? `${la} ${esc(a)}` : ""}${a && b ? " × " : ""}${b ? `${lb} ${esc(b)}` : ""}${/^[\d.,]+$/.test(a || b) ? " mm" : ""}` : "";
  function specSec(){
    const d = entry(cur.no), x = d.p.view, v = x?.rows?.[0] || {}, u = unitRow(d), xs = d.p.spec, sp = xs?.rows?.[0] || {};
    const s = teamSiteOf(cur.no) || cur.site || {};
    if (!x?.rows && !d.p.units?.rows && !xs?.rows){
      const st = partState(x, "정보센터에 이 승강기 정보가 없습니다.");
      return `<section class="dt-sec">${secH("승강기 제원", x)}${s.kind ? kv([["종류", esc(s.kind)]]) : ""}${st}</section>`;
    }
    const pause = has(v.pauseAblDe) && ymdStr(v.pauseAblDe) ? day(v.pauseAblDe) : "";
    const n = (t, u2)=> t ? unit(t, u2) : "";
    const rows = [
      ["승강기 구분", esc(first(v.elvtrDivNm, u.elvtrDivNm, sp.elvtrDiv))],
      ["승강기 형식", esc(first(v.elvtrFormNm, u.elvtrForm))],
      ["세부 형식", esc(first(u.elvtrDetailForm))],
      ["승강기 종류", esc(first(v.elvtrKindNm, u.elvtrKindNm, sp.elvtrKindNm))],
      ["모델명", esc(first(v.elvtrModel, sp.elvtrModel))],
      ["제조 업체", withTel(first(v.manufacturerName, sp.mnfcturCpnyNm), v.manufacturerTelno)],
      ["정격 속도", esc(first(v.ratedSpeed))],
      ["최대 정원", n(first(v.ratedCap, u.ratedCap, sp.ratedCap), "명")],
      ["적재 하중", n(first(v.liveLoad, u.liveLoad, sp.liveLoad), "kg")],
      ["운행 구간", esc(first(v.shuttleSection, u.shuttleSection, sp.shuttleSection))],
      ["운행 층수", n(first(v.shuttleFloorCnt, u.shuttleFloorCnt, sp.shuttleFloorCnt), "개 층")],
      ["지상 운행층", n(first(v.divGroundFloorCnt, sp.drvGroundFloorCnt), "개 층")],
      ["지하 운행층", n(first(v.divUndgrndFloorCnt, sp.drvUndgrndFloorCnt), "개 층")],
      ["카 치수", size(first(sp.carWidth), first(sp.carInLength), "폭", "안길이")],
      ["카 출입구", size(first(sp.doorWidth), first(sp.doorHeight), "폭", "높이")],
      ["기계실", has(v.mrYn) ? yn(v.mrYn, "있음", "없음 (MRL)") : ""],
      ["설치 장소", esc(first(v.installationPlace, u.installationPlace, sp.installationPlace))],
      ["승강기 상태", esc(first(v.elvtrStts, u.elvtrSttsNm, sp.elvtrSttsNm))],
      ["최초 설치일", day(first(v.frstInstallationDe, u.frstInstallationDe))],
      ["설치일", day(first(v.installationDe, u.installationDe, sp.installationDe))],
      ["운행 재개일", day(first(v.elvtrResmptDe))],
      ["휴·폐지", [pause, esc(val(v.pauseAbleResn))].filter(Boolean).join(" · ")],
    ].map(([k, t])=>[k, t || dash]);
    const noSpec = xs?.noreg ? msg(`카 치수·출입구 치수는 공공데이터포털 <a href="${SPEC_PAGE}" target="_blank" rel="noopener">건물별승강기제원정보</a> 활용신청이 승인되면 함께 보입니다.`, "small")
      : xs?.err && !xs.rows ? msg("카 치수: " + esc(xs.err), "err small") : "";
    // 설명서에 없는 칸이 오면 그것도 빠짐없이
    const known = new Set([...VIEW_KNOWN, "elevatorNo", "elvtrUniqueNo", "elvtrAsignNo", "buldNm", "address", "address1", "address2", "sido", "sigungu", "areaNm", "sigunguNm", "buldMgtNo1", "buldMgtNo2",
      "elvtrForm", "elvtrDetailForm", "elvtrSttsNm", "resultNm", "groundFloorCnt", "undgrndFloorCnt", "elvtrDiv", "mnfcturCpnyNm", "drvGroundFloorCnt", "drvUndgrndFloorCnt", "carWidth", "carInLength", "doorWidth", "doorHeight"]);
    const extra = [v, u, sp].flatMap(o=>Object.entries(o)).filter(([k, t])=>!known.has(k) && has(t) && typeof t !== "object")
      .filter(([k], i, a)=>a.findIndex(([k2])=>k2 === k) === i);
    const codes = kv([
      ["표준키번호", esc(val(v.standardKey))],
      ["승강기 관리번호", esc([v.elvtrMgtNo1, v.elvtrMgtNo2].filter(has).map(val).join("-"))],
      ["건물 관리번호", esc([v.buldMgtNo1, v.buldMgtNo2].filter(has).map(val).join("-"))],
      ["지역·시군구 코드", esc([v.areaNo, v.sigunguCd].filter(has).map(val).join(" · "))],
      ["보수업체 코드", esc(val(v.mntCpnyCd))],
      ["제조업체 코드", esc(val(v.mnfcturCpnyCd))],
      ...extra.map(([k, t])=>[esc(k), esc(val(t))]),
    ]);
    const ld = x?.loading ? x : d.p.units?.loading ? d.p.units : xs?.loading ? xs : (x?.err && x.rows ? x : null);
    return `<section class="dt-sec">${secH("승강기 제원", ld)}${kv(rows)}${noSpec}${codes ? `<details class="dt-more"><summary>관리 번호 · 코드</summary>${codes}</details>` : ""}</section>`;
  }
  function orgSec(){
    const d = entry(cur.no), v = d.p.view?.rows?.[0] || {}, e = d.p.exp?.rows?.[0] || {};
    const g = (d.chk[cur.month]?.rows || [])[0] || Object.values(d.chk).map(x=>x?.rows?.[0]).find(Boolean);
    const body = kv([
      ["유지관리 업체", withTel(v.mntCpnyNm || e.companyNm, v.mntCpnyTelno)],
      ["FM 여부", has(e.fmYn) ? yn(e.fmYn, "FM(완전유지관리)", "아니오") : ""],
      ["하도급·공동수급", has(v.subcntrCpny) ? esc(val(v.subcntrCpny)) : ""],
      ["점검 업체", g?.co ? esc(g.co) : ""],
      ["관리 주체", withTel(v.partcpntNm, v.partcpntTelno)],
      ["운행 관리자", withTel(v.shuttleMngrNm, v.shuttleMngrTelno)],
    ]);
    const x = d.p.view;
    if (!body) return d.p.view?.rows || d.p.exp?.rows ? "" : `<section class="dt-sec">${secH("업체 · 관리 주체", x)}${partState(x, "정보 없음")}</section>`;
    return `<section class="dt-sec">${secH("업체 · 관리 주체", d.p.exp?.loading ? d.p.exp : x)}${body}${d.p.exp?.noreg ? msg(`FM 여부는 공공데이터포털 '검사유효만료승강기정보' 활용신청이 승인되면 함께 보입니다.`, "small") : d.p.exp?.err && !d.p.exp.rows ? msg("FM 여부: " + esc(d.p.exp.err), "err small") : ""}</section>`;
  }
  function inspSec(){
    const d = entry(cur.no), v = d.p.view?.rows?.[0] || {}, e = d.p.exp?.rows?.[0] || {}, s = teamSiteOf(cur.no) || {};
    const u = (d.p.units?.rows || []).find(r=>String(r.elevatorNo) === String(cur.no)) || {};
    const endV = v.applcEnDt || e.applcEnDt || u.applcEnDt || s.expire;
    const lastRes = val(v.lastResultNm || u.resultNm);
    const top = kv([
      ["운행 유효기간", has(endV) ? `${has(v.applcBeDt || u.applcBeDt) ? day(v.applcBeDt || u.applcBeDt) + " ~ " : "~ "}<b>${day(endV)}</b> ${dTag(endV)}` : ""],
      ["검사유효만료", has(e.applcEnDt) && day(e.applcEnDt) !== day(endV) ? `${day(e.applcEnDt)} ${dTag(e.applcEnDt)}` : ""],
      ["최종 검사", [day(v.lastInspctDe || s.lastInsp), esc(val(v.lastInspctKind || s.lastKind)), lastRes ? `<b class="res ${resCls(lastRes)}">${esc(lastRes)}</b>` : ""].filter(Boolean).join(" · ")],
      ["최종 판정", has(u.resultNm) && val(u.resultNm) !== lastRes ? `<b class="res ${resCls(u.resultNm)}">${esc(val(u.resultNm))}</b>` : ""],
      ["최종 검사기관", esc(val(v.inspctInstt))],
    ]);
    // 잡힌 검사(검사접수)
    const xr = d.p.rec, recs = (xr?.rows || []).slice().sort((a, b)=>val(b.inspctDt).localeCompare(val(a.inspctDt)));
    const recHtml = recs.map(r=>{
      const future = (left(r.inspctDt) ?? -1) >= 0;
      const more = kv([
        ["보수업체(원장)", withTel(r.ledgMntCompanyNm, r.ledgMntHedofcTelno)],
        ["제조업체(원장)", withTel(r.ledgMnfcturCompanyNm, r.ledgMnfcturHedofcTelno)],
        ["제조업체(신청서)", withTel(r.reqstMnfcturCompanyNm, r.reqstMnfcturCompanyTelno)],
        ["구분·형식(원장)", esc([r.ledgElvtrDiv, r.ledgElvtrForm].filter(has).map(val).join(" · "))],
        ["구분·형식(신청서)", esc([r.reqstElvtrDiv, r.reqstElvtrForm].filter(has).map(val).join(" · "))],
        ["최대시험하중", esc([has(r.ledgLiveLoad) ? `원장 ${val(r.ledgLiveLoad)}` : "", has(r.reqstLiveLoad) ? `신청서 ${val(r.reqstLiveLoad)}` : ""].filter(Boolean).join(" · "))],
        ["FM 여부", has(r.fmYn) ? yn(r.fmYn, "예", "아니오") : ""],
        ["검사결과 조회코드", esc(val(r.elvtrMgtNo))],
      ]);
      return `<div class="dt-row${future ? " soon" : ""}"><div class="l1"><b>${dtm(r.inspctDt)}</b><span>${esc(val(r.inspctKindNm))}</span>${future ? `<span class="badge i">예정 ${dTag(r.inspctDt, 9999)}</span>` : ""}</div>
        <div class="l2">${[esc(val(r.inspctInsttNm)), has(r.recptnDe) ? `접수 ${day(r.recptnDe)}` : "", has(r.recptnCnt) ? `${esc(val(r.recptnCnt))}대 함께` : ""].filter(Boolean).join(" · ")}</div>
        ${more ? `<details class="dt-more"><summary>접수 내용</summary>${more}</details>` : ""}</div>`;
    }).join("");
    // 지난 검사(검사이력)
    const xh = d.p.hist, hist = (xh?.rows || []).filter(r=>has(r.inspctDt)).slice().sort((a, b)=>day(b.inspctDt).localeCompare(day(a.inspctDt)));
    const histHtml = hist.map(r=>`<div class="dt-row"><div class="l1"><b>${wd(r.inspctDt)}</b><span>${esc(kindOf(r.inspctKind))}검사</span>${has(r.psexamYn) ? `<b class="res ${resCls(r.psexamYn)}">${esc(val(r.psexamYn))}</b>` : ""}</div>
      <div class="l2">${[esc(val(r.inspctInsttNm)), has(r.applcBeDt) || has(r.applcEnDt) ? `운행 ${day(r.applcBeDt)} ~ ${day(r.applcEnDt)}` : "", has(r.recptnNo) ? `접수번호 ${esc(val(r.recptnNo))}` : ""].filter(Boolean).join(" · ")}</div></div>`).join("");
    return `<section class="dt-sec">${secH("검사", d.p.view?.loading ? d.p.view : null)}${top}
      <h4>잡힌 검사 (검사접수)${xr?.loading ? `<small class="dt-ld">불러오는 중</small>` : ""}</h4>${partState(xr, "접수된 검사가 없습니다.") || `<div class="dt-rows">${recHtml}</div>`}
      <h4>검사 이력${hist.length ? ` <small>${hist.length}건</small>` : ""}${xh?.loading ? `<small class="dt-ld">불러오는 중</small>` : ""}</h4>${partState(xh, "검사 이력이 없습니다.") || `<div class="dt-rows">${histHtml}</div>`}</section>`;
  }
  function mngrSec(){
    const x = entry(cur.no).p.mngr, rows = (x?.rows || []).slice().sort((a, b)=>day(b.appointDt).localeCompare(day(a.appointDt)));
    const html = rows.map((r, i)=>`<div class="dt-row"><div class="l1"><b>${esc(val(r.shuttleMngrNm) || "-")}</b>${i === 0 && rows.length > 1 ? `<span class="badge d">최근 선임</span>` : ""}${i === 0 && has(r.valdEndDt) ? dTag(r.valdEndDt) : i > 0 ? `<span class="dt-tag">이전</span>` : ""}</div>
      <div class="l2">${[has(r.appointDt) ? `선임 ${day(r.appointDt)}` : "", has(r.smEduDt) ? `교육 이수 ${day(r.smEduDt)}` : "", has(r.valdStrDt) || has(r.valdEndDt) ? `교육 유효 ${day(r.valdStrDt)} ~ ${day(r.valdEndDt)}` : ""].filter(Boolean).join(" · ")}</div></div>`).join("");
    return `<section class="dt-sec">${secH("안전관리자", x)}${partState(x, "등록된 안전관리자가 없습니다.") || `<div class="dt-rows">${html}</div>`}</section>`;
  }
  /* 자체점검: 달 버튼(최근 12달) + 고른 달의 점검 항목별 결과 */
  function months(){
    const out = [], t = new Date(TODAY.getFullYear(), TODAY.getMonth(), 1);
    for (let i = 0; i < 12; i++){ const d = new Date(t.getFullYear(), t.getMonth() - i, 1); out.push(ym(d.getFullYear(), d.getMonth())); }
    if (!out.includes(cur.month)) out.push(cur.month);
    return out.sort().reverse();
  }
  function monthChip(m){
    const d = entry(cur.no), y = +m.slice(0, 4), mo = +m.slice(4);
    const got = d.chk[m]?.rows, kept = jget(CHK_KEY)[m]?.[cur.no];
    const dd = got?.length ? parseYmd(got[got.length - 1].d) : kept?.done && kept.date ? new Date(kept.date) : null;
    const st = got ? (got.length ? "d" : "t") : kept ? (kept.done ? "d" : "t") : "";
    const lbl = `${y !== TODAY.getFullYear() ? `${String(y).slice(2)}.` : ""}${mo}월`;
    return `<button type="button" class="rchip mchip ${st}" data-dt-month="${m}" aria-pressed="${m === cur.month}">${lbl}${st === "d" ? ` <small>✓${dd ? dd.getDate() + "일" : ""}</small>` : st === "t" ? ` <small>미점검</small>` : ""}</button>`;
  }
  function chkSec(){
    const d = entry(cur.no), m = cur.month, x = d.chk[m], mo = `${+m.slice(4)}월`;
    let body = "";
    if (!live()){
      const me = teamSiteOf(cur.no), c = me && state.checks.find(k=>String(k.siteId) === String(me.id));
      body = c ? kv([["점검", c.done ? `${c.date ? wd(isoDay(c.date)) : ""} ${timeRange(c)}` : "미점검"], ["점검자", c.done ? esc(c.inspector || "") : ""], ["결과", c.done ? esc(c.result || "") : ""]]) : "";
    } else if (!x || (x.loading && !x.rows)) body = msg("불러오는 중…");
    else if (x.err && !x.rows) body = msg(esc(x.err), "err");
    else if (!x.rows.length) body = msg(m === nowYm() ? `${mo} 자체점검 기록이 아직 없습니다.` : `${mo} 자체점검 기록이 없습니다.`);
    else body = x.rows.map(g=>{
      const n = {}; g.items.forEach(([, , , r])=>{ const k = val(r).toUpperCase() || "-"; n[k] = (n[k] || 0) + 1; });
      const bad = g.items.filter(([, , , r])=>!/^(A|D|양호|해당)/i.test(val(r)));
      const shown = (cur.all ? g.items : bad).slice().sort((a, b)=>String(a[0]).localeCompare(String(b[0]), "ko", {numeric: true}));
      const cnt = Object.entries(n).sort().map(([k, c])=>`<span class="res ${resCls(k)}">${esc(k)}${CODE[k] ? " " + CODE[k] : ""} ${c}</span>`).join("");
      return `<div class="dt-chk">${kv([
          ["점검일", `<b>${wd(g.d)}</b>${g.st ? ` ${g.st}${g.en && g.en !== g.st ? "~" + g.en : ""}` : ""}`],
          ["점검 결과", g.rn ? `<b class="res ${resCls(g.rn)}">${esc(g.rn)}</b>` : ""],
          ["점검자", esc([g.u, g.su ? `보조 ${g.su}` : ""].filter(Boolean).join(" · "))],
          ["점검 업체", esc(g.co)],
          ["관리주체 확인", dtm(g.cf)],
          ["전산 등록", dtm(g.rg)],
        ])}
        ${g.items.length ? `<div class="dt-cnt">항목 ${g.items.length}개 ${cnt}</div>
        ${shown.length ? `<div class="dt-items">${shown.map(([t, i, di, r])=>`<div class="it ${resCls(val(r).toUpperCase())}"><span class="no num">${esc(t)}</span><span class="nm">${esc(i)}${di ? `<small>${esc(di)}</small>` : ""}</span><b>${esc(r)}${CODE[val(r).toUpperCase()] ? ` <small>${CODE[val(r).toUpperCase()]}</small>` : ""}</b></div>`).join("")}</div>` : msg("주의·수리 항목이 없습니다. 모두 양호(또는 해당없음)입니다.")}
        <button type="button" class="dt-link" data-dt="all">${cur.all ? "주의·수리 항목만 보기" : `항목 ${g.items.length}개 모두 보기`}</button>` : ""}</div>`;
    }).join("");
    const chips = live() ? `<div class="chips-row dt-months" role="group" aria-label="점검 달">${months().map(monthChip).join("")}</div>` : "";
    return `<section class="dt-sec">${secH(live() ? "자체점검" : `${mo} 자체점검`, x)}${chips}${body || msg("점검 기록이 없습니다.")}</section>`;
  }
  /* 정보센터에 묻지 않을 때(샘플·인증키 없음): 앱이 이미 가진 정보만 */
  function liteSec(){
    const s = teamSiteOf(cur.no) || cur.site || {};
    return `<section class="dt-sec"><h3>현장 정보</h3>${kv([
      ["승강기번호", `<span class="num">${esc(s.elevNo || cur.no)}</span>`],
      ["종류", esc(s.kind || "")],
      ["주소", esc(s.addr || ""), true],
      ["유지관리 업체", esc(s.company || "")],
      ["검사 유효기간", s.expire ? `~ ${esc(s.expire)} ${dTag(s.expire)}` : ""],
      ["최종 검사", esc([s.lastInsp, s.lastKind, s.lastResult].filter(Boolean).join(" · "))],
    ])}</section>`;
  }
  function memoSec(){
    const me = teamSiteOf(cur.no); if (!me) return "";
    const m = memoOf(me);
    const body = kv([
      ["관리소장", m.contact ? `<a href="tel:${esc(m.contact.replace(/[^0-9+]/g, ""))}">${esc(m.contact)}</a>` : ""],
      ["주차", esc(m.park || "")],
      ["출입 비밀번호", m.pw ? "있음 (메모 보기에서 확인)" : ""],
      ["제어반", esc(m.ctrl || "")],
      ["특이사항", m.note ? esc(m.note).replace(/\n/g, "<br>") : ""],
      ["특이사항 사진", (window.SitePhoto?.strip(cur.no) || "") && `${SitePhoto.strip(cur.no)}<small>이 폰에만 있음 · 누르면 크게</small>`, true],
    ]);
    return body ? `<section class="dt-sec"><h3>현장 메모</h3>${body}</section>` : "";
  }
  function foot(){
    if (!live()) return `<p class="dt-msg">${Data === ApiSource ? "인증키(또는 중계 서버)가 없어" : "샘플 데이터라"} 정보센터에 묻지 않았습니다. 설정에서 공공데이터포털 인증키를 넣으면 이 승강기의 정보를 모두 보여 줍니다.</p>`;
    const d = entry(cur.no), xs = [...Object.values(d.p), d.chk[cur.month]].filter(x=>x?.rows);
    const busy = Object.keys(fly).some(k=>k.startsWith(cur.no + "|"));
    const at = xs.length ? Math.min(...xs.map(x=>x.at)) : 0, t = at ? new Date(at) : null;
    const when = t ? `${t.toDateString() === new Date().toDateString() ? "" : `${t.getMonth()+1}/${t.getDate()} `}${t.getHours()}:${String(t.getMinutes()).padStart(2, "0")}` : "";
    return `<div class="dt-foot"><span>${busy ? "정보센터에서 받는 중…" : when ? `정보센터 ${when} 기준 · 이 기기에 보관해 한동안 다시 묻지 않습니다` : ""}${cur.calls ? ` · 이번 조회 ${cur.calls}건` : ""}</span>
      <button type="button" data-dt="refresh" ${busy ? "disabled" : ""}>새로 조회</button></div>`;
  }
  function paint(){
    if (!cur || !sheet || sheet.hidden) return;
    head();
    q("dtBody").innerHTML = badges() + actions() + (live() ? unitsSec() + specSec() + placeSec() + orgSec() + inspSec() + mngrSec() : liteSec()) + chkSec() + memoSec() + foot();
    window.SitePhoto?.fill(q("dtBody"));
  }

  /* ---------- 열기·닫기 ---------- */
  const css = `
.dt-sheet{padding:0;gap:0;max-height:calc(100vh - 12px);max-height:calc(100dvh - 12px);overflow-y:auto;overscroll-behavior:contain}
.dt-head{position:sticky;top:0;z-index:2;display:flex;align-items:flex-start;gap:10px;background:var(--surface);border-bottom:1px solid var(--line);padding:14px max(16px,env(safe-area-inset-right,0px)) 10px max(16px,env(safe-area-inset-left,0px));border-radius:16px 16px 0 0}
.dt-tt{flex:1;min-width:0}
.dt-tt h2{margin:0;font-size:calc(16.5px * var(--fs,1));line-height:1.35}
.dt-sub{margin:2px 0 0;font-size:calc(12.5px * var(--fs,1));color:var(--muted)}
.dt-x{flex:none;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:9px;padding:6px 12px;font-weight:600;font-size:calc(13px * var(--fs,1))}
.dt-body{padding:12px max(16px,env(safe-area-inset-right,0px)) calc(18px + env(safe-area-inset-bottom,0px)) max(16px,env(safe-area-inset-left,0px));display:flex;flex-direction:column;gap:10px}
.dt-badges{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.dt-badges .badge{align-self:center}
.dt-badges > span:not(.badge):not(.tag){font-size:calc(12.5px * var(--fs,1));color:var(--muted)}
.dt-acts{display:flex;flex-wrap:wrap;gap:8px}
.dt-acts button,.dt-acts a{flex:1 1 auto;min-width:88px;border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:9px;padding:8px 10px;font-size:calc(13px * var(--fs,1));font-weight:600;text-align:center;text-decoration:none}
.dt-units{display:flex;flex-direction:column;gap:6px}
.dt-units-h{font-size:calc(12px * var(--fs,1));color:var(--muted);font-weight:600}
.dt-units .rchip.out{border-style:dashed}
.dt-sec{border-top:1px solid var(--line);padding-top:12px;display:flex;flex-direction:column;gap:6px}
.dt-sec h3{margin:0;font-size:calc(14.5px * var(--fs,1));display:flex;align-items:baseline;gap:8px}
.dt-sec h4{margin:8px 0 0;font-size:calc(13px * var(--fs,1));color:var(--muted);display:flex;align-items:baseline;gap:8px}
.dt-sec h3 small,.dt-sec h4 small{font-weight:500;font-size:calc(11.5px * var(--fs,1));color:var(--muted)}
.dt-sec small.err{color:var(--risk)}
.dt-ld::before{content:"";display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px;background:var(--accent);animation:dtblink 1s ease-in-out infinite;vertical-align:1px}
@keyframes dtblink{50%{opacity:.25}}
@media (prefers-reduced-motion: reduce){.dt-ld::before{animation:none}}
.dt-kv{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));column-gap:20px}
.dt-kv > div{display:flex;gap:10px;padding:5px 0;border-bottom:1px dashed var(--line);font-size:calc(13.5px * var(--fs,1));min-width:0}
.dt-kv > .w{grid-column:1/-1}
.dt-kv .k{flex:none;width:7.2em;color:var(--muted);font-size:calc(12.5px * var(--fs,1));padding-top:1px}
.dt-kv .v{flex:1;min-width:0;overflow-wrap:anywhere}
.dt-kv .v small{color:var(--muted)}
.dt-kv a,.dt-row a{color:var(--accent)}
.dt-msg{margin:0;font-size:calc(13px * var(--fs,1));color:var(--muted)}
.dt-msg.err{color:var(--risk)}
.dt-msg.small{font-size:calc(12px * var(--fs,1))}
.dt-tag{display:inline-block;font-size:calc(11px * var(--fs,1));font-weight:700;border:1px solid var(--line);border-radius:5px;padding:0 5px;color:var(--muted);margin-left:2px;vertical-align:1px}
.dt-tag.t{color:var(--todo);border-color:var(--todo)}
.dt-tag.r{color:var(--risk);border-color:var(--risk)}
.badge .dt-tag{border:0;padding:0;color:inherit;margin:0}
.res{font-weight:700}
.res.d{color:var(--done)} .res.t{color:var(--todo)} .res.r{color:var(--risk)}
.dt-rows{display:flex;flex-direction:column}
.dt-row{border-bottom:1px dashed var(--line);padding:6px 0;display:flex;flex-direction:column;gap:2px;min-width:0}
.dt-row .l1{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;font-size:calc(13.5px * var(--fs,1))}
.dt-row .l1 b:first-child{font-family:var(--font-num);font-weight:600}
.dt-row .l2{font-size:calc(12.5px * var(--fs,1));color:var(--muted);overflow-wrap:anywhere}
.dt-row.soon{background:var(--accent-soft);border-radius:8px;padding:6px 8px;border-bottom:0;margin-bottom:4px}
.dt-more summary{cursor:pointer;font-size:calc(12.5px * var(--fs,1));color:var(--accent);font-weight:600;padding:4px 0}
.dt-more .dt-kv{margin-top:2px}
.dt-months{padding-bottom:4px}
.dt-months .mchip small{font-weight:600;font-size:calc(11px * var(--fs,1))}
.dt-months .mchip.d small{color:var(--done)} .dt-months .mchip.t small{color:var(--todo)}
.dt-months .mchip[aria-pressed="true"] small{color:inherit}
.dt-chk{display:flex;flex-direction:column;gap:6px}
.dt-chk + .dt-chk{border-top:1px solid var(--line);padding-top:8px}
.dt-cnt{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:calc(12.5px * var(--fs,1));color:var(--muted);margin-top:4px}
.dt-items{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:10px;overflow:hidden}
.dt-items .it{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:baseline;padding:6px 10px;border-top:1px solid var(--line);font-size:calc(13px * var(--fs,1))}
.dt-items .it:first-child{border-top:0}
.dt-items .it .no{color:var(--muted);font-size:calc(11.5px * var(--fs,1));min-width:2.6em}
.dt-items .it .nm{min-width:0;overflow-wrap:anywhere}
.dt-items .it .nm small{display:block;color:var(--muted);font-size:calc(12px * var(--fs,1))}
.dt-items .it b{white-space:nowrap}
.dt-items .it b small{font-weight:500;color:var(--muted)}
.dt-items .it.t{background:var(--todo-soft)} .dt-items .it.t b{color:var(--todo)}
.dt-items .it.r{background:var(--risk-soft)} .dt-items .it.r b{color:var(--risk)}
.dt-items .it.d b{color:var(--done)}
.dt-link{align-self:flex-start;border:0;background:none;padding:2px 0;color:var(--accent);font-weight:600;font-size:calc(13px * var(--fs,1));text-decoration:underline;text-underline-offset:3px}
.dt-foot{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;border-top:1px solid var(--line);padding-top:12px;font-size:calc(12px * var(--fs,1));color:var(--muted)}
.dt-foot span{flex:1 1 200px}
.dt-foot button{border:1px solid var(--line);background:var(--bg);color:var(--fg);border-radius:9px;padding:7px 14px;font-weight:600;font-size:calc(13px * var(--fs,1))}
.dt-foot button:disabled{opacity:.5}
html[data-layout="pc"] .dt-sheet,html[data-layout="wide"] .dt-sheet{max-width:860px;max-height:90vh}
html[data-layout="pc"] .dt-head{border-radius:16px 16px 0 0}
html[data-layout="cover"] .dt-kv .k{width:6.2em}
html[data-layout="cover"] .dt-body,html[data-layout="cover"] .dt-head{padding-left:12px;padding-right:12px}
`;
  function build(){
    if (sheet) return;
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    sheet = document.createElement("div");
    sheet.className = "sheet-bg"; sheet.id = "dtSheet"; sheet.hidden = true;
    sheet.innerHTML = `<div class="sheet dt-sheet" role="dialog" aria-modal="true" aria-labelledby="dtTitle">
      <div class="dt-head"><div class="dt-tt"><h2 id="dtTitle"></h2><p class="dt-sub" id="dtSub"></p></div><button type="button" class="dt-x" data-dt="close">닫기</button></div>
      <div class="dt-body" id="dtBody"></div></div>`;
    // 지도·메모·팀 옮기기 시트가 이 시트 위에 뜨도록 그 앞에 둔다
    const before = q("mapSheet"); before ? before.before(sheet) : document.body.appendChild(sheet);
    sheet.addEventListener("click", onClick);
    // 메모를 고치고 닫으면 메모 칸을 새로 그린다
    const mo = new MutationObserver(()=>{ if (cur && !sheet.hidden) paint(); });
    const memo = q("memoSheet"); if (memo) mo.observe(memo, {attributes: true, attributeFilter: ["hidden"]});
  }
  function open(site, o = {}){
    build();
    const no = String(site?.elevNo || site?.id || ""); if (!no) return;
    const was = !!cur && !sheet.hidden;
    cur = {no, site, month: o.month || cur?.month || ym(state.y, state.m), all: false, calls: 0};
    if (!was) cur.month = o.month || ym(state.y, state.m);
    gen++;
    sheet.hidden = false;
    if (!was){
      sheet.querySelector(".dt-sheet").scrollTop = 0;
      if (!history.state?.detail) try { history.pushState({...(history.state || {}), detail: 1}, ""); } catch(_){}
      q("dtBody").innerHTML = "";
      requestAnimationFrame(()=>sheet.querySelector(".dt-x")?.focus({preventScroll: true}));
    }
    paint(); fetchAll(false);
  }
  function close(fromHistory){
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true; cur = null; gen++;
    if (!fromHistory && history.state?.detail) history.back();
  }
  function onClick(e){
    if (e.target === sheet){ close(); return; }
    const un = e.target.closest("[data-dt-unit]");
    if (un){ const n = un.dataset.dtUnit; if (n !== cur.no){ const s = teamSiteOf(n); open(s || {elevNo: n, id: n}); sheet.querySelector(".dt-sheet").scrollTop = 0; } return; }
    const mb = e.target.closest("[data-dt-month]");
    if (mb){ cur.month = mb.dataset.dtMonth; cur.all = false; paint(); if (live()) getPart(cur.no, "chk", cur.month, false); return; }
    const b = e.target.closest("[data-dt]"); if (!b) return;
    const a = b.dataset.dt, me = teamSiteOf(cur?.no);
    if (a === "close") close();
    else if (a === "refresh"){ cur.calls = 0; fetchAll(true); paint(); }
    else if (a === "all"){ cur.all = !cur.all; paint(); }
    else if (a === "nav"){ const s = me || pseudo(); if (s.addr) openMapSheet(s); }
    else if (a === "memo" && me) openMemo(me);
    else if (a === "brief" && me) copyBrief(me);
  }
  window.addEventListener("popstate", ()=>{ if (sheet && !sheet.hidden && !history.state?.detail) close(true); });
  window.addEventListener("sitephoto", ()=>{ if (cur && sheet && !sheet.hidden) paint(); });     // 특이사항 사진을 넣거나 지웠을 때
  if (history.state?.detail) try { history.replaceState(null, ""); } catch(_){}     // 연 채 새로고침했으면 닫힌 상태로 시작
  document.addEventListener("keydown", e=>{
    if (e.key !== "Escape" || !sheet || sheet.hidden) return;
    if (["mapSheet", "memoSheet", "teamSheet"].some(id=>q(id) && !q(id).hidden)) return;   // 위에 뜬 시트가 먼저 닫힌다
    close();
  });

  window.SiteDetail = {open, close, get no(){ return cur?.no || null; }};
})();
