/* 앱 화면을 휴대폰에 보관해 신호가 약해도 열리게 한다. */
var C = 'imjang-v34';
var OCR = 'imjang-ocr-1';   /* 사진 글자 읽는 파일(8MB 남짓). 처음 쓸 때 한 번만 받아 둔다. */
var SHELL = ['./', 'index.html', 'app.js?v=34', 'danji.js?v=34', 'telscan.js?v=34', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'leaflet/leaflet.css', 'leaflet/leaflet.js'];
self.addEventListener('install', function (e) {
  /* 하나가 실패해도 나머지는 보관한다. */
  e.waitUntil(caches.open(C).then(function (c) {
    return Promise.all(SHELL.map(function (u) { return c.add(u).catch(function () {}); }));
  }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== C && k !== OCR; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.hostname === 'tile.openstreetmap.org') return;
  if (/\/imjang\/ocr\//.test(u.pathname)) {
    e.respondWith(caches.open(OCR).then(function (c) {
      return c.match(e.request).then(function (h) { return h || fetch(e.request).then(function (r) { if (r && r.ok) c.put(e.request, r.clone()); return r; }); });
    }));
    return;
  }
  /* 새 판이 있으면 받고, 연결이 안 되면 보관본을 쓴다. */
  e.respondWith(fetch(e.request).then(function (r) {
    if (r && r.ok) { var copy = r.clone(); caches.open(C).then(function (c) { c.put(e.request, copy); }); }
    return r;
  }).catch(function () { return caches.match(e.request, { ignoreSearch: true }); }));
});
