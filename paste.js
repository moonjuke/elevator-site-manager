/* 문자로 점검 완료
   카톡·문자로 주고받은 글을 붙여 넣으면 현장을 찾아 한 번에 '직접 완료'로 표시하고, 특이사항은 현장 메모에 남긴다.
     예) 으뜸빌딩,검단중앙빌딩,검단프라자, 한성빌딩,인현빌딩,라온하우스A•B동 점검 완료입니다.
         •인현빌딩 조속기 텐션시브 조정
         금일 점검 완료로 해놔
   - 현장 이름: 팀 현장(모든 팀)의 건물 이름과 글자로 맞춰 본다. 빌딩·건물 같은 말은 빼고 보고, 일부만 적거나('검단중앙빌딩' → 중앙빌딩)
     더 짧게 적어도('라온하우스' → 라온하우스3차) 찾는다. 'A•B동'·'1,2호기'는 그 동·호기만. 승강기번호 7자리도 된다.
     같은 이름이 여러 곳이면 고르게 하고, 못 찾으면 검색해서 넣게 한다. 외부 AI는 쓰지 않는다 (이 기기에서 글자만 맞춰 봄)
   - 날짜: 글의 '금일·오늘·어제·12/7·12월 7일·7일', 없으면 오늘. 지금 보고 있는 달 안에서만 (현장 카드 '점검 완료로 표시'와 같음)
   - '•'·'-'로 시작하는 줄(또는 현장 이름 뒤에 다른 말이 붙은 줄)은 그 현장의 특이사항 메모(호기 메모)에 날짜를 붙여 덧붙인다
   - 저장은 현장 카드의 직접 완료(Manual.set)·메모 저장(memoSync)과 똑같다 → 팀원에게도 보이고, 카드에서 완료 취소할 수 있다
   - 안드로이드에 설치한 앱이면 카톡에서 글을 길게 눌러 '공유 → 점검달력'으로 바로 넘길 수 있다 (manifest share_target → ?text=)
   index.html 본문 스크립트의 전역(state, Manual, applyManual, memoAll, buldKey …)을 그대로 쓴다. 그 스크립트 다음에 불러야 한다. */
(function(){
  /* ================= 글 읽기 (화면과 상관없는 부분) ================= */
  const uniq = a => [...new Set(a)];
  // 맞춰 볼 때는 띄어쓰기·문장부호·괄호를 빼고 소문자로. 플라자/프라자는 같은 말로
  const norm = t => String(t || "").toLowerCase().replace(/플라자/g, "프라자").replace(/㈜|\(주\)|주식회사/g, "")
    .replace(/[\s·•ㆍ∙.,，、\-–—_()[\]{}<>'"“”‘’~∼～/&+:：;!?]/g, "");
  // 건물 이름에 흔히 붙는 말은 빼고 본다 (인현빌딩 = 인현)
  const GENERIC = /(빌딩|건물|오피스텔|상가|아파트|주상복합|bd)$/;
  const core = n => { let c = n, p; do { p = c; c = c.replace(GENERIC, ""); } while (c && c !== p); return c || n; };
  // 가장 긴 공통 부분 글자 수
  function lcs(a, b){
    let best = 0; const prev = new Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++){
      let diag = 0;
      for (let j = 1; j <= b.length; j++){
        const t = prev[j];
        prev[j] = a[i-1] === b[j-1] ? diag + 1 : 0;
        if (prev[j] > best) best = prev[j];
        diag = t;
      }
    }
    return best;
  }
  /* 적은 이름(nt)과 등록된 건물 이름(nb)이 얼마나 맞는지 0~1 */
  function score(nt, nb){
    if (!nt || !nb) return 0;
    if (nt === nb) return 1;
    const ct = core(nt), cb = core(nb);
    if (ct === cb) return 0.95;
    let s = 0;
    if (nb.length >= 2 && nt.includes(nb)) s = Math.max(s, 0.6 + 0.35 * nb.length / nt.length);   // 검단중앙빌딩 ⊃ 중앙빌딩
    if (cb.length >= 2 && nt.includes(cb)) s = Math.max(s, 0.55 + 0.35 * cb.length / nt.length);
    if (ct.length >= 2 && nb.includes(ct)) s = Math.max(s, 0.6 + 0.35 * ct.length / nb.length);   // 라온하우스 ⊂ 라온하우스3차
    if (!s){ const L = lcs(ct, cb); if (L >= 2) s = 0.25 + 0.6 * L / Math.max(ct.length, cb.length); }   // 오타 조금
    return Math.min(s, 0.94);
  }
  const MATCH = 0.6, NEAR = 0.08, STRONG = 0.8;      // 이보다 낮으면 못 찾음 / 1등과 이만큼 안에 있으면 함께 후보 / 이 이상이면 확실

  /* 끝에 붙은 동·호기: '라온하우스A•B동' → 라온하우스 + A·B동, '한빛 1,2호기' → 한빛 + 1·2호기, '(A동)'도 */
  const SEP = "\\s*[•·ㆍ∙,，、/&+~∼～-]\\s*";
  const DITEM = "(?:[A-Za-z]|\\d{1,4}|[가나다라마바사아자차카타파하])";
  const DONG_RE = new RegExp(`(${DITEM}(?:${SEP}${DITEM})*)\\s*동$`);
  const UNIT_RE = new RegExp(`(\\d{1,2}(?:${SEP}\\d{1,2})*)\\s*호기$`);
  function expand(list){
    const out = [];
    String(list).split(/\s*[•·ㆍ∙,，、/&+]\s*/).forEach(p=>{
      const r = p.match(/^(\d{1,2})\s*[~∼～-]\s*(\d{1,2})$/);
      if (r && +r[2] > +r[1] && +r[2] - +r[1] < 20) for (let i = +r[1]; i <= +r[2]; i++) out.push(String(i));
      else p.split(/\s*[~∼～-]\s*/).forEach(x=>x && out.push(x));
    });
    return out.map(x=>x.toUpperCase().replace(/^0+(?=\d)/, ""));
  }
  function splitQual(raw){
    let t = String(raw || "").trim(); const dongs = [], units = [];
    for (let i = 0; i < 6; i++){
      let m = t.match(UNIT_RE);
      if (m){ units.push(...expand(m[1])); t = t.slice(0, m.index).trim(); continue; }
      m = t.match(DONG_RE);
      if (m){ dongs.push(...expand(m[1])); t = t.slice(0, m.index).trim(); continue; }
      m = t.match(/[([]([^()[\]]*)[)\]]\s*$/);
      if (m){ const q = splitQual(m[1]); if (!q.base && (q.dongs.length || q.units.length)){ dongs.push(...q.dongs); units.push(...q.units); t = t.slice(0, m.index).trim(); continue; } }
      break;
    }
    return { base: t, dongs: uniq(dongs), units: uniq(units) };
  }
  const qualOnly = w => { const q = splitQual(w); return !q.base && (q.dongs.length + q.units.length) > 0; };
  // 현장 이름 뒤에 붙는 군말: '전호기', '모두', '2대'
  const NOISE = /\s*(?:전\s*호기|전체|모두|전부|총?\s*\d+\s*대)\s*$/;
  // 이름에 붙은 조사: 으뜸빌딩이랑, 검단프라자하고, 한성빌딩도
  const PARTICLE = /(?:이랑|랑|하고|와|과|도|은|는|이|가|에|에서)$/;
  // 날짜 말 (현장 이름으로 보지 않게 뺀다)
  const DATE_WORDS = /(\d{4}\s*[.\-/년]\s*\d{1,2}\s*[.\-/월]\s*\d{1,2}\s*일?|\d{1,2}\s*월\s*\d{1,2}\s*일|(?<![\d-])\d{1,2}\s*[/.]\s*\d{1,2}(?![\d/.])(?:\s*\([월화수목금토일]\))?|(?<!\d)\d{1,2}\s*일(?=\s|$|[,.])|금일|오늘|당일|어제|작일|전일|그저께|그제)/g;
  // 점검 완료를 알리는 말: 이 앞(없으면 뒤)이 현장 목록
  const DONE_RE = /(?:자체\s*)?점검\s*(?:은|도|을|이|만)?\s*(?:다\s*|모두\s*|전부\s*|잘\s*)?(?:완료|끝|마침|마쳤|마무리|했|하였|함(?![가-힣])|완(?![가-힣]))|(?:^|[\s,])(?:완료|끝났|마쳤|마무리)/;
  // 현장이 아닌 말만 남은 조각 (못 찾음으로 보이지 않게)
  const CHATTER = /^(?:으로|로|처리|표시|해|줘|놔|주세요|주라|좀|부탁|드립니다|드려요|입니다|습니다|했|합니다|합니당|요|완료|확인|감사|수고|하셨|바랍니다|세요|했어요|됐|되었|되었습니다|부탁해|함|됨|현장|점검|자체|정기|아래|다음|같이|해주|해줘|해놔|이상|총|모두|전부|전체|다|각|곳|\d+\s*(?:곳|군데|대|개|건)|\s|[.!~^]|ㅎ|ㅋ)+$/;
  const isChatter = p => { const t = String(p).replace(NOISE, "").trim(); return !t || CHATTER.test(p) || CHATTER.test(t); };
  const BULLET = /^\s*(?:[•·ㆍ●○◦▪▫■□◆◇★☆※*>]+|[-–—]+(?!\d)|\d{1,2}[.)](?!\d))\s*/;
  const isNo = t => /^\d{4}-?\d{3}$/.test(String(t).trim());

  /* 날짜: 글의 첫 날짜 말 (특이사항 줄은 빼고 본다) */
  function findDate(text, today){
    const T = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const md = (mo, d)=>{
      mo = +mo; d = +d; if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      let y = T.getFullYear(); if (mo - 1 > T.getMonth() + 1) y--;          // 1월에 '12/30' → 지난해
      const r = new Date(y, mo - 1, d); return r.getMonth() === mo - 1 ? r : null;
    };
    const plus = n => new Date(T.getFullYear(), T.getMonth(), T.getDate() + n);
    const re = new RegExp(DATE_WORDS.source, "g"); let m;
    while ((m = re.exec(text))){
      const w = m[0]; let r = null, x;
      if ((x = w.match(/^(\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/))){ const d = new Date(+x[1], +x[2]-1, +x[3]); r = d.getMonth() === +x[2]-1 ? d : null; }
      else if ((x = w.match(/^(\d{1,2})\s*월\s*(\d{1,2})/)) || (x = w.match(/^(\d{1,2})\s*[/.]\s*(\d{1,2})/))) r = md(x[1], x[2]);
      else if (/금일|오늘|당일/.test(w)) r = T;
      else if (/어제|작일|전일/.test(w)) r = plus(-1);
      else if (/그저께|그제/.test(w)) r = plus(-2);
      else if ((x = w.match(/^(\d{1,2})\s*일/))){
        const d = +x[1]; if (d >= 1 && d <= 31) r = d <= T.getDate() ? new Date(T.getFullYear(), T.getMonth(), d) : new Date(T.getFullYear(), T.getMonth() - 1, d);
      }
      if (r) return { date: r, word: w.trim() };
    }
    return null;
  }

  let PD = new WeakMap();                              // 현장 → {dongs, units} (현장 정보 자체는 건드리지 않는다)
  const pdOf = s => PD.get(s) || { dongs: [], units: [] };
  const unitHit = (s, dongs, units) => (!dongs.length || dongs.some(d=>pdOf(s).dongs.includes(d))) && (!units.length || units.some(u=>pdOf(s).units.includes(u)));
  /* 팀 현장 → 건물 묶음(가족). 'A동'·'B동'처럼 이름만 다른 같은 단지는 한 가족으로 */
  function buildIndex(sites, helpers){
    const { buldKey, buldName, placeLabel, regionOf, unitOf } = helpers;
    const fams = new Map(); PD = new WeakMap();
    for (const s of sites){
      const bn = buldName(s) || s.name, q = splitQual(bn);
      const base = norm(q.base) || norm(bn), region = regionOf(s.addr || "");
      const key = base + "|" + region;
      let f = fams.get(key);
      if (!f){ f = { key, base, name: q.base || bn, region, sites: [], buld: new Set() }; fams.set(key, f); }
      f.sites.push(s); f.buld.add(buldKey(s));
      const pl = placeLabel(s) || "", dm = [...pl.matchAll(/([A-Za-z0-9가-힣]{1,4})동/g)].map(x=>x[1].toUpperCase());
      const pu = (pl.match(/(\d{1,2})호기/) || [])[1];
      PD.set(s, { dongs: uniq([...q.dongs, ...dm]), units: uniq([unitOf(s), pu].filter(Boolean).map(String)) });
    }
    for (const f of fams.values()){
      f.addr = f.sites[0].addr || ""; f.names = uniq(f.sites.map(s=>buldName(s) || s.name));
      f.sites.sort((a, b)=>String(a.name).localeCompare(String(b.name), "ko", {numeric: true}));
    }
    return [...fams.values()];
  }

  /* 한 이름 → 후보. 결과 {state: ok|ambig|none, cands:[{fam, score, units}], alts, quals} */
  function resolve(raw, idx){
    let text = String(raw || "").replace(NOISE, "").trim();
    if (isNo(text)){
      const no = text.replace(/\D/g, "");
      for (const f of idx){ const s = f.sites.find(x=>!x.custom && String(x.elevNo).replace(/^0+/, "") === no.replace(/^0+/, "")); if (s) return { state: "ok", cands: [{ fam: f, score: 1, units: [s] }], alts: [], quals: {dongs: [], units: []}, score: 1 }; }
      return { state: "none", cands: [], alts: [], quals: {dongs: [], units: []} };
    }
    const q = splitQual(text), nt = norm(q.base);
    if (!nt) return { state: "none", cands: [], alts: [], quals: q };
    const filt = f => {
      if (!q.dongs.length && !q.units.length) return f.sites;
      return f.sites.filter(s=>unitHit(s, q.dongs, q.units));
    };
    let all = idx.map(f=>({ fam: f, score: score(nt, f.base) })).filter(x=>x.score >= 0.45);
    // '검단중앙빌딩'처럼 구·시 이름을 앞에 붙여 적었으면 그 구·시에 있는 곳을 더 맞는 것으로
    all.forEach(x=>{ const st = norm(String(x.fam.region || "").replace(/(구|시|군)$/, "")); if (x.score >= MATCH && x.score < 1 && st.length >= 2 && nt.includes(st) && !x.fam.base.includes(st)) x.score = Math.min(0.99, x.score + 0.1); });
    all.sort((a, b)=>b.score - a.score);
    all.forEach(x=>x.units = filt(x.fam));
    // 동·호기를 적었으면 그 동·호기가 있는 곳만 (하나도 없으면 동·호기는 무시)
    if ((q.dongs.length || q.units.length) && all.some(x=>x.score >= MATCH && x.units.length)) all = all.filter(x=>x.units.length);
    else all.forEach(x=>x.units = x.fam.sites);
    const best = all[0]?.score || 0;
    if (best < MATCH) return { state: "none", cands: [], alts: all.slice(0, 5), quals: q };
    const cands = all.filter(x=>x.score >= Math.max(MATCH, best - NEAR));
    const alts = all.filter(x=>!cands.includes(x)).slice(0, 5);
    return { state: cands.length === 1 ? "ok" : "ambig", cands, alts, quals: q, score: best };
  }
  // 조사를 떼면 더 잘 맞는지도 본다
  function resolveBest(raw, idx){
    const a = resolve(raw, idx);
    if (a.state === "ok" && a.score >= 0.95) return a;
    const t = String(raw).trim(), m = t.match(PARTICLE);
    if (!m || t.length - m[0].length < 2) return a;
    const b = resolve(t.slice(0, -m[0].length), idx);
    const rank = r => (r.state === "ok" ? 2 : r.state === "ambig" ? 1 : 0) + (r.score || 0) / 10;
    return rank(b) > rank(a) ? b : a;
  }
  /* 쉼표로 나눈 조각 하나: 띄어 쓴 낱말이 저마다 다른 현장으로 확실히 맞으면 여러 현장 ('으뜸빌딩 검단프라자') */
  function resolvePiece(raw, idx){
    const whole = resolveBest(raw, idx);
    const words = String(raw).trim().split(/\s+/);
    if (words.length < 2 || (whole.state === "ok" && whole.score >= 0.95)) return [{ raw: String(raw).trim(), res: whole }];
    const parts = [];
    for (const w of words){ if (parts.length && qualOnly(w)) parts[parts.length - 1] += " " + w; else parts.push(w); }
    if (parts.length < 2) return [{ raw: String(raw).trim(), res: whole }];
    const rs = parts.map(p=>({ raw: p, res: resolveBest(p, idx) }));
    const good = rs.every(r=>r.res.state === "ok" && r.res.score >= STRONG);
    const distinct = new Set(rs.map(r=>r.res.cands[0]?.fam.key)).size === rs.length;
    return good && distinct ? rs : [{ raw: String(raw).trim(), res: whole }];
  }
  const cleanList = t => String(t).replace(DATE_WORDS, " ").replace(/^[^:：]{0,20}(?:점검|현장|완료)[^:：]{0,10}[:：]\s*/, "").trim();
  function splitPieces(t){
    // 쉼표·줄표·'및'·'그리고'로 나눈다. 가운뎃점(•·)은 양쪽이 3글자 넘을 때만 (A•B동은 그대로)
    const out = [];
    String(t).split(/\s*[,，、;/]\s*|\s+(?:및|그리고|와|과|랑|하고)\s+|\s*&\s*/).forEach(p=>{
      p.split(/(?<=[가-힣A-Za-z0-9]{3})\s*[•·ㆍ∙]\s*(?=[가-힣A-Za-z0-9]{3})/).forEach(x=>{ x = x.trim(); if (x) out.push(x); });
    });
    // 'B동'·'2호기'만 있는 조각은 앞 조각에 붙인다 ('라온하우스A동, B동')
    const merged = [];
    for (const p of out){ if (merged.length && qualOnly(p)) merged[merged.length - 1] += " " + p; else merged.push(p); }
    return merged.map(p=>p.replace(/^[\s.:：\-–—]+|[\s.!?~]+$/g, "")).filter(Boolean);
  }
  /* 줄 앞부분이 현장 이름이고 뒤에 다른 말이 있으면 특이사항: 앞 1~4낱말을 현장으로 맞춰 본다 */
  function leadSite(line, idx){
    const words = line.trim().split(/\s+/); let best = null;
    for (let n = Math.min(4, words.length - 1); n >= 1; n--){
      const head = words.slice(0, n).join(" "), rest = words.slice(n).join(" ").replace(/^[\s:：,\-–—]+/, "");
      if (!rest || qualOnly(words[n])) continue;
      const r = resolveBest(head, idx);
      if (r.state === "none") continue;
      if (!best || (r.score || 0) > (best.res.score || 0) + 0.001) best = { raw: head, res: r, rest };
    }
    if (best) return best;
    // 띄어 쓰지 않은 '인현빌딩조속기…': 등록 건물 이름이 줄 앞에 그대로 있으면
    const nl = norm(line);
    for (const f of idx){ const nm = norm(f.name); if (nm.length >= 3 && nl.startsWith(nm)){
      let cut = 0, k = 0; while (cut < line.length && k < nm.length){ if (norm(line[cut])) k++; cut++; }
      const rest = line.slice(cut).replace(/^[\s:：,\-–—]+/, "");
      if (rest) return { raw: line.slice(0, cut), res: resolve(line.slice(0, cut), idx), rest };
    } }
    return null;
  }

  /* 글 전체 → {date, items:[{raw, res}], notes:[{raw, site:{raw,res}|null, text}], skipped:[줄]} */
  function parse(text, sites, helpers, today){
    const idx = buildIndex(sites, helpers);
    const lines = String(text || "").replace(/\r/g, "").split("\n").map(l=>l.trim()).filter(Boolean);
    const items = [], notes = [], listLines = [], skipped = [];
    const strong = r => r.every(x=>x.res.state !== "none" && (x.res.score || 0) >= STRONG);
    // 목록 조각 넣기. '인현빌딩 부품 교체 완료'처럼 이름 뒤에 다른 말이 붙었으면 현장 + 특이사항으로 나눈다
    const pushPieces = (t, line) => splitPieces(cleanList(t)).forEach(p=>{
      if (isChatter(p)) return;
      const rs = resolvePiece(p, idx);
      if (rs.length === 1 && (rs[0].res.score || 0) < STRONG && /\s/.test(p)){
        const lead = leadSite(p, idx);
        if (lead && (lead.res.score || 0) >= STRONG && !isChatter(lead.rest)){
          items.push({ raw: lead.raw, res: lead.res }); notes.push({ raw: line, site: { raw: lead.raw, res: lead.res }, text: lead.rest }); return;
        }
      }
      rs.forEach(x=>{ if (x.res.state !== "none" || !isChatter(x.raw)) items.push(x); });
    });
    for (const line of lines){
      const bullet = BULLET.test(line), body = line.replace(BULLET, "").trim();
      if (!body) continue;
      const dm = body.match(DONE_RE);
      // 1) '점검 완료'가 있는 줄: 그 앞(앞이 비었으면 뒤)이 현장 목록. '•'로 시작하면 현장 이름만 있을 때만
      if (dm){
        // '점검 완료'로 나눈 조각마다 (한 줄에 '…완료, …도 완료'처럼 여러 번 적어도)
        const segs = []; let rest = body, m;
        while ((m = rest.match(DONE_RE))){ segs.push(rest.slice(0, m.index)); rest = rest.slice(m.index + m[0].length); }
        segs.push(rest);
        const parts = segs.map(x=>x.replace(/^\s*(?:입니다|습니다|했습니다|했어요|해요|했음|함|됨|되었습니다|됐습니다|이요|요)?[.!~]*\s*[:：]?\s*/, "")).filter(x=>!isChatter(cleanList(x)));
        const ps = parts.flatMap(x=>splitPieces(cleanList(x))).filter(p=>!isChatter(p));
        if (!bullet || ps.every(p=>strong(resolvePiece(p, idx)))){ listLines.push(line); parts.forEach(x=>pushPieces(x, line)); continue; }
      }
      // 2) 현장 이름만 있는 줄 (한 줄에 하나씩 적은 목록, '으뜸빌딩 검단프라자')
      const lead = leadSite(body, idx);
      if (!dm){
        const ps = splitPieces(cleanList(body)).filter(p=>!isChatter(p)), rs = ps.map(p=>resolvePiece(p, idx));
        const found = ps.length && rs.every(r=>r.every(x=>x.res.state !== "none"));
        const sure = found && rs.every(strong);
        const one = ps.length === 1 && rs[0].length === 1;
        if (sure && !(bullet && lead && one)){ listLines.push(line); rs.flat().forEach(x=>items.push(x)); continue; }
        if (found && !bullet && !(lead && (lead.res.score || 0) >= STRONG)){ listLines.push(line); rs.flat().forEach(x=>items.push(x)); continue; }
      }
      // 3) 현장 이름 + 다른 말 → 특이사항
      if (lead && (lead.res.score || 0) >= MATCH){ notes.push({ raw: line, site: { raw: lead.raw, res: lead.res }, text: lead.rest }); continue; }
      // 4) 목록에 적은 현장 이름이 줄 안에 있으면 그 현장 특이사항
      const nb = norm(body), hit = items.find(x=>x.res.state !== "none" && norm(x.raw).length >= 2 && nb.includes(norm(x.raw)));
      if (hit && bullet){
        const t = body.replace(new RegExp(hit.raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*")), "").replace(/^[\s:：,\-–—]+/, "").trim();
        notes.push({ raw: line, site: { raw: hit.raw, res: hit.res }, text: t || body }); continue;
      }
      if (bullet) notes.push({ raw: line, site: null, text: body });
      else if (!isChatter(cleanList(body))) skipped.push(line);
    }
    const found = findDate(listLines.join("\n") || lines.filter(l=>!BULLET.test(l)).join("\n"), today);
    return { date: found?.date || null, dateWord: found?.word || "", items, notes, skipped, idx };
  }

  /* ================= 화면 ================= */
  const q = id => document.getElementById(id);
  const helpers = () => ({ buldKey, buldName, placeLabel, regionOf, unitOf });
  const css = `
.pd-sheet{max-height:calc(100vh - 12px);max-height:calc(100dvh - 12px);overflow-y:auto;overscroll-behavior:contain}
.pd-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.pd-x{border:1px solid var(--line);background:var(--bg);border-radius:9px;padding:5px 12px;font-weight:600;font-size:calc(13px * var(--fs,1))}
.pd-sheet .hint{font-size:calc(13px * var(--fs,1));color:var(--muted);margin:0;line-height:1.5}
.pd-sheet .hint.err{color:var(--risk)}
#pdText{width:100%;box-sizing:border-box;min-height:7.5em;resize:vertical;font:inherit;font-size:calc(15px * var(--fs,1));line-height:1.5;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:9px 10px}
.pd-btns{display:flex;gap:8px}
.pd-btns button{flex:1;border:1px solid var(--line);background:var(--bg);border-radius:10px;padding:10px;font-weight:600}
.pd-btns button.primary{background:var(--accent);border-color:var(--accent);color:var(--surface)}
.pd-btns button:disabled{opacity:.5}
#pdOut{display:flex;flex-direction:column;gap:10px}
#pdOut:empty{display:none}
.pd-h2{margin:4px 0 0;font-size:calc(14px * var(--fs,1));font-weight:700}
.pd-h2 small{font-weight:600;color:var(--muted);margin-left:6px}
.pd-item{border:1px solid var(--line);border-radius:12px;padding:9px 11px;display:flex;flex-direction:column;gap:6px;background:var(--surface)}
.pd-item.warn{border-color:var(--todo);background:var(--todo-soft)}
.pd-item.bad{border-color:var(--risk);background:var(--risk-soft)}
.pd-ih{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 8px;font-size:calc(13.5px * var(--fs,1))}
.pd-ih .said{color:var(--muted)}
.pd-ih .to{font-weight:700}
.pd-ih .rg{font-size:calc(12px * var(--fs,1));color:var(--muted)}
.pd-ih .why{font-size:calc(12px * var(--fs,1));font-weight:600;color:var(--todo)}
.pd-item.bad .why{color:var(--risk)}
.pd-ih .lnk{margin-left:auto;border:1px solid var(--line);background:var(--bg);border-radius:8px;padding:2px 9px;font-weight:600;font-size:calc(12px * var(--fs,1))}
.pd-sheet label.check{display:flex;align-items:center;gap:8px;font-size:calc(14px * var(--fs,1));color:var(--fg)}
.pd-sheet label.check input{width:20px;height:20px;margin:0;flex:none;accent-color:var(--accent)}
.pd-sheet label.check small{color:var(--muted);font-size:calc(12px * var(--fs,1));margin-left:auto;text-align:right}
.pd-sheet label.check.off{color:var(--muted)}
.pd-cands{display:flex;flex-direction:column;gap:5px}
.pd-cands button{text-align:left;border:1px solid var(--line);background:var(--bg);border-radius:9px;padding:7px 10px;font-size:calc(13.5px * var(--fs,1))}
.pd-cands button b{font-weight:700}
.pd-cands button small{display:block;color:var(--muted);font-size:calc(12px * var(--fs,1))}
.pd-cands button[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft)}
.pd-find{font:inherit;font-size:calc(15px * var(--fs,1));width:100%;box-sizing:border-box;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:7px 10px}
.pd-note{border:1px solid var(--line);border-radius:12px;padding:9px 11px;display:flex;flex-direction:column;gap:6px}
.pd-note.bad{border-color:var(--risk)}
.pd-note .pd-nh{display:flex;align-items:center;gap:8px;font-size:calc(13.5px * var(--fs,1))}
.pd-note .pd-nh select{margin-left:auto;font:inherit;font-size:calc(13px * var(--fs,1));border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg);padding:3px 6px;max-width:58%}
.pd-note textarea{font:inherit;font-size:calc(14.5px * var(--fs,1));line-height:1.45;color:var(--fg);background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:7px 9px;min-height:2.6em;resize:vertical}
.pd-done{display:flex;flex-direction:column;gap:4px;font-size:calc(13.5px * var(--fs,1))}
.pd-done .ok{color:var(--manual);font-weight:700}
.pd-done .bad{color:var(--risk);font-weight:700}
.pd-open{display:inline-flex;align-items:center;gap:4px;padding-inline:8px}
.pd-open svg{width:15px;height:15px;flex:none}
@media (max-width:360px){.top-r .pd-open{padding-inline:6px;gap:3px}}
`;
  const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/><path d="m8.5 10.5 2 2 4-4"/></svg>`;

  let sheet = null, P = null, saving = false;           // P: 읽은 결과 + 사용자가 고친 것
  const unitTxt = s => s.custom ? `${s.kind} · 번호 없음` : `${s.elevNo}${placeLabel(s) ? " · " + placeLabel(s) : ""}`;
  let TM = null;                                        // 승강기번호 → 팀 이름 (찾기 한 번마다 새로)
  const teamOf = id => {
    if (!TM){ TM = new Map(); try { teamGroups(loadCfg(), true).forEach(g=>g.nos.forEach(n=>TM.set(String(n), g.name))); } catch(_){} }
    return TM.get(String(id)) || "";
  };
  const md = d => `${d.getMonth() + 1}/${d.getDate()}`;

  function build(){
    if (sheet) return;
    const st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    sheet = document.createElement("div");
    sheet.className = "sheet-bg"; sheet.id = "pdSheet"; sheet.hidden = true;
    sheet.innerHTML = `
      <div class="sheet pd-sheet" role="dialog" aria-modal="true" aria-labelledby="pdTitle">
        <div class="pd-top"><h2 id="pdTitle">문자로 점검 완료</h2><button type="button" class="pd-x" data-pd="close">닫기</button></div>
        <p class="hint">카톡·문자로 보낸 점검 완료 글을 붙여 넣으면 현장을 찾아 한 번에 완료로 표시합니다. '•'로 시작하는 줄은 그 현장 특이사항 메모로 남깁니다.</p>
        <textarea id="pdText" placeholder="예) 으뜸빌딩, 검단프라자, 라온하우스 A•B동 점검 완료&#10;•인현빌딩 조속기 텐션시브 조정&#10;금일 점검 완료로 해줘" aria-label="점검 완료 글"></textarea>
        <div class="pd-btns"><button type="button" data-pd="paste" id="pdPasteBtn">붙여넣기</button><button type="button" class="primary" data-pd="read">현장 찾기</button></div>
        <div id="pdOut"></div>
      </div>`;
    const before = q("mapSheet"); before ? before.before(sheet) : document.body.appendChild(sheet);
    sheet.addEventListener("click", onClick);
    sheet.addEventListener("change", onChange);
    sheet.addEventListener("input", onInput);
    if (!navigator.clipboard?.readText) q("pdPasteBtn").hidden = true;
  }
  const gated = ()=>!!document.querySelector(".app > .gate:not([hidden])");
  function open(text){
    if (gated()){ toast("로그인하고 승인된 뒤에 쓸 수 있습니다."); return false; }
    build(); sheet.hidden = false; saving = false;
    if (text != null){ q("pdText").value = text; read(); }
    else if (!P) q("pdText").focus();
    return true;
  }
  function close(){ if (sheet) sheet.hidden = true; }
  const setOut = h => { q("pdOut").innerHTML = h; };

  /* 읽기: 글 → 후보, 처음 고른 상태 만들기 */
  function read(){
    const text = q("pdText").value.trim();
    if (!text){ P = null; setOut(`<p class="hint err">점검 완료 글을 붙여 넣어 주세요.</p>`); return; }
    if (!state.sites.length){ P = null; setOut(`<p class="hint err">${loadRunning ? "현장 정보를 불러오는 중입니다. 잠시 뒤 '현장 찾기'를 다시 눌러 주세요." : "등록된 현장이 없습니다."}</p>`); return; }
    TM = null;
    const r = parse(text, state.sites, helpers(), TODAY);
    // 애매한 이름은 같은 글의 다른 현장과 같은 구(또는 지금 고른 팀)에 있는 곳 하나면 먼저 골라 둔다 (확인 표시는 그대로)
    const regions = {}; r.items.forEach(x=>{ if (x.res.state === "ok") { const g = x.res.cands[0].fam.region; regions[g] = (regions[g] || 0) + 1; } });
    const topRegion = Object.entries(regions).sort((a, b)=>b[1] - a[1])[0]?.[0];
    const guess = cands => {
      const byR = topRegion ? cands.filter(c=>c.fam.region === topRegion) : [];
      if (byR.length === 1) return byR[0];
      const myTeam = state.team; if (!myTeam) return null;
      const byT = cands.filter(c=>c.units.some(s=>teamOf(s.id) === myTeam));
      return byT.length === 1 ? byT[0] : null;
    };
    P = { r, items: r.items.map(x=>{
      const c = x.res.state === "ok" ? x.res.cands[0] : x.res.state === "ambig" ? guess(x.res.cands) : null;
      return { raw: x.raw, res: x.res, pick: c, guessed: x.res.state === "ambig" && !!c, open: false, q: "", on: new Set(c ? c.units.filter(free).map(s=>s.id) : []) };
    }), notes: [], date: null };
    // 특이사항: 목록의 같은 현장이면 그 항목을 따라간다
    P.notes = r.notes.map(n=>{
      const fam = n.site ? (n.site.res.state === "ok" ? n.site.res.cands[0] : n.site.res.state === "ambig" ? guess(n.site.res.cands) : null) : null;
      const item = fam && P.items.find(it=>it.pick && it.pick.fam.key === fam.fam.key);
      const qu = n.site?.res.quals?.units || [], qd = n.site?.res.quals?.dongs || [];
      return { raw: n.raw, text: n.text, fam: item ? item.pick : fam, item, said: n.site?.raw || "", sel: qu.length || qd.length ? "q" : "all", qd, qu, on: !!(item ? item.pick : fam) };
    });
    const first = new Date(state.y, state.m, 1), last = new Date(state.y, state.m, daysIn(state.y, state.m));
    const d = r.date, inMonth = d && d >= first && d <= last;
    const def = TODAY < first ? first : TODAY > last ? last : TODAY;
    P.date = isoDay(inMonth ? d : def);
    P.dateMsg = d && !inMonth ? `글의 날짜(${d.getFullYear() !== TODAY.getFullYear() ? d.getFullYear() + "년 " : ""}${md(d)})는 지금 보는 ${state.m + 1}월이 아닙니다. 닫고 위에서 ${d.getMonth() + 1}월로 넘긴 뒤 다시 찾아 주세요.`
      : r.dateWord ? `글의 '${r.dateWord}'로 읽었습니다.` : "글에 날짜가 없어 오늘로 넣었습니다.";
    P.dateBad = !!(d && !inMonth);
    P.notes.forEach(n=>n.edit = noteText(n.text, P.date));
    paint();
  }
  const noteText = (t, iso) => { const d = new Date(iso + "T00:00:00"); return `${md(d)} ${String(t).replace(/^\s*\d{1,2}\/\d{1,2}\s+/, "").trim()}`; };
  const chkOf = id => state.checks.find(c=>String(c.siteId) === String(id));
  // 이미 완료(정보센터 기록·직접 완료)면 고르지 않는다
  const free = s => { const c = chkOf(s.id); return !!c && !c.done; };
  function unitRow(s, on){
    const c = chkOf(s.id);
    let why = "", dis = false;
    if (!c){ why = "이번 달 목록에 없음"; dis = true; }
    else if (c.manual){ why = `이미 직접 완료${c.manualDate ? " " + md(c.manualDate) : ""}${c.manualBy ? " · " + c.manualBy : ""}`; dis = true; }
    else if (c.done){ why = s.custom ? "이미 점검 완료" : `정보센터 입력됨${c.date ? " " + md(c.date) : ""}`; dis = true; }
    return `<label class="check${dis ? " off" : ""}"><input type="checkbox" data-unit="${esc(s.id)}" ${on && !dis ? "checked" : ""} ${dis ? "disabled" : ""}> ${esc(s.name)}<small>${esc(why || unitTxt(s))}</small></label>`;
  }
  const candBtn = (c, attr, on) => `<button type="button" ${attr} aria-pressed="${on}"><b>${esc(c.fam.names.join(", "))}</b><small>${esc(c.fam.addr || "")} · ${c.units.length}대${teamOf(c.units[0]?.id) ? " · " + esc(teamOf(c.units[0].id)) : ""}</small></button>`;
  const foundHtml = (it, i) => it.q.trim() && !(it.found || []).length ? `<p class="hint">'${esc(it.q.trim())}'에 맞는 팀 현장이 없습니다.</p>`
    : (it.found || []).map((c, k)=>candBtn(c, `data-found="${i}|${k}"`, it.pick === c)).join("");
  function itemHtml(it, i){
    const r = it.res, f = it.pick?.fam;
    const exact = r.state === "ok" && r.score >= 0.95 && !(r.quals.dongs.length || r.quals.units.length) && f && norm(it.raw.replace(NOISE, "")) === norm(f.name);
    let cls = "", why = "", body = "";
    if (!it.pick && r.state === "ambig"){ cls = "warn"; why = "같은 이름이 여러 곳: 골라 주세요"; }
    else if (!it.pick && r.state === "none"){ cls = "bad"; why = "팀 현장에서 못 찾음"; }
    else if (!it.pick){ cls = "bad"; why = "빼기로 함"; }
    else if (it.guessed){ cls = "warn"; why = "같은 이름이 여러 곳: 맞는지 확인"; }
    else if (it.chosen) why = "";
    else if (!exact && r.score < 0.95) why = "이름이 달라 맞는지 확인";
    const showCands = it.open || !it.pick && r.state !== "ok";
    if (it.pick) body += it.pick.units.map(s=>unitRow(s, it.on.has(s.id))).join("");
    if (showCands){
      const list = uniq([...(r.cands || []), ...(r.alts || [])].filter(c=>c.score >= 0.45));
      body += `<div class="pd-cands">${list.map((c, k)=>candBtn(c, `data-cand="${i}|${k}"`, it.pick === c)).join("")}
        <input class="pd-find" type="search" data-find="${i}" value="${esc(it.q)}" placeholder="현장명·번호·주소로 찾기" aria-label="현장 찾기" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
        <div class="pd-cands" id="pdFound${i}">${foundHtml(it, i)}</div>
        ${it.pick || r.state !== "none" ? `<button type="button" data-drop="${i}">이 현장은 빼기</button>` : ""}</div>`;
    }
    return `<div class="pd-item ${cls}"><div class="pd-ih"><span class="said">“${esc(it.raw)}”</span>${it.pick ? `<span class="to">→ ${esc(it.pick.fam.names.join(", "))}</span><span class="rg">${esc(it.pick.fam.region || "")}</span>` : ""}${why ? `<span class="why">${esc(why)}</span>` : ""}${it.pick && !showCands ? `<button type="button" class="lnk" data-open="${i}">바꾸기</button>` : ""}</div>${body}</div>`;
  }
  // 특이사항을 남길 호기: 목록 항목에서 고른 호기, 없으면 그 건물 전체(동·호기를 적었으면 그것만)
  function noteTargets(n){
    if (!n.fam) return [];
    let units = n.fam.units;
    if (n.item){ const on = n.item.pick === n.fam ? units.filter(s=>n.item.on.has(s.id)) : []; if (on.length) units = on; }
    if (n.sel === "q"){
      const f = units.filter(s=>unitHit(s, n.qd, n.qu));
      if (f.length) units = f;
    } else if (n.sel !== "all"){ const s = n.fam.units.find(x=>String(x.id) === n.sel); if (s) units = [s]; }
    return units;
  }
  function noteHtml(n, i){
    const famOpts = uniq([...P.items.filter(it=>it.pick).map(it=>it.pick), ...(n.fam ? [n.fam] : [])]);
    const tg = noteTargets(n);
    const unitSel = n.fam && n.fam.units.length > 1 ? `<select data-nunit="${i}" aria-label="메모 남길 호기">
        ${n.qd.length || n.qu.length ? `<option value="q" ${n.sel === "q" ? "selected" : ""}>적은 동·호기</option>` : ""}
        <option value="all" ${n.sel === "all" ? "selected" : ""}>모든 호기 (${(n.item && n.item.pick === n.fam ? n.fam.units.filter(s=>n.item.on.has(s.id)).length : 0) || n.fam.units.length}대)</option>
        ${n.fam.units.map(s=>`<option value="${esc(s.id)}" ${n.sel === String(s.id) ? "selected" : ""}>${esc(unitLabel(s))}${placeLabel(s) ? " " + esc(placeLabel(s)) : ""}</option>`).join("")}</select>` : "";
    return `<div class="pd-note${n.fam ? "" : " bad"}">
      <label class="check"><input type="checkbox" data-non="${i}" ${n.on && n.fam ? "checked" : ""} ${n.fam ? "" : "disabled"}> ${n.fam ? esc(tg.length === 1 ? tg[0].name : `${n.fam.fam.names.join(", ")} ${tg.length}대`) : "어느 현장인지 못 찾음"}${n.fam && noteDup(n) ? `<small>이미 메모에 있음</small>` : n.said && n.fam && norm(n.said) !== norm(n.fam.fam.name) ? `<small>“${esc(n.said)}”</small>` : ""}</label>
      <div class="pd-nh">${famOpts.length ? `<select data-nfam="${i}" aria-label="메모 남길 현장"><option value="">${n.fam ? "현장 바꾸기" : "현장 고르기"}</option>${famOpts.map((c, k)=>`<option value="${k}" ${c === n.fam ? "selected" : ""}>${esc(c.fam.names.join(", "))}</option>`).join("")}</select>` : ""}${unitSel}</div>
      <textarea data-ntext="${i}" maxlength="500" aria-label="특이사항">${esc(n.edit)}</textarea></div>`;
  }
  const chosen = () => uniq(P.items.flatMap(it=>it.pick ? it.pick.units.filter(s=>it.on.has(s.id)).map(s=>String(s.id)) : []));
  // 그 호기 메모에 이미 같은 글이 있으면 다시 넣지 않는다 (같은 글을 두 번 붙여 넣어도 한 번만)
  const noteDup = n => { const t = n.edit.trim(), tg = noteTargets(n), u = memoAll().u; return !!t && tg.length > 0 && tg.every(s=>String(memoLive(u[String(s.elevNo)])?.note || "").includes(t)); };
  const liveNotes = () => P.notes.filter(n=>n.on && n.fam && n.edit.trim() && noteTargets(n).length && !noteDup(n));
  function paint(){
    if (!P) return;
    const first = new Date(state.y, state.m, 1), last = new Date(state.y, state.m, daysIn(state.y, state.m));
    const ids = chosen(), ns = liveNotes();
    const nUnits = P.items.reduce((a, it)=>a + (it.pick ? it.pick.units.length : 0), 0);
    const warn = P.items.filter(it=>!it.pick || it.guessed).length;
    setOut(`
      <label class="pick">점검한 날짜<input type="date" id="pdDate" min="${isoDay(first)}" max="${isoDay(last)}" value="${P.date}"></label>
      <p class="hint${P.dateBad ? " err" : ""}">${esc(P.dateMsg)}</p>
      ${P.items.length ? `<h3 class="pd-h2">완료로 표시할 현장<small>${ids.length}대 고름${nUnits > ids.length ? ` · ${nUnits}대 중` : ""}${warn ? ` · 확인 ${warn}곳` : ""}</small></h3>${P.items.map(itemHtml).join("")}`
        : `<p class="hint err">글에서 현장 이름을 찾지 못했습니다. '○○빌딩, △△프라자 점검 완료'처럼 현장 이름을 쉼표로 나눠 적어 주세요.</p>`}
      ${P.notes.length ? `<h3 class="pd-h2">특이사항 메모<small>현장 메모 '특이사항'에 덧붙임</small></h3>${P.notes.map(noteHtml).join("")}` : ""}
      ${P.r.skipped.length ? `<p class="hint">읽지 않은 줄: ${P.r.skipped.map(l=>`“${esc(l.length > 30 ? l.slice(0, 30) + "…" : l)}”`).join(", ")}</p>` : ""}
      <div class="pd-btns"><button type="button" data-pd="close">취소</button><button type="button" class="primary" data-pd="save" ${(ids.length || ns.length) && !saving ? "" : "disabled"}>${ids.length ? `${ids.length}대 완료 표시` : "완료할 현장 없음"}${ns.length ? ` · 메모 ${ns.length}건` : ""}</button></div>
      <p class="hint">${window.Team?.user ? "팀원 모두의 화면에 '직접 완료'(보라색)로 보입니다. 잘못 표시한 현장은 현장 카드의 '완료 취소'로 되돌립니다." : "'직접 완료'(보라색)로 표시합니다. 잘못 표시한 현장은 현장 카드의 '완료 취소'로 되돌립니다."}</p>`);
  }
  // 고른 것을 화면에 다시 그리되, 보던 자리는 그대로
  function repaint(){ const box = sheet.querySelector(".pd-sheet"), sc = box.scrollTop; paint(); box.scrollTop = sc; }
  function pickFor(it, c){
    it.pick = c; it.guessed = false; it.chosen = true; it.open = false;
    it.on = new Set(c ? c.units.filter(free).map(s=>s.id) : []);
    P.notes.forEach(n=>{ if (n.item === it){ n.fam = c; n.sel = "all"; n.on = !!c; } });
  }

  async function onClick(e){
    if (e.target === sheet){ close(); return; }
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    if (d.pd === "close") close();
    else if (d.pd === "paste"){
      try { const t = await navigator.clipboard.readText(); if (t){ q("pdText").value = t; read(); } else toast("복사해 둔 글이 없습니다."); }
      catch(_){ toast("붙여넣기를 못 했습니다. 입력칸을 길게 눌러 붙여 넣어 주세요."); q("pdText").focus(); }
    }
    else if (d.pd === "read"){ q("pdText").blur(); read(); }
    else if (d.pd === "save") save(b);
    else if (d.open != null){ P.items[+d.open].open = true; repaint(); }
    else if (d.cand != null){ const [i, k] = d.cand.split("|").map(Number), it = P.items[i], r = it.res; pickFor(it, uniq([...(r.cands || []), ...(r.alts || [])].filter(c=>c.score >= 0.45))[k]); repaint(); }
    else if (d.found != null){ const [i, k] = d.found.split("|").map(Number), it = P.items[i]; pickFor(it, it.found[k]); repaint(); }
    else if (d.drop != null){ pickFor(P.items[+d.drop], null); P.items[+d.drop].open = false; repaint(); }
  }
  function onChange(e){
    const t = e.target, d = t.dataset; if (!P) return;
    if (t.id === "pdDate"){
      const v = t.value, dt = v && new Date(v + "T00:00:00");
      if (dt && dt.getFullYear() === state.y && dt.getMonth() === state.m){
        P.notes.forEach(n=>{ if (n.edit === noteText(n.text, P.date)) n.edit = noteText(n.text, v); });   // 안 고친 메모는 날짜도 따라 바꾼다
        P.date = v; P.dateBad = false; P.dateMsg = "고른 날짜로 넣습니다."; repaint();
      }
    }
    else if (d.unit != null){
      for (const it of P.items){ const s = it.pick?.units.find(x=>String(x.id) === d.unit); if (s) t.checked ? it.on.add(s.id) : it.on.delete(s.id); }
      repaint();
    }
    else if (d.non != null){ P.notes[+d.non].on = t.checked; repaint(); }
    else if (d.nfam != null){
      const n = P.notes[+d.nfam], opts = uniq([...P.items.filter(it=>it.pick).map(it=>it.pick), ...(n.fam ? [n.fam] : [])]);
      if (t.value !== ""){ const c = opts[+t.value]; n.fam = c; n.item = P.items.find(it=>it.pick === c) || null; n.sel = "all"; n.on = true; }
      repaint();
    }
    else if (d.nunit != null){ P.notes[+d.nunit].sel = t.value; repaint(); }
  }
  function onInput(e){
    const t = e.target, d = t.dataset; if (!P) return;
    if (d.ntext != null){ P.notes[+d.ntext].edit = t.value; const b = sheet.querySelector('[data-pd="save"]'); if (b){ const ids = chosen(), ns = liveNotes(); b.disabled = !(ids.length || ns.length) || saving; b.textContent = `${ids.length ? `${ids.length}대 완료 표시` : "완료할 현장 없음"}${ns.length ? ` · 메모 ${ns.length}건` : ""}`; } }
    else if (d.find != null){
      const it = P.items[+d.find]; it.q = t.value;
      const m = siteMatcher(t.value), idx = P.r.idx;
      // 고른 뒤에도 같은 후보를 가리키게 (pickFor 가 it.pick === c 로 표시)
      it.found = m ? idx.filter(f=>f.sites.some(m)).slice(0, 6).map(f=>(it.pick && it.pick.fam === f ? it.pick : { fam: f, score: 0, units: f.sites })) : [];
      const box = document.getElementById("pdFound" + d.find); if (box) box.innerHTML = foundHtml(it, +d.find);   // 입력칸은 그대로 (다시 만들면 한글 입력이 끊긴다)
    }
  }

  /* 저장: 고른 호기마다 직접 완료(Manual.set), 특이사항은 호기 메모에 덧붙여 팀 메모로 올린다 */
  function addNote(all, s, add){
    const key = String(s.elevNo), e = all.u[key], old = memoPick("u", memoLive(e));
    if (String(old.note).includes(add)) return false;           // 이미 적혀 있음 (두 번 눌러도 한 번만)
    const base = !e ? undefined : memoPending(e) ? e.base : e.at;
    const v = { ...old, note: (old.note ? `${old.note}\n${add}` : add).slice(-2000) }, now = Date.now();
    all.u[key] = memoTeam() ? { ...v, at: now, by: Team.me?.name || "", dirty: 1, base } : { ...v, at: now };
    return true;
  }
  async function save(btn){
    if (!P || saving) return;
    const v = q("pdDate").value, d = v && new Date(v + "T00:00:00");
    if (!d || d.getFullYear() !== state.y || d.getMonth() !== state.m){ q("pdDate").focus(); toast(`${state.m + 1}월 안의 날짜를 골라 주세요.`); return; }
    const k = ym(state.y, state.m);
    const ids = chosen().filter(id=>{ const c = chkOf(id); return c && !c.done; });
    const ns = liveNotes();
    saving = true; btn.disabled = true; btn.textContent = "저장하는 중…";
    const res = await Promise.allSettled(ids.map(async id=>{
      const entry = await Manual.set(k, id, v);
      const c = chkOf(id); if (c && !c.done) applyManual(c, entry);
      state.manual = { ...state.manual, [String(id)]: entry };
      return id;
    }));
    const ok = ids.filter((_, i)=>res[i].status === "fulfilled"), bad = ids.filter((_, i)=>res[i].status === "rejected");
    let memoN = 0;
    if (ns.length){
      const all = memoAll();
      ns.forEach(n=>noteTargets(n).forEach(s=>{ if (addNote(all, s, n.edit.trim())) memoN++; }));
      if (memoN && !memoWrite(all)){ memoN = -1; }
      else if (memoN && memoTeam()) memoSync();
    }
    saving = false;
    render();
    const name = id => siteOf(id)?.name || id;
    setOut(`<div class="pd-done">
      ${ok.length ? `<span class="ok">${ok.length}대를 ${md(d)} 직접 완료로 표시했습니다.</span><span>${ok.map(id=>esc(name(id))).join(", ")}</span>` : ""}
      ${bad.length ? `<span class="bad">${bad.length}대는 저장하지 못했습니다: ${bad.map(id=>esc(name(id))).join(", ")}</span><span class="hint err">${esc(String(res.find(r=>r.status === "rejected")?.reason?.message || ""))} 인터넷 연결을 확인하고 다시 해 주세요.</span>` : ""}
      ${memoN > 0 ? `<span>특이사항 메모 ${memoN}건을 남겼습니다.${memoTeam() ? " 팀원에게도 보입니다." : ""}</span>` : memoN < 0 ? `<span class="bad">메모를 저장하지 못했습니다: 기기 저장 공간을 확인해 주세요.</span>` : ns.length ? `<span>특이사항은 이미 메모에 있어 그대로 두었습니다.</span>` : ""}
      </div>
      <div class="pd-btns"><button type="button" data-pd="close">닫기</button>${bad.length ? `<button type="button" class="primary" data-pd="read">다시 찾기</button>` : ""}</div>`);
    if (!bad.length){ q("pdText").value = ""; P = null; }
    toast(bad.length ? `${bad.length}대는 저장하지 못했습니다.` : `${ok.length}대 직접 완료${memoN > 0 ? ` · 메모 ${memoN}건` : ""}`);
  }

  /* ---------- 머리글 버튼 · 공유로 열기 ---------- */
  const btn = document.createElement("button");
  btn.type = "button"; btn.id = "openPaste"; btn.className = "gear pd-open";
  btn.setAttribute("aria-label", "문자로 점검 완료");
  btn.innerHTML = `${ICON}<span>문자 완료</span>`;
  btn.onclick = ()=>open();
  const at = q("openScan") || q("openSettings"); if (at) at.before(btn);
  if (!document.getElementById("pdBtnCss")){ const st = document.createElement("style"); st.id = "pdBtnCss"; st.textContent = `.pd-open{display:inline-flex;align-items:center;gap:4px;padding-inline:8px}.pd-open svg{width:15px;height:15px;flex:none}`; document.head.appendChild(st); }

  document.addEventListener("keydown", e=>{
    if (e.key !== "Escape" || !sheet || sheet.hidden) return;
    if (["mapSheet", "memoSheet", "teamSheet"].some(id=>q(id) && !q(id).hidden)) return;
    close();
  });

  // 카톡 등에서 '공유 → 점검달력' (manifest share_target): ?text=… 로 열린다
  const U = new URLSearchParams(location.search), shared = [U.get("title"), U.get("text"), U.get("url")].filter(Boolean).join("\n");
  if (U.has("text") || U.has("title")){
    ["title", "text", "url"].forEach(k=>U.delete(k));
    try { history.replaceState(null, "", location.pathname + (U.toString() ? "?" + U : "") + location.hash); } catch(_){}
    const until = (fn, ms)=>new Promise(res=>{ const t0 = Date.now(); (function poll(){ let v = false; try { v = fn(); } catch(_){} if (v || Date.now() - t0 > ms) return res(!!v); setTimeout(poll, 250); })(); });
    const ready = ()=>(!window.Team || (Team.user && Team.me?.status === "active")) && !gated() && state.sites.length > 0 && state.checks.length > 0;
    until(ready, 60000).then(ok=>{ if (ok) open(shared); else if (shared){ build(); q("pdText").value = shared; open(); } });
  }

  window.PasteDone = { open, parse: (text, today = TODAY)=>parse(text, state.sites, helpers(), today), score, splitQual, findDate };
})();
