// 기록 화면을 이 폰에 저장해 두어 기계실처럼 인터넷이 안 되는 곳에서도 열리게 함 (WBVF와 같은 방식)
// 인터넷이 되면 항상 새 버전을 먼저 받음. WBVF에서 빌려 쓰는 파일(../wbvf/js/)도 함께 저장
const CACHE = "acd-log-v1";
const ASSETS = [
  "./", "index.html", "manifest.webmanifest", "icon.svg",
  "js/app.js", "js/serial.js", "js/capture.js", "js/fake.js",
  "../wbvf/js/ftdi.js", "../wbvf/js/record.js",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("acd-log-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(fetch(req, { cache: "no-cache" }).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return r;
  }).catch(() => caches.match(req, { ignoreSearch: true })));
});
