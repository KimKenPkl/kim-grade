/* KIM Grade — service worker.
 *
 * Mục đích: đủ điều kiện "Cài đặt ứng dụng" trên Android và mở được khi mất mạng.
 * Chiến lược: network-first cho mọi GET cùng nguồn — có mạng thì luôn lấy bản mới
 * (không bao giờ kẹt bản cũ), mất mạng mới dùng bản đã lưu.
 */

const CACHE_PREFIX = `kim-grade:${new URL(self.registration.scope).pathname}:`;
const VERSION = `${CACHE_PREFIX}v17`;
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './assets/phieu-goc-bgddt-2025.pdf',
  './assets/phieu-goc-bgddt-2025.png',
  './assets/README.md',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-48.png',
  './js/app.js',
  './js/device.js',
  './js/layout.js',
  './js/tnmaker-geometry.js',
  './js/omr.js',
  './js/docscan.js',
  './js/grader.js',
  './js/qr.js',
  './js/ai-report.js',
  './js/muse-client.js',
  './js/item-analysis.js',
  './js/vendor/jsQR.js',
  './js/vendor/jsQR.LICENSE',
  './js/vendor/qrcode.js',
  './js/vendor/qrcode.LICENSE',
  './js/state.js',
  './js/store.js',
  './js/zip.js',
  './js/xlsx.js',
  './js/key-import.js',
  './js/student-import.js',
  './js/student-progress.js',
  './js/csv.js',
  './js/backup.js',
  './js/raster.js',
  './js/render-svg.js',
  './js/ui/common.js',
  './js/ui/dashboard.js',
  './js/ui/exams.js',
  './js/ui/scan.js',
  './js/ui/qr-tools.js',
  './js/ui/live-camera.js',
  './js/ui/results.js',
  './js/ui/stats.js',
  './js/ui/muse-panel.js',
  './js/ui/students.js',
  './js/ui/backup.js',
  './js/ui/answer-form.js',
  './js/ui/templates.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      // Từng tệp một: một tệp lỗi không làm hỏng cả lần cài.
      await Promise.all(
        SHELL.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {
            /* bỏ qua tệp không tải được */
          })
        )
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== VERSION).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(VERSION);
      try {
        const fresh = await fetch(req, { cache: 'no-cache' });
        if (fresh && fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
        return fresh;
      } catch {
        const hit = await cache.match(req, { ignoreSearch: true });
        if (hit) return hit;
        if (req.mode === 'navigate') {
          const shell = await cache.match('./index.html');
          if (shell) return shell;
        }
        return new Response('Không có mạng và chưa lưu bản này.', {
          status: 503,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
        });
      }
    })()
  );
});
