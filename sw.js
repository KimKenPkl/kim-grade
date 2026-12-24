/* KIM Grade — service worker.
 *
 * Mục đích: đủ điều kiện "Cài đặt ứng dụng" trên Android và mở được khi mất mạng.
 * Chiến lược: network-first cho mọi GET cùng nguồn — có mạng thì luôn lấy bản mới
 * (không bao giờ kẹt bản cũ), mất mạng mới dùng bản đã lưu.
 */

const CACHE_PREFIX = `kim-grade:${new URL(self.registration.scope).pathname}:`;
const VERSION = `${CACHE_PREFIX}v24`;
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
  './js/tnmaker-catalog.js',
  './js/tnmaker-print.js',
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
  './js/vault-pdf.js',
  './js/drive.js',
  './js/sync.js',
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
  // BEGIN TNMAKER ASSETS (generated)
  './assets/tnmaker/TN_2025_4MD.png',
  './assets/tnmaker/TN_2025_4MD.pdf',
  './assets/tnmaker/TN_2025_4MD.svg',
  './assets/tnmaker/TN_2025_Official.png',
  './assets/tnmaker/TN_2025_Official.pdf',
  './assets/tnmaker/TN_2025_Official.svg',
  './assets/tnmaker/TN_2025_3MD.png',
  './assets/tnmaker/TN_2025_3MD.pdf',
  './assets/tnmaker/TN_2025_3MD.svg',
  './assets/tnmaker/TN_Horizontal_2025.png',
  './assets/tnmaker/TN_Horizontal_2025.pdf',
  './assets/tnmaker/TN_Horizontal_2025.svg',
  './assets/tnmaker/TN_Horizontal_2025_4MD.png',
  './assets/tnmaker/TN_Horizontal_2025_4MD.pdf',
  './assets/tnmaker/TN_Horizontal_2025_4MD.svg',
  './assets/tnmaker/QM_2025_40_16_12.png',
  './assets/tnmaker/QM_2025_40_16_12.pdf',
  './assets/tnmaker/QM_2025_40_16_12.svg',
  './assets/tnmaker/QM_2025_4MD.png',
  './assets/tnmaker/QM_2025_4MD.pdf',
  './assets/tnmaker/QM_2025_4MD.svg',
  './assets/tnmaker/UNT_30_8_10.png',
  './assets/tnmaker/UNT_30_8_10.pdf',
  './assets/tnmaker/UNT_30_8_10.svg',
  './assets/tnmaker/UNT_40_8_6.png',
  './assets/tnmaker/UNT_40_8_6.pdf',
  './assets/tnmaker/UNT_40_8_6.svg',
  './assets/tnmaker/TN_20.png',
  './assets/tnmaker/TN_20.pdf',
  './assets/tnmaker/TN_20.svg',
  './assets/tnmaker/TN_40.png',
  './assets/tnmaker/TN_40.pdf',
  './assets/tnmaker/TN_40.svg',
  './assets/tnmaker/TN_50.png',
  './assets/tnmaker/TN_50.pdf',
  './assets/tnmaker/TN_50.svg',
  './assets/tnmaker/TN_60.png',
  './assets/tnmaker/TN_60.pdf',
  './assets/tnmaker/TN_60.svg',
  './assets/tnmaker/TN_100.png',
  './assets/tnmaker/TN_100.pdf',
  './assets/tnmaker/TN_100.svg',
  './assets/tnmaker/TN_120.png',
  './assets/tnmaker/TN_120.pdf',
  './assets/tnmaker/TN_120.svg',
  './assets/tnmaker/TN_20_4MD.png',
  './assets/tnmaker/TN_20_4MD.pdf',
  './assets/tnmaker/TN_20_4MD.svg',
  './assets/tnmaker/TN_40_4MD.png',
  './assets/tnmaker/TN_40_4MD.pdf',
  './assets/tnmaker/TN_40_4MD.svg',
  './assets/tnmaker/TN_50_4MD.png',
  './assets/tnmaker/TN_50_4MD.pdf',
  './assets/tnmaker/TN_50_4MD.svg',
  './assets/tnmaker/TN_60_4MD.png',
  './assets/tnmaker/TN_60_4MD.pdf',
  './assets/tnmaker/TN_60_4MD.svg',
  './assets/tnmaker/TN_100_4MD.png',
  './assets/tnmaker/TN_100_4MD.pdf',
  './assets/tnmaker/TN_100_4MD.svg',
  './assets/tnmaker/TN_120_4MD.png',
  './assets/tnmaker/TN_120_4MD.pdf',
  './assets/tnmaker/TN_120_4MD.svg',
  './assets/tnmaker/TN_20_5DA.png',
  './assets/tnmaker/TN_20_5DA.pdf',
  './assets/tnmaker/TN_20_5DA.svg',
  './assets/tnmaker/TN_40_5DA.png',
  './assets/tnmaker/TN_40_5DA.pdf',
  './assets/tnmaker/TN_40_5DA.svg',
  './assets/tnmaker/TN_60_5DA.png',
  './assets/tnmaker/TN_60_5DA.pdf',
  './assets/tnmaker/TN_60_5DA.svg',
  './assets/tnmaker/TN_100_5DA.png',
  './assets/tnmaker/TN_100_5DA.pdf',
  './assets/tnmaker/TN_100_5DA.svg',
  './assets/tnmaker/TN_20_4MD_5DA.png',
  './assets/tnmaker/TN_20_4MD_5DA.pdf',
  './assets/tnmaker/TN_20_4MD_5DA.svg',
  './assets/tnmaker/TN_40_4MD_5DA.png',
  './assets/tnmaker/TN_40_4MD_5DA.pdf',
  './assets/tnmaker/TN_40_4MD_5DA.svg',
  './assets/tnmaker/TN_60_4MD_5DA.png',
  './assets/tnmaker/TN_60_4MD_5DA.pdf',
  './assets/tnmaker/TN_60_4MD_5DA.svg',
  './assets/tnmaker/TN_100_4MD_5DA.png',
  './assets/tnmaker/TN_100_4MD_5DA.pdf',
  './assets/tnmaker/TN_100_4MD_5DA.svg',
  './assets/tnmaker/TN_Horizontal.png',
  './assets/tnmaker/TN_Horizontal.pdf',
  './assets/tnmaker/TN_Horizontal.svg',
  './assets/tnmaker/TN_Horizontal_4MD.png',
  './assets/tnmaker/TN_Horizontal_4MD.pdf',
  './assets/tnmaker/TN_Horizontal_4MD.svg',
  './assets/tnmaker/HSG_PhuTho_4MD.png',
  './assets/tnmaker/HSG_PhuTho_4MD.pdf',
  './assets/tnmaker/HSG_PhuTho_4MD.svg',
  // END TNMAKER ASSETS
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      // Từng tệp một: một tệp lỗi không làm hỏng cả lần cài.
      // The complete artwork library is larger than the shell. Bound concurrent
      // downloads so first install does not compete with every preview request.
      for (let start = 0; start < SHELL.length; start += 4) {
        await Promise.all(SHELL.slice(start, start + 4).map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => {
            /* từng tệp lỗi sẽ được lưu lại khi người dùng mở với mạng */
          })
        ));
      }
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
