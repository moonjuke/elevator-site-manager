// 임시: cache/elvschedule 의 지역별 건수와 소재지 일치 건수만 찍는다 (로그인 없음, 내용은 찍지 않음)
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
const x = (await admin.firestore().doc("cache/elvschedule").get()).data() || {};
const items = x.items || [], by = {};
for (const it of items) { const o = by[it.rg] ||= { n: 0, addr: 0, bucheon: 0, gimpo: 0, incheon: 0, gu: {} };
  o.n++; if (it.addr.includes(it.rg)) o.addr++; if (it.addr.includes("부천")) o.bucheon++; if (it.addr.includes("김포")) o.gimpo++; if (it.addr.includes("인천")) o.incheon++;
  const g = (it.addr.match(/부천시\s*(\S+구)/) || [])[1]; if (g) o.gu[g] = (o.gu[g] || 0) + 1; }
console.log("at", x.at?.toDate?.().toISOString(), "| regions", JSON.stringify(x.regions), "| counts", JSON.stringify(x.counts), "| total", items.length, "| mine", x.mine);
console.log(JSON.stringify(by));
