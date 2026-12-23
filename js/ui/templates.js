import { el, field, openModal, closeModal, toast } from './common.js';
import { BGD_2025_PDF, BGD_2025_PREVIEW, SHEET_KINDS, customKind, sheetMeta, TNMAKER_SOURCE } from '../layout.js';
import { sheetSVG, printSheets } from '../render-svg.js';

// Thư viện in theo đúng thứ tự khai báo trong SHEET_KINDS (bgd-2025 đầu tiên),
// thêm các mẫu mới mà không phải sửa danh sách ở đây.
const ORDER = Object.keys(SHEET_KINDS);
export function openTNMakerPrint(kind) {
  const meta = sheetMeta(kind);
  openModal({
    title: 'In mẫu gốc TNMaker',
    body: el('div', { class: 'form-grid' },
      el('p', { text: 'Mở đúng mẫu ở TNMaker, tải PDF và in ở kích thước thực. Không đổi vị trí mốc, mã đề, SBD hoặc ô tô.' }),
      el('a', { class: 'btn btn-primary', href: meta.sourceUrl, target: '_blank',
        rel: 'noopener noreferrer', text: 'Mở mẫu gốc TNMaker ↗' })),
  });
}

export function openSheetCustomizer(exam) {
  if (sheetMeta(exam.sheetKind)?.sourceUrl) return openTNMakerPrint(exam.sheetKind);
  const title = el('input', { value: exam.name || '', maxlength: 75 });
  const subtitle = el('input', { value: exam.className || '', maxlength: 75 });
  const copies = el('input', { type: 'number', min: 1, max: 300, value: 1 });
  const preview = el('div', { class: 'tpl-thumb' });
  const headerLines = () => [title.value, subtitle.value].map((line) => line.trim());
  const refresh = () => {
    preview.innerHTML = sheetSVG(exam.sheetKind, { headerLines: headerLines(), showFooter: false });
  };
  for (const input of [title, subtitle]) input.addEventListener('input', refresh);
  refresh();
  openModal({
    native: true, wide: true, title: 'Chỉnh và in phiếu tô',
    body: el('div', { class: 'form-grid cols-2' },
      el('div', { class: 'form-grid' }, field('Dòng đầu phiếu', title), field('Dòng phụ', subtitle), field('Số bản in', copies),
        el('p', { class: 'muted', text: 'Không thay đổi vị trí ô tô và mốc định vị. In A4 ở kích thước thực (100%).' })), preview),
    footer: el('button', { type: 'button', class: 'btn btn-primary', text: 'In A4 / Lưu PDF', onclick: () => {
      if (!copies.reportValidity()) return;
      try { printSheets(exam, { copies: copies.valueAsNumber, headerLines: headerLines() }); }
      catch (error) { toast(error.message, 'err'); }
    } }),
  });
}

/**
 * Thư viện mẫu phiếu: xem trước đúng như bản in, in thử, hoặc tạo kỳ thi mới.
 * Ảnh xem trước dựng từ chính layout dùng cho bộ đọc — không có chuyện
 * "bản in khác bản đọc".
 */
export function openTemplateGallery(ctx) {
  const grid = el('div', { class: 'tpl-grid' });

  for (const kind of ORDER) {
    const meta = SHEET_KINDS[kind];
    const source = TNMAKER_SOURCE[kind];
    const card = el(
      'div',
      { class: 'tpl-card' },
      kind === 'bgd-2025'
        ? el('div', { class: 'tpl-thumb' }, el('img', { src: BGD_2025_PREVIEW, alt: 'Mặt trước phiếu gốc Bộ GDĐT' }))
        : el('div', { class: 'tpl-thumb', html: sheetSVG(kind, { showFooter: false }) }),
      el('div', { class: 'tpl-name', text: meta.label }),
      el('div', { class: 'tpl-desc', text: meta.hint }),
      meta.sourceUrl && el('p', { class: 'muted small', text: 'Ảnh trên chỉ là sơ đồ ô tô. Mở mẫu gốc TNMaker để xem và in đúng thiết kế.' }),
      source && el('p', { class: 'muted small', text: 'Ảnh trên là bản KIM Grade. Để quét phiếu in từ TNMaker, chọn loại phiếu có nhãn TNMaker.' }),
      el(
        'div',
        { class: 'tpl-actions' },
        kind === 'bgd-2025' ? el('a', {
          class: 'btn btn-sm', href: BGD_2025_PDF, target: '_blank', rel: 'noopener noreferrer', text: 'Mở PDF gốc',
        }) : meta.sourceUrl ? el('button', {
          type: 'button', class: 'btn btn-sm', text: 'In mẫu TNMaker',
          onclick: () => openTNMakerPrint(kind),
        }) : el('button', {
          type: 'button',
          class: 'btn btn-sm',
          text: source ? 'In bản KIM Grade' : 'Chỉnh và in phiếu',
          onclick: () => openSheetCustomizer({ sheetKind: kind }),
        }),
        source && el('a', {
          class: 'btn btn-sm',
          href: `https://sua-phieu.tnmaker.net/?mau=${source}`,
          target: '_blank', rel: 'noopener noreferrer',
          text: 'Mở mẫu gốc TNMaker ↗',
          'aria-label': `Mở mẫu gốc TNMaker: ${meta.label}`,
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-sm btn-primary',
          text: 'Tạo kỳ thi',
          onclick: () => {
            closeModal();
            ctx.openExamEditor?.(null, kind);
          },
        })
      )
    );
    grid.append(card);
  }

  grid.append(el('div', { class: 'tpl-card' },
    el('div', { class: 'tpl-thumb', html: sheetSVG(customKind({ part1: 50, part2: 4, part3: 6 }), { showFooter: false }) }),
    el('div', { class: 'tpl-name', text: 'Phiếu tuỳ chỉnh' }),
    el('div', { class: 'tpl-desc', text: 'Tự chọn số câu từng phần cho đề ôn tập dài, 4 hoặc 5 đáp án, mã đề 3 hoặc 4 số.' }),
    el('div', { class: 'tpl-actions' }, el('button', {
      type: 'button',
      class: 'btn btn-sm btn-primary',
      text: 'Chọn số câu',
      onclick: () => {
        closeModal();
        ctx.openExamEditor?.(null, 'custom');
      },
    }))));

  const body = el(
    'div',
    {},
    el('p', {
      class: 'muted tpl-lead',
      text: 'In đúng 100%, khổ A4 dọc, không chọn “Fit to page”. Bốn ô đen ở bốn góc là mốc căn chỉnh cho bộ đọc.',
    }),
    grid,
    el('p', {
      class: 'muted small',
      text: 'Chọn đúng loại phiếu khi tạo bài. Phiếu gốc Bộ GDĐT và các mẫu KIM Grade dùng bố cục khác nhau.',
    })
  );

  openModal({
    title: 'Mẫu phiếu',
    subtitle: 'Xem trước rồi in — bản in và bộ đọc dùng chung một layout',
    wide: true,
    body,
  });
}
