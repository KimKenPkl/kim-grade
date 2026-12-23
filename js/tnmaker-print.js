/** Original artwork only: never rebuild a TNMaker sheet from OMR coordinates. */
import { tnmakerTemplate } from './tnmaker-catalog.js';
import { downloadBlob } from './csv.js';

const svgCache = new Map();
const ATTRIBUTES = {
  svg: new Set(['xmlns', 'viewBox', 'width', 'height', 'role']),
  title: new Set(),
  rect: new Set(['width', 'height', 'fill']),
  path: new Set(['d', 'fill', 'stroke', 'stroke-width', 'fill-rule']),
};

export function validateTNMakerSvg(text, template) {
  if (typeof text !== 'string' || text.length > 3_000_000) throw new Error('Tệp vector không hợp lệ.');
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') {
    throw new Error('Không đọc được bản vector TNMaker.');
  }
  for (const node of doc.querySelectorAll('*')) {
    const allowed = ATTRIBUTES[node.localName];
    if (!allowed || node.namespaceURI !== 'http://www.w3.org/2000/svg') throw new Error('Vector chứa nội dung không được phép.');
    for (const attr of node.attributes) {
      if (!allowed.has(attr.name)) throw new Error('Vector chứa thuộc tính không được phép.');
      if (['fill', 'stroke'].includes(attr.name) && !/^(none|white|#[0-9a-f]{6})$/i.test(attr.value)) {
        throw new Error('Màu vector không hợp lệ.');
      }
      if (attr.name === 'd' && !/^[MmLlHhVvCcSsQqTtAaZz0-9eE,.\s+\-]+$/.test(attr.value)) {
        throw new Error('Đường vector không hợp lệ.');
      }
    }
  }
  const view = doc.documentElement.getAttribute('viewBox').trim().split(/\s+/).map(Number);
  if (view.length !== 4 || view.some((n) => !Number.isFinite(n))
      || view[0] !== 0 || view[1] !== 0 || view[2] !== template.width || view[3] !== template.height) {
    throw new Error('Kích thước vector không khớp mẫu phiếu.');
  }
  return new XMLSerializer().serializeToString(doc.documentElement);
}

export async function loadTNMakerSvg(kindOrId) {
  const template = tnmakerTemplate(kindOrId);
  if (!template) throw new Error('Không tìm thấy mẫu TNMaker.');
  if (!svgCache.has(template.id)) {
    const request = (async () => {
      const response = await fetch(template.svg);
      if (!response.ok) throw new Error('Chưa tải được bản in. Kết nối mạng rồi mở mẫu này một lần.');
      return validateTNMakerSvg(await response.text(), template);
    })().catch((error) => { svgCache.delete(template.id); throw error; });
    svgCache.set(template.id, request);
  }
  return svgCache.get(template.id);
}

export async function downloadTNMakerPdf(kindOrId) {
  const template = tnmakerTemplate(kindOrId);
  if (!template) throw new Error('Không tìm thấy mẫu TNMaker.');
  const response = await fetch(template.pdf);
  if (!response.ok) throw new Error('Chưa tải được PDF. Kết nối mạng rồi thử lại.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error('Tệp tải về không phải PDF.');
  downloadBlob(`${template.id}.pdf`, new Blob([bytes], { type: 'application/pdf' }));
}

/** Call on click, after loadTNMakerSvg has resolved; this also works with the Android print bridge. */
export function printTNMakerTemplate(kindOrId, svg, copies = 1) {
  const template = tnmakerTemplate(kindOrId);
  if (!template) throw new Error('Không tìm thấy mẫu TNMaker.');
  const safeSvg = validateTNMakerSvg(svg, template);
  const count = Number(copies);
  if (!Number.isInteger(count) || count < 1 || count > 20) throw new Error('Mỗi lượt in từ 1 đến 20 bản.');
  const width = template.width * 25.4 / 72;
  const height = template.height * 25.4 / 72;
  const win = window.open('', '_blank');
  if (!win) throw new Error('Trình duyệt chặn cửa sổ in. Hãy cho phép popup rồi thử lại.');
  const pages = Array.from({ length: count }, () => `<section class="page">${safeSvg}</section>`).join('');
  win.document.open();
  win.document.write(`<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>In phiếu TNMaker</title>
    <style>@page{size:${width}mm ${height}mm;margin:0}html,body{margin:0;padding:0;background:white}
    .page{width:${width}mm;height:${height}mm;overflow:hidden;break-inside:avoid}
    .page+.page{break-before:page}.page svg{display:block;width:100%;height:100%}</style></head>
    <body>${pages}<script>window.addEventListener('load',()=>window.print());<\/script></body></html>`);
  win.document.close();
  return win;
}
