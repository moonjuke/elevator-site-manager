// 일회성: 채팅으로 받은 '오늘 점검 완료' 현장을 앱의 직접 완료(manual/)로 기록하고 특이사항 메모(memos/all)를 남긴다.
// 공개 저장소라 실행 기록(로그)에는 현장명·승강기번호·구 단위 주소만 찍는다 (메모 내용·팀원 이름은 찍지 않음).
import admin from "firebase-admin";

admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const db = admin.firestore();

const YM = "202612", DAY = "2026-12-07";
const KEYS = ["중앙"];                                   // 검단중앙빌딩: 이름 그대로는 없어서 검단구·서구의 '중앙'만 다시 찾아본다
// 찾아보기(1차 실행) 결과 이름이 하나로 맞는 현장만 기록한다.
// 으뜸빌딩 2079086, 검단프라자 2033379, 한성빌딩 2121664, 인현빌딩=정보센터 이름 '인현' 2280832 ('차인현건물'은 다른 건물로 봄), 라온하우스3차 A동 2060312·B동 2060313
const APPLY = {
  done: ["2079086", "2033379", "2121664", "2280832", "2060312", "2060313"],
  notes: { "2280832": "12/7 조속기 텐션시브 조정", "2121664": "점검 통보는 문자로 (관리자분 한동안 쉬심, 12/7)" },
};

const cfg = (await db.doc("settings/app").get()).data() || {};
const nos = [...new Set((cfg.nos || []).map(String))];
const customs = (Array.isArray(cfg.customs) ? cfg.customs : []).filter(x => x && x.id && x.name);
const sites = (await db.doc("cache/sites").get()).data()?.sites || {};
const checks = (await db.doc("cache/" + YM).get()).data()?.checks || {};
const manualQ = await db.collection("manual").where("ym", "==", YM).get();
const manual = {}; manualQ.forEach(d => { const x = d.data(); manual[String(x.siteId)] = x; });
const memos = (await db.doc("memos/all").get()).data() || {};
const adminUid = (await db.doc("meta/admin").get()).get("uid");
const me = adminUid ? (await db.doc("members/" + adminUid).get()).data() : null;
console.log("현장", nos.length, "+ 번호 없는 기기", customs.length, "· 정보", Object.keys(sites).length, "· 관리자", me ? "있음" : "없음");

const customName = x => `${String(x.name).trim()}${x.unit ? /^\d+$/.test(String(x.unit).trim()) ? ` ${String(x.unit).trim()}호기` : ` ${String(x.unit).trim()}` : ""}`;
const all = [
  ...nos.map(no => sites[no] ? { ...sites[no], id: no } : { id: no, name: `승강기 ${no}`, addr: "" }),
  ...customs.map(x => ({ id: String(x.id), name: customName(x), addr: String(x.addr || ""), kind: x.kind || "기타", custom: true })),
];
const buld = s => String(s.name || "").replace(/\s*\d+호기$/, "").trim();
const norm = t => String(t).replace(/[\s·•.\-()]/g, "").toLowerCase();
const gu = a => String(a || "").split(/\s+/).slice(0, 2).join(" ");
const bKey = s => `${String(s.addr || "").trim()}|${buld(s)}`;

{
  for (const k of KEYS) {
    const hit = all.filter(s => norm(buld(s)).includes(norm(k)) && /검단구|서구/.test(gu(s.addr)));
    console.log(`\n[${k}] ${hit.length}대`);
    const by = new Map(); hit.forEach(s => { const b = bKey(s); by.set(b, [...(by.get(b) || []), s]); });
    for (const [, list] of by) {
      const s0 = list[0];
      console.log(`  ${buld(s0)} · ${gu(s0.addr)} · ${list.length}대 · 팀 ${s0.team || "-"} · 건물메모 ${memos.b?.[bKey(s0)] ? "있음" : "없음"}`);
      for (const s of list) {
        const c = checks[s.id];
        console.log(`    ${s.id} ${s.name} ${s.kind || ""} 장소:${s.place || "-"}/${s.sect || "-"} 정보센터:${c?.done ? "완료 " + c.date : "없음"} 직접완료:${manual[s.id] ? manual[s.id].date : "없음"} 호기메모:${memos.u?.[s.id]?.note ? "특이사항 있음" : memos.u?.[s.id] ? "있음" : "없음"}`);
      }
    }
  }
}

if (!me) { console.log("관리자를 찾지 못해 멈춥니다"); process.exit(1); }
const ts = admin.firestore.FieldValue.serverTimestamp();
for (const id of APPLY.done) {
  const s = all.find(x => x.id === String(id));
  if (!s) { console.log("목록에 없음", id); continue; }
  if (checks[id]?.done) { console.log("건너뜀(정보센터 기록 있음)", id, s.name); continue; }
  if (manual[id]) { console.log("건너뜀(이미 직접 완료)", id, s.name, manual[id].date); continue; }
  await db.doc(`manual/${YM}_${id}`).set({ ym: YM, siteId: String(id), date: DAY, uid: adminUid, name: me.name || "", at: ts });
  console.log("직접 완료", id, s.name, DAY);
}
for (const [id, add] of Object.entries(APPLY.notes)) {
  const s = all.find(x => x.id === String(id));
  if (!s) { console.log("메모: 목록에 없음", id); continue; }
  const old = memos.u?.[id];
  const was = String(old?.note || "");
  if (was.includes(add)) { console.log("메모 이미 있음", id); continue; }
  const e = { ctrl: String(old?.ctrl || ""), note: was ? `${was}\n${add}` : add, at: Date.now(), by: me.name || "", uid: adminUid };
  if (old) e.prev = { ctrl: String(old.ctrl || ""), note: was, at: old.at || 0, by: old.by || "" };
  await db.doc("memos/all").update(new admin.firestore.FieldPath("u", String(id)), e);   // 앱 memoStore.put 과 같이 그 호기 항목만 통째로
  console.log("메모 남김", id, s.name);
}
