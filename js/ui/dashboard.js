import { el, icon, openModal, closeModal } from './common.js';
import { state, examById, resultsFor } from '../state.js';
import { openTemplateGallery } from './templates.js';
import { renderExams } from './exams.js';

const chevron = (size = 22) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>`;

function goPhotos() {
  /* Quét ảnh có sẵn trong máy: cùng màn Chấm bài, kèm gợi ý chế độ.
     app.js cắt phần sau "?" nên vẫn về route 'scan'. */
  location.hash = '#/scan?mode=photos';
}

function openInfo(ctx) {
  const exam = examById(state.activeExamId);
  const saved = exam ? resultsFor(exam.id).length : 0;

  const row = (iconName, label, hint, action) =>
    el(
      'button',
      { type: 'button', class: 'dash-sheet-row', onclick: action },
      el('span', { class: 'dash-sheet-ico', html: icon(iconName, 20) }),
      el(
        'span',
        { class: 'dash-sheet-text' },
        el('strong', { text: label }),
        hint ? el('small', { text: hint }) : null
      ),
      el('span', { class: 'dash-sheet-chev', html: chevron(20) })
    );

  const body = el(
    'div',
    { class: 'dash-sheet' },
    row('exam', 'Tạo kỳ thi', 'Nhập đáp án từ Excel hoặc bằng tay', () => {
      closeModal();
      ctx.openExamEditor?.();
    }),
    row('print', 'Mẫu phiếu in', 'Xem trước và in phiếu A4 chuẩn bộ đọc', () => {
      closeModal();
      openTemplateGallery(ctx);
    }),
    row('students', 'Danh sách học sinh', 'Quản lý SBD, lớp và tên học sinh', () => {
      closeModal();
      location.hash = '#/students';
    }),
    row('backup', 'Sao lưu & khôi phục', 'Xuất toàn bộ dữ liệu ra tệp ZIP', () => {
      closeModal();
      location.hash = '#/backup';
    }),
    el('p', {
      class: 'dash-about',
      text: exam
        ? `Kỳ thi đang chấm: ${exam.name} · ${saved} bài đã lưu. Dữ liệu chỉ nằm trên thiết bị này.`
        : 'Chưa chọn kỳ thi. Mọi dữ liệu chỉ nằm trên thiết bị này — không máy chủ, không theo dõi.',
    })
  );

  openModal({ title: 'Thông tin & công cụ', subtitle: 'Mẫu phiếu, học sinh, sao lưu', body });
}

function openDashboardMenu(ctx) {
  const exam = examById(state.activeExamId) || state.exams[0];
  const saved = exam ? resultsFor(exam.id).length : 0;

  const row = (iconName, label, hint, action) =>
    el(
      'button',
      { type: 'button', class: 'dash-row', onclick: () => { closeModal(); action(); } },
      el('span', { class: 'dash-ico', html: icon(iconName, 24) }),
      el(
        'span',
        { class: 'dash-label' },
        label,
        hint ? el('small', { class: 'dash-sub', text: hint }) : null
      ),
      el('span', { class: 'dash-chev', html: chevron(22) })
    );

  const body =
    el(
      'section',
      { class: 'dash-home' },
      el(
        'header',
        { class: 'dash-head' },
        el('h1', { text: 'KIM Grade' }),
        el('p', {
          text: exam
            ? `${exam.name} · ${saved} bài đã lưu`
            : 'Không đăng nhập · dữ liệu chỉ nằm trên máy này',
        }),
        window.CPNative ? null : el('a', {
          class: 'btn btn-primary',
          href: 'https://github.com/KimKenPkl/kim-grade-app/releases/download/v1.2.0/kim-grade-1.2.apk',
          text: 'Tải app Android (.apk)',
        })
      ),
      el(
        'div',
        { class: 'dash-list' },
        row('check', 'Chấm bài', 'Chụp phiếu bằng camera rồi kiểm tra và lưu điểm', () => ctx.go('scan')),
        row('camera', 'Quét ảnh', 'Đọc ảnh phiếu có sẵn trong máy', goPhotos),
        row('results', 'Xem lại', `${saved} bài đã lưu — sửa, xuất CSV`, () => ctx.go('results')),
        row('stats', 'Thống kê', 'Phổ điểm, trung bình, phân tích từng câu', () => ctx.go('stats')),
        row('info', 'Thông tin', 'Phiếu in, học sinh, sao lưu dữ liệu', () => openInfo(ctx))
      ),
      el('p', { class: 'dash-foot', text: 'copyright@kimkenpkl' })
    );
  openModal({ title: 'Menu', body });
}

export function renderDashboard(root, ctx) {
  renderExams(root, ctx, el('button', {
    type: 'button', class: 'kg-menu', 'aria-label': 'Menu',
    html: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>',
    onclick: () => openDashboardMenu(ctx),
  }));
}
