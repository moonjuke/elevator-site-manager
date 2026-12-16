// 키패드 화면을 이 폰에 저장해 두어 기계실처럼 인터넷이 안 되는 곳에서도 열리게 함
// 인터넷이 되면 항상 새 버전을 먼저 받음 (깃허브 페이지 10분 캐시를 건너뜀)
const CACHE = "wbvf-web-v12";
const ASSETS = [
  "./", "index.html", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png",
  "js/app.js", "js/lcd.js", "js/history.js", "js/record.js", "js/ftdi.js", "js/sender.js", "js/board.js", "js/errors.js", "js/io.js", "js/probe.js", "js/demo.js", "js/iotest.js", "js/iotest-data.js",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("wbvf-web-") && k !== CACHE).map((k) => caches.delete(k))))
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
