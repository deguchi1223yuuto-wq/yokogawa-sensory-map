// 横川 感覚マップ：ホーム画面から開いたときの読み込みを速くし、電波が弱くても画面だけは出す
// データ（Supabase）と道路の形（Overpass）はキャッシュしない（道の形はページ側で端末に保存）。中身を変えたら VERSION を上げる
const VERSION = 'ysm-v16';
const SHELL = ['./app.html', './sensory-core.js', './config.js', './manifest.webmanifest', './about.html', './events.json', './route.html', './route-core.js', './map-style.js', './route-classic.html', './stations.json', './survey.html', './survey-core.js', './survey-results.html', './icons/icon-192.png', './icons/icon-512.png'];
const CDN = ['cdn.jsdelivr.net', 'cyberjapandata.gsi.go.jp'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== VERSION + '-cdn' && k !== 'ysm-tiles').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    // 自分のページ：毎回サーバーに新しい版があるか確かめ（no-cache）、つながらないときだけキャッシュ
    e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res; })
      .catch(() => caches.match(req, { ignoreSearch: true })));
    return;
  }
  if (url.hostname === 'cyberjapandata.gsi.go.jp') {
    // 調査の前に先読みした地図（ysm-tiles）があればそれを使う
    e.respondWith(caches.open('ysm-tiles').then(t => t.match(req)).then(hit => hit || cdn(req)));
    return;
  }
  if (CDN.some(h => url.hostname.endsWith(h))) { e.respondWith(cdn(req)); }
});
function cdn(req) {
  {
    // 部品と地図の絵：キャッシュを先に見せ、裏で新しくする（地図の絵は数を絞る）
    return caches.open(VERSION + '-cdn').then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(res => { if (res.ok || res.type === 'opaque') { c.put(req, res.clone()); trim(c, 400); } return res; }).catch(() => hit);
      return hit || net;
    });
  }
}
async function trim(cache, max) {
  const keys = await cache.keys();
  if (keys.length > max) for (const k of keys.slice(0, keys.length - max)) await cache.delete(k);
}
