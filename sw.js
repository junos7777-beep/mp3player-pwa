/* MP3Player PWA Service Worker
 * - 앱 셸(HTML/CSS/JS/매니페스트/아이콘)만 캐시합니다.
 * - YouTube(iframe_api, googlevideo, ytimg 등)와 모든 외부 도메인 요청은
 *   가로채지 않고 네트워크로 그대로 통과시킵니다.
 */
const CACHE_NAME = 'mp3player-shell-v1.0.9';
const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      // 개별 addAll은 하나만 실패해도 전체가 실패하므로 항목별로 넣습니다.
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          try {
            const req = new Request(url, { cache: 'reload' });
            const res = await fetch(req);
            if (res && (res.ok || res.type === 'opaque')) {
              await cache.put(url, res);
            }
          } catch (err) {
            // 오프라인 설치 등에서는 조용히 넘어갑니다.
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('mp3player-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data && event.data.type === 'CLIENT_COUNT') {
    const port = event.ports && event.ports[0];
    event.waitUntil((async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const sourceId = event.source && event.source.id;
      const otherClients = clients.filter((client) => client.id !== sourceId).length;
      if (port) port.postMessage({ otherClients, total: clients.length });
    })());
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }

  // http/https가 아닌 요청(blob:, data:, chrome-extension: 등)은 그대로 통과
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // 외부 도메인(YouTube IFrame API, oEmbed, 썸네일, googlevideo 등)은 네트워크로 그대로 통과
  if (url.origin !== self.location.origin) return;

  // 페이지 이동(navigation) 요청: 네트워크 우선, 실패 시 캐시된 셸로 폴백
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const fresh = await fetch(req);
          const cache = await caches.open(CACHE_NAME);
          cache.put('./index.html', fresh.clone()).catch(() => {});
          return fresh;
        } catch (err) {
          const cache = await caches.open(CACHE_NAME);
          return (
            (await cache.match('./index.html')) ||
            (await cache.match('./')) ||
            new Response('<h1>오프라인</h1>', {
              status: 503,
              headers: { 'Content-Type': 'text/html; charset=utf-8' }
            })
          );
        }
      })()
    );
    return;
  }

  // 앱 코드는 네트워크를 먼저 보고, 오프라인일 때만 캐시를 씁니다. 이전 코드가 남아 수정이 안 먹는 일을 막습니다.
  const isAppCode = req.destination === 'script' || req.destination === 'style' || req.destination === 'document' || /\.(?:js|css|html|webmanifest)$/i.test(url.pathname) || /\/manifest\.json$/i.test(url.pathname);
  if (isAppCode) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        try {
          const fresh = await fetch(req);
          if (fresh && fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
          return fresh;
        } catch (err) {
          return (await cache.match(req, { ignoreSearch: true })) || new Response('', { status: 504, statusText: 'Offline' });
        }
      })()
    );
    return;
  }

  // 아이콘 등 나머지 같은 출처 자산: 캐시 우선 + 백그라운드 갱신
  if (req.destination === 'image' || req.destination === 'font' || req.destination === 'manifest' || /\.(png|jpe?g|svg|webp|ico|json)$/i.test(url.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(req, { ignoreSearch: true });
        const network = fetch(req)
          .then((res) => {
            if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
            return res;
          })
          .catch(() => null);
        if (cached) {
          event.waitUntil(network.then(() => undefined).catch(() => undefined));
          return cached;
        }
        const res = await network;
        return res || new Response('', { status: 504, statusText: 'Offline' });
      })()
    );
  }
  // 그 밖의 같은 출처 요청은 기본 네트워크 처리에 맡깁니다.
});
