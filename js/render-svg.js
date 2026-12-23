/**
 * Render phiếu trả lời ra SVG (mm). Dùng cho: xem trước trong app và in A4.
 * Cùng layout với bộ đọc OMR nên in ra là đọc được ngay.
 */

import { buildSheet, PAGE, sheetMeta } from './layout.js';

const FONT = "Arial, 'Segoe UI', 'Helvetica Neue', sans-serif";

export function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * @param {'3part'|'120q'} kind
 * @param {{headerLines?:string[], showFooter?:boolean}} opts
 * @returns {string} thẻ <svg> đầy đủ
 */
export function sheetSVG(kind, opts = {}) {
  if (sheetMeta(kind)?.sourceUrl) throw new Error('Dùng artwork gốc TNMaker, không dựng lại phiếu từ tọa độ OMR.');
  const sheet = buildSheet(kind);
  const { w: W, h: H } = PAGE;
  const out = [];

  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}mm" height="${H}mm" role="img" aria-label="Phiếu trả lời trắc nghiệm">`
  );
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);

  const header = (opts.headerLines || []).filter(Boolean).slice(0, 2);
  header.forEach((line, i) => {
    out.push(
      `<text x="${W / 2}" y="${13.4 + i * 3.1}" text-anchor="middle" font-family="${FONT}" font-size="2.45" fill="#333">${esc(
        line
      )}</text>`
    );
  });

  for (const m of sheet.markers) {
    out.push(`<rect x="${m.x0}" y="${m.y0}" width="${m.size}" height="${m.size}" rx="0.5" fill="#141414"/>`);
  }

  for (const b of sheet.bubbles) {
    // Bong bóng nhỏ (mẫu dày 40/16/12) vẽ nhỏ theo để không chồng lên nhau.
    const r = Math.min(1.74, (b.r ?? 2) * 0.87);
    out.push(
      `<circle cx="${b.x.toFixed(2)}" cy="${b.y.toFixed(2)}" r="${r.toFixed(2)}" fill="none" stroke="#4b4b4b" stroke-width="0.26"/>`
    );
  }

  for (const l of sheet.labels) {
    const anchor = l.align === 'center' ? 'middle' : l.align === 'right' ? 'end' : 'start';
    out.push(
      `<text x="${l.x.toFixed(2)}" y="${l.y.toFixed(2)}" text-anchor="${anchor}" font-family="${FONT}" font-size="${l.size}" font-weight="${
        l.bold ? 600 : 400
      }" fill="#111" fill-opacity="${l.alpha ?? 1}">${esc(l.text)}</text>`
    );
  }

  if (opts.showFooter !== false) {
    out.push(
      `<text x="${W / 2}" y="${H - 7}" text-anchor="middle" font-family="${FONT}" font-size="2.2" fill="#777">KIM Grade · không cần đăng nhập · dữ liệu lưu trên máy</text>`
    );
  }

  out.push('</svg>');
  return out.join('');
}

/**
 * Mở cửa sổ in với nhiều bản phiếu (mỗi bản một trang A4).
 * Gọi trực tiếp trong sự kiện click để không bị chặn popup.
 */
export function printSheets(exam, opts = {}) {
  if (sheetMeta(exam?.sheetKind)?.sourceUrl) throw new Error('Mở mẫu gốc TNMaker để tải PDF và in.');
  const copies = Math.max(1, Math.min(300, Number(opts.copies) || 1));
  const code = String(opts.code || '').trim();
  const lines = [];
  const head = [exam?.name, exam?.className].filter(Boolean).join(' · ');
  if (head) lines.push(head);
  if (code) lines.push(`Mã đề ${code}`);
  if (opts.teacher) lines.push(opts.teacher);
  if (opts.school) lines.push(opts.school);

  const svg = sheetSVG(exam?.sheetKind || '3part', { headerLines: opts.headerLines ?? lines.slice(0, 2), showFooter: false });
  const pages = Array.from({ length: copies }, () => `<section class="page">${svg}</section>`).join('');

  const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>In phiếu — ${esc(exam?.name || '')}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  html, body { margin: 0; padding: 0; background: #f3f4f6; }
  .page { width: 210mm; height: 297mm; background: #fff; overflow: hidden; }
  .page + .page { page-break-before: always; }
  .page svg { display: block; width: 210mm; height: 297mm; }
  @media print { html, body { background: #fff; } .page + .page { page-break-before: always; } }
</style></head>
<body>${pages}
<script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 350); });<\/script>
</body></html>`;

  const win = window.open('', '_blank');
  if (!win) {
    throw new Error('Trình duyệt chặn cửa sổ in. Hãy cho phép popup cho trang này rồi thử lại.');
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  return win;
}
