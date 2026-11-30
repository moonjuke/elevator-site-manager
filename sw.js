// 앱 화면을 캐시해 두어 오프라인에서도 열리게 한다. API 응답은 캐시하지 않는다.
const CACHE = "elv-app-v2";
const ASSETS = ["./", "index.html", "manifest.webmanifest", "icon.svg", "team.js", "firebase-config.js"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS))));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;            // API 호출은 그대로 통과
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});
