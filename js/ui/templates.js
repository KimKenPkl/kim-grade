import { el, field, openModal, closeModal, toast } from './common.js';
import { BGD_2025_PDF, BGD_2025_PREVIEW, SHEET_KINDS, sheetMeta } from '../layout.js';
import { sheetSVG, printSheets } from '../render-svg.js';
import { TNMAKER_CATALOG, tnmakerTemplate } from '../tnmaker-catalog.js';
import { loadTNMakerSvg, downloadTNMakerPdf, printTNMakerTemplate } from '../tnmaker-print.js';

export function openTNMakerPrint(kindOrId) {
  const template = tnmakerTemplate(kindOrId);
  if (!template) return toast('Không tìm thấy mẫu TNMaker.', 'err');
  const copies = el('input', { type: 'number', min: 1, max: 20, step: 1, value: 1 });
  const status = el('p', { class: 'muted small', role: 'status', text: 'Đang tải bản vector để in…' });
  const preview = el('div', { class: 'tpl-thumb', style: { aspectRatio: `${template.width} / ${template.height}` } },
    el('img', { src: template.preview, alt: template.name, width: 480,
      height: Math.round(480 * template.height / template.width) }));
  let svg;
  const print = el('button', { type: 'button', class: 'btn btn-primary', disabled: true,
    text: 'In đúng mẫu TNMaker', onclick: () => {
      if (!copies.reportValidity()) return;
      try { printTNMakerTemplate(template.id, svg, copies.valueAsNumber); }
      catch (error) { toast(error.message, 'err'); }
    } });
  const pdf = el('button', { type: 'button', class: 'btn', text: 'Tải PDF từ vector gốc', onclick: async () => {
    pdf.disabled = true;
    try { await downloadTNMakerPdf(template.id); }
    catch (error) { toast(error.message, 'err'); }
    finally { pdf.disabled = false; }
  } });
  const load = async () => {
    retry.hidden = true;
    status.textContent = 'Đang tải bản vector để in…';
    try {
      svg = await loadTNMakerSvg(template.id);
      print.disabled = false;
      status.textContent = 'Đã sẵn sàng. Artwork giữ nguyên đường vector, chữ, ô tô và mốc định vị của TNMaker.';
    } catch (error) {
      status.textContent = error.message;
      retry.hidden = false;
    }
  };
  const retry = el('button', { type: 'button', class: 'btn tpl-retry', hidden: true, text: 'Thử tải lại', onclick: load });
  openModal({
    title: 'In mẫu gốc TNMaker', subtitle: template.name, native: true, wide: true, className: 'tpl-dialog',
    body: el('div', { class: 'form-grid cols-2' },
      el('div', { class: 'form-grid' },
        el('p', { text: 'Bản in và PDF lấy từ toàn bộ đường vector TNMaker, không phải sơ đồ KIM Grade tự vẽ. Không sửa vị trí ô tô hoặc mốc định vị.' }),
        field('Số bản in (1–20)', copies),
        el('p', { class: 'muted small', text: 'In ở 100%, không chọn “Fit to page”. Chọn khổ giấy theo mẫu; phiếu ngang giữ đúng chiều ngang. PDF được xuất từ vector, không phải file PDF tải nguyên bản.' }),
        status, retry,
        el('a', { href: template.sourceUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Đối chiếu / chỉnh sửa tại TNMaker ↗' })),
      preview),
    footer: el('div', { class: 'tpl-actions' }, pdf, print),
  });
  void load();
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
        el('p', { class: 'muted', text: 'Phiếu KIM cũ: chỉ dùng lại cho bài đã tạo, không phải mẫu TNMaker. Không thay đổi ô tô và mốc. In A4 ở 100%.' })), preview),
    footer: el('button', { type: 'button', class: 'btn btn-primary', text: 'In A4 / Lưu PDF', onclick: () => {
      if (!copies.reportValidity()) return;
      try { printSheets(exam, { copies: copies.valueAsNumber, headerLines: headerLines() }); }
      catch (error) { toast(error.message, 'err'); }
    } }),
  });
}

/** A single official-artwork library. Geometry never substitutes for artwork. */
export function openTemplateGallery(ctx) {
  const grid = el('div', { class: 'tpl-grid' });
  const create = (kind) => el('button', { type: 'button', class: 'btn btn-sm btn-primary', text: 'Tạo kỳ thi',
    onclick: () => { closeModal(); ctx.openExamEditor?.(null, kind); } });
  grid.append(el('section', { class: 'tpl-card', dataset: { kind: 'bgd-2025' } },
    el('div', { class: 'tpl-thumb' }, el('img', { src: BGD_2025_PREVIEW, width: 480, height: 679, alt: 'Phiếu gốc Bộ GDĐT 2025' })),
    el('div', { class: 'tpl-name', text: 'Phiếu gốc Bộ GDĐT 2025' }),
    el('p', { class: 'tpl-desc', text: 'PDF nguồn Bộ GDĐT được giữ nguyên. Dùng đúng loại “BGD 2025” khi chấm.' }),
    el('div', { class: 'tpl-actions' },
      el('a', { class: 'btn btn-sm', href: BGD_2025_PDF, target: '_blank', rel: 'noopener noreferrer', text: 'Mở PDF gốc' }),
      create('bgd-2025'))));
  const filter = el('select', { 'aria-label': 'Nhóm mẫu TNMaker' }, el('option', { value: '', text: 'Tất cả mẫu TNMaker' }),
    ...[...new Set(TNMAKER_CATALOG.map((item) => item.group))].map((group) => el('option', { value: group, text: group })));
  for (const template of TNMAKER_CATALOG) {
    const supported = !!sheetMeta(template.kind);
    grid.append(el('section', { class: 'tpl-card', dataset: { template: template.id, group: template.group } },
      el('div', { class: 'tpl-thumb', style: { aspectRatio: `${template.width} / ${template.height}` } },
        el('img', { src: template.preview, alt: template.name, loading: 'lazy', decoding: 'async', width: 480,
          height: Math.round(480 * template.height / template.width) })),
      el('div', { class: 'tpl-name', text: template.name }),
      el('p', { class: 'tpl-desc', text: supported
        ? 'Bản xem/in từ vector TNMaker. Đã thử OMR trên ảnh vector; vẫn cần soát ảnh giấy thật.'
        : 'Chỉ xem / in. Chưa kiểm chứng bộ đọc cho mẫu này; không dùng để chấm trong KIM Grade.' }),
      el('div', { class: 'tpl-actions' },
        el('button', { type: 'button', class: 'btn btn-sm', text: 'Xem / in mẫu TNMaker', onclick: () => openTNMakerPrint(template.id) }),
        supported && create(template.kind))));
  }
  filter.addEventListener('change', () => {
    for (const card of grid.children) card.hidden = !!filter.value && card.dataset.group !== filter.value;
  });
  const legacy = el('details', {}, el('summary', { text: 'Phiếu KIM cũ — chỉ giữ tương thích bài đã tạo' }),
    el('p', { class: 'muted small', text: 'Không dùng các bố cục này để tạo bài mới. Bài cũ vẫn mở, chấm và in lại theo đúng bố cục cũ; không tự chuyển tọa độ sang TNMaker.' }),
    el('ul', {}, ...Object.entries(SHEET_KINDS).filter(([, meta]) => meta.legacy).map(([, meta]) => el('li', { text: meta.label }))));
  openModal({
    title: 'Mẫu phiếu',
    className: 'tpl-dialog',
    subtitle: `${TNMAKER_CATALOG.length} mẫu TNMaker · một bộ artwork cho xem trước và in`,
    wide: true,
    body: el('div', { class: 'form-grid' },
      el('p', { class: 'muted tpl-lead', text: 'Dùng mẫu chuẩn TNMaker, không dựng bộ phiếu riêng. In đúng 100%, không co giãn. Chỉ mẫu có nút “Tạo kỳ thi” mới được bật cho bộ đọc.' }),
      field('Lọc mẫu TNMaker', filter), grid, legacy,
      el('a', { href: 'https://tnmaker.net/phieu-trac-nghiem/', target: '_blank', rel: 'noopener noreferrer', text: 'Nguồn và các mẫu mở rộng TNMaker ↗' })),
  });
}
