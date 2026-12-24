/**
 * KIM Grade — khung ứng dụng: nạp dữ liệu, điều hướng bằng hash, dựng vỏ.
 * Không đăng nhập, không gọi mạng. Mọi thứ chạy trong trình duyệt.
 */

import { initState, state, subscribe, examById, setActiveExam } from './state.js';
import { initSync, getSyncStatus, subscribeSyncStatus } from './sync.js';
import { el, icon, toast, openModal, closeModal } from './ui/common.js';

import { renderDashboard } from './ui/dashboard.js';
import { renderExams, openExamEditor } from './ui/exams.js';
import { renderScan } from './ui/scan.js';
import { renderResults } from './ui/results.js';
import { renderStats } from './ui/stats.js';
import { renderStudents } from './ui/students.js';
import { renderBackup } from './ui/backup.js';

const ROUTES = [
  { id: 'dashboard', label: 'Bắt đầu', icon: 'dashboard', render: renderDashboard },
  { id: 'exams', label: 'Kiểm tra', icon: 'exam', render: renderExams },
  { id: 'scan', label: 'Chấm bài', icon: 'scan', render: renderScan },
  { id: 'results', label: 'Bảng điểm', icon: 'results', render: renderResults },
  { id: 'stats', label: 'Thống kê', icon: 'stats', render: renderStats },
  { id: 'students', label: 'Học sinh', icon: 'students', render: renderStudents },
  { id: 'backup', label: 'Sao lưu', icon: 'backup', render: renderBackup },
];

const ROUTE_MAP = new Map(ROUTES.map((r) => [r.id, r]));
const DEFAULT_ROUTE = 'dashboard';
const ANDROID_APK = 'https://github.com/KimKenPkl/kim-grade-app/releases/download/v1.11.0/kim-grade-1.11.apk';

function androidDownload(label) {
  return window.CPNative ? null : el('a', {
    class: 'btn btn-sm',
    href: ANDROID_APK,
    'aria-label': `${label} — KIM Grade (.apk)`,
    text: label,
  });
}

let viewHost = null;
let navHost = null;
let currentRoute = null;
let unsubscribe = null;
let appSubtitle = null;
let installBtn = null;
let installEvent = null;

function isStandalone() {
  return (
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true
  );
}

function syncInstallButton() {
  if (installBtn) installBtn.hidden = isStandalone();
}

function installHelpModal() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const steps = isIOS
    ? [
        'Mở trang này bằng Safari (không phải trình duyệt trong app Zalo/Facebook).',
        'Bấm nút Chia sẻ ở thanh dưới (ô vuông có mũi tên lên).',
        'Chọn “Thêm vào MH chính” rồi bấm “Thêm”.',
      ]
    : [
        'Mở menu ba chấm của Chrome ở góc trên bên phải.',
        'Chọn “Cài đặt ứng dụng” hoặc “Thêm vào MH chính”.',
        'Bấm “Cài đặt”. Biểu tượng KIM Grade sẽ nằm cùng các app khác.',
      ];
  const body = el(
    'div',
    { class: 'install-help' },
    el('p', { text: 'Sau khi cài, app mở toàn màn hình, có icon riêng và vẫn không cần đăng nhập.' }),
    el('ol', {}, ...steps.map((s) => el('li', { text: s })))
  );
  openModal({
    title: 'Cài KIM Grade lên điện thoại',
    subtitle: isIOS ? 'iPhone / iPad' : 'Android / máy tính',
    body,
    footer: el('button', { type: 'button', class: 'btn btn-primary', text: 'Đã hiểu', onclick: () => closeModal() }),
  });
}

function promptInstall() {
  if (installEvent) {
    installEvent.prompt();
    installEvent.userChoice
      ?.then(({ outcome }) => {
        if (outcome === 'accepted') installEvent = null;
        syncInstallButton();
      })
      .catch(() => {});
    return;
  }
  installHelpModal();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  navigator.serviceWorker
    .register('./sw.js')
    .then(() => {
      let hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController) toast('Đã có bản mới — tải lại trang để dùng.', 'ok', 6000);
        hadController = true;
      });
    })
    .catch(() => {
      /* không có service worker vẫn dùng bình thường */
    });
}

function parseHash() {
  const raw = String(location.hash || '').replace(/^#\/?/, '').split('?')[0].trim();
  return ROUTE_MAP.has(raw) ? raw : DEFAULT_ROUTE;
}

function ctxFor(routeId) {
  return {
    go(name) {
      if (!ROUTE_MAP.has(name)) return;
      if (parseHash() === name) {
        render(name, { force: true });
      } else {
        location.hash = `#/${name}`;
      }
    },
    refresh() {
      render(parseHash(), { force: true });
    },
    openExamEditor(examId = null, sheetKind) {
      openExamEditor(examId, () => render(parseHash(), { force: true }), sheetKind);
    },
    route: routeId,
  };
}

function render(routeId, { force = false } = {}) {
  if (!viewHost) return;
  const route = ROUTE_MAP.get(routeId) || ROUTE_MAP.get(DEFAULT_ROUTE);
  if (!force && currentRoute === route.id) return;
  currentRoute = route.id;

  document.title = `${route.label} · KIM Grade`;
  if (appSubtitle) appSubtitle.textContent = route.label;
  for (const btn of navHost.querySelectorAll('[data-route]')) {
    const on = btn.dataset.route === route.id;
    btn.classList.toggle('active', on);
    if (on) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }

  viewHost.replaceChildren();
  const wrap = el('div', { class: 'view' });
  viewHost.append(wrap);
  try {
    route.render(wrap, ctxFor(route.id));
  } catch (err) {
    console.error(err);
    wrap.append(
      el(
        'section',
        { class: 'card' },
        el('h2', { text: 'Màn hình này gặp lỗi' }),
        el('p', { class: 'muted', text: err?.message || String(err) }),
        el('button', {
          type: 'button',
          class: 'btn btn-primary',
          text: 'Tải lại ứng dụng',
          onclick: () => location.reload(),
        })
      )
    );
  }
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

function buildShell(root) {
  const brand = el('a', { class: 'brand', href: '#/dashboard', 'aria-label': 'KIM Grade — về trang đầu' });
  brand.append(
    el('span', { class: 'brand-mark', html: icon('scan', 20) }),
    el('span', { class: 'brand-text' }, el('strong', { text: 'KIM Grade' }), el('small', { text: 'Chấm trắc nghiệm' }))
  );

  navHost = el('nav', { class: 'nav', 'aria-label': 'Điều hướng chính' });
  for (const r of ROUTES) {
    if (!['dashboard', 'exams', 'scan', 'results'].includes(r.id)) continue;
    navHost.append(
      el(
        'a',
        {
          class: 'nav-item',
          href: `#/${r.id}`,
          dataset: { route: r.id },
          'aria-label': r.label,
        },
        el('span', { class: 'nav-icon', html: icon(r.icon, 19) }),
        el('span', { class: 'nav-label', text: r.label })
      )
    );
  }

  const sidebar = el('aside', { class: 'sidebar' }, brand, navHost);
  const foot = el('div', { class: 'sidebar-foot' });
  const examChip = el('div', { class: 'active-exam', 'aria-live': 'polite' });
  const syncChip = el('a', { class: 'sync-chip', href: '#/backup', hidden: true, 'aria-live': 'polite' });
  const paintSyncChip = () => {
    if (!syncChip.isConnected) return;
    const s = getSyncStatus();
    if (!s.connected && !s.pending) {
      syncChip.hidden = true;
      return;
    }
    let label = 'Đã đồng bộ';
    let tone = 'ok';
    if (s.conflicts.length) {
      label = `Xung đột đồng bộ (${s.conflicts.length})`;
      tone = 'warn';
    } else if (!s.online) {
      label = s.pending ? `Chờ đồng bộ (${s.pending}) · ngoại tuyến` : 'Ngoại tuyến';
      tone = 'warn';
    } else if (s.pending > 0) {
      label = `Chờ đồng bộ (${s.pending})`;
      tone = 'warn';
    } else if (s.connected && !s.live) {
      label = 'Cần kết nối lại Drive';
      tone = 'warn';
    } else if (!s.connected) {
      label = `Chờ đồng bộ (${s.pending}) · chưa kết nối Drive`;
      tone = 'warn';
    } else if (s.state === 'syncing') {
      label = 'Đang đồng bộ…';
      tone = '';
    }
    syncChip.hidden = false;
    syncChip.dataset.tone = tone;
    syncChip.textContent = `${s.connected ? 'Google Drive · ' : ''}${label}`;
    syncChip.title = s.message || label;
  };
  subscribeSyncStatus(paintSyncChip);
  paintSyncChip();
  const desktopDownload = androidDownload('Tải APK Android');
  if (desktopDownload) foot.append(desktopDownload);
  foot.append(examChip, syncChip, el('p', { class: 'side-note', text: 'Không tài khoản bắt buộc · dữ liệu trong máy' }));
  sidebar.append(foot);

  const topbar = el('header', { class: 'topbar' });
  appSubtitle = el('small', { class: 'app-sub', text: 'Tổng quan' });
  const topBrand = el(
    'a',
    { class: 'brand brand-mobile', href: '#/dashboard' },
    el('span', { class: 'app-logo', html: icon('scan', 21) }),
    el('span', { class: 'app-title' }, el('strong', { text: 'KIM Grade' }), appSubtitle)
  );
  installBtn = el('button', {
    type: 'button',
    class: 'icon-btn install-btn',
    title: 'Cài KIM Grade lên thiết bị',
    html: '<span>Cài app</span>',
    onclick: promptInstall,
  });
  const topActions = el('div', { class: 'topbar-actions' });
  const mobileDownload = androidDownload('Tải APK');
  if (mobileDownload) topActions.append(mobileDownload);
  topActions.append(installBtn);
  topbar.append(topBrand, topActions);
  syncInstallButton();

  viewHost = el('main', { id: 'view', class: 'content', tabindex: '-1' });

  const note = el('footer', { class: 'app-foot' });
  note.append(
    el('span', { text: 'copyright@kimkenpkl' }),
    el('span', { class: 'app-foot-sep', text: '·' }),
    el('a', { href: '#/backup', text: 'Sao lưu dữ liệu' })
  );

  root.append(el('div', { class: 'app' }, sidebar, el('div', { class: 'main' }, topbar, viewHost, note)));

  function refreshExamChip() {
    const exam = examById(state.activeExamId);
    examChip.replaceChildren();
    if (!exam) {
      examChip.append(el('span', { class: 'muted small', text: 'Chưa chọn kỳ thi' }));
      return;
    }
    examChip.append(el('span', { class: 'active-exam-label', text: 'Đang chấm' }), el('strong', { text: exam.name }));
  }
  refreshExamChip();
  subscribe(refreshExamChip);
}

function boot() {
  const root = document.getElementById('app');
  if (!root) return;

  root.replaceChildren(el('div', { class: 'boot' }, el('div', { class: 'boot-spinner' }), el('p', { text: 'Đang mở dữ liệu trên máy…' })));

  initState()
    .then(() => {
      root.replaceChildren();
      buildShell(root);
      currentRoute = null;
      render(parseHash(), { force: true });
      if (!location.hash) location.replace('#/dashboard');

      window.addEventListener('hashchange', () => render(parseHash()));
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') render(parseHash(), { force: true });
      });

      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        installEvent = e;
        syncInstallButton();
      });
      window.addEventListener('appinstalled', () => {
        installEvent = null;
        syncInstallButton();
        toast('Đã cài KIM Grade lên thiết bị', 'ok');
      });
      syncInstallButton();
      registerServiceWorker();
      initSync();
    })
    .catch((err) => {
      console.error(err);
      root.replaceChildren(
        el(
          'div',
          { class: 'boot boot-error' },
          el('h1', { text: 'Không mở được dữ liệu' }),
          el('p', { text: 'Trình duyệt có thể đang chặn IndexedDB (chế độ riêng tư của một số trình duyệt). Hãy mở bằng cửa sổ thường.' }),
          el('pre', { class: 'error-text', text: err?.message || String(err) }),
          el('button', { type: 'button', class: 'btn btn-primary', text: 'Thử lại', onclick: () => location.reload() })
        )
      );
    });

  window.addEventListener('error', (e) => {
    if (e?.error?.message) toast(`Lỗi: ${e.error.message}`, 'err', 5000);
  });
  window.addEventListener('unhandledrejection', (e) => {
    const msg = e?.reason?.message || String(e?.reason || '');
    if (msg) toast(`Lỗi: ${msg}`, 'err', 5000);
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();

export { render, parseHash };
