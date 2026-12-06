// 앱 화면을 캐시해 두어 오프라인에서도 열리게 한다. API 응답은 캐시하지 않는다.
const CACHE = "elv-app-v7";
const ASSETS = ["./", "index.html", "manifest.webmanifest", "icon.svg", "team.js", "firebase-config.js", "cert/"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))));
self.addEventListener("activate", e => e.waitUntil(
  // 이 앱 캐시만 정리 (같은 주소의 WBVF·ACD 도구 오프라인 저장본은 건드리지 않음)
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("elv-app-") && k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;            // API 호출은 그대로 통과
  // 새 버전이 바로 보이게: 브라우저 HTTP 캐시(깃허브 페이지 10분)를 건너뛰고 서버에 확인한다. 오프라인이면 저장본.
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});

// 검사 접수 알림 (Firebase 클라우드 메시징 웹 푸시)
self.addEventListener("push", e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (_) { d = { notification: { body: e.data && e.data.text() } }; }
  const n = d.notification || d.data || {};
  const data = d.data || {};
  e.waitUntil(self.registration.showNotification(n.title || "검사 일정 알림", {
    body: n.body || "", icon: "icon.svg", badge: "icon.svg", tag: data.tag || undefined, data: { url: data.url || "./?tab=insp" }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    const w = ws.find(c => c.url.startsWith(self.registration.scope));
    return w ? (w.navigate(url).catch(() => {}), w.focus()) : clients.openWindow(url);
  }));
});
