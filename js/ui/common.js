/**
 * Tiện ích DOM/UI dùng chung. Không phụ thuộc thư viện ngoài.
 */

export const ANDROID_APK = 'https://github.com/KimKenPkl/kim-grade-app/releases/download/v1.13.0/kim-grade-1.13.apk';

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === false || value == null) continue;
    if (key === 'class' || key === 'className') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'value') node.value = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  appendChildren(node, children);
  return node;
}

export function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export const fmtNum = (n, digits = 2) =>
  Number.isFinite(Number(n))
    ? Number(n).toLocaleString('vi-VN', { minimumFractionDigits: 0, maximumFractionDigits: digits })
    : '—';

export const fmtPct = (x, digits = 1) =>
  Number.isFinite(Number(x)) ? `${(Number(x) * 100).toFixed(digits).replace('.', ',')}%` : '—';

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const ICONS = {
  dashboard:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  exam: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6M9 17h4"/>',
  scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2"/><path d="M16 4h2a2 2 0 0 1 2 2v2"/><path d="M20 16v2a2 2 0 0 1-2 2h-2"/><path d="M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M4 12h16"/>',
  results:
    '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1.2 1.2L7.5 4.8"/><path d="M4 12l1.2 1.2 2.3-2.4"/><path d="M4 18l1.2 1.2 2.3-2.4"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  students:
    '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.5a3 3 0 0 1 0 5.8"/><path d="M17.5 14.2A5 5 0 0 1 21 19"/>',
  backup:
    '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/><path d="M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/>',
  upload: '<path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M4 3h16"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v5M14 11v5"/>',
  print: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 17h12v4H6z"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/><path d="m14 6 4 4"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  warn: '<path d="M12 3 2 21h20z"/><path d="M12 9v5M12 17.5v.5"/>',
  arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
  camera:
    '<path d="M4 8h3l1.5-2h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.4"/>',
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4"/><path d="m6.3 6.3 2.8 2.8M14.9 14.9l2.8 2.8M17.7 6.3l-2.8 2.8M9.1 14.9l-2.8 2.8"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  'arrow-left': '<path d="M19 12H5"/><path d="m11 18-6-6 6-6"/>',
  'chevron-left': '<path d="m15 18-6-6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17.1 8.6 3.7 3.7 0 0 1 17 16H7z"/><path d="M12 11v5"/><path d="m9.8 13.8 2.2-2.2 2.2 2.2"/>',
};

export function icon(name, size = 20, cls = '') {
  const body = ICONS[name] || ICONS.info;
  return `<svg class="icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// ------------------------------------------------------------------ toast

let toastTimer = null;

export function toast(message, tone = 'info', ms = 3200) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const node = el('div', { class: `toast toast-${tone}`, role: 'status' }, message);
  root.append(node);
  requestAnimationFrame(() => node.classList.add('show'));
  clearTimeout(toastTimer);
  setTimeout(() => {
    node.classList.remove('show');
    setTimeout(() => node.remove(), 260);
  }, ms);
  return node;
}

// ------------------------------------------------------------------ modal

let activeModal = null;
let nativeModal = null;
let modalSequence = 0;

function onKeydown(event) {
  if (event.key === 'Escape' && activeModal) {
    event.preventDefault();
    activeModal.close();
  }
}

export function closeModal() {
  if (nativeModal?.open) {
    nativeModal.close();
    nativeModal = null;
    return;
  }
  if (!activeModal) return;
  const { overlay } = activeModal;
  overlay.classList.remove('show');
  document.removeEventListener('keydown', onKeydown);
  document.body.classList.remove('modal-open');
  setTimeout(() => overlay.remove(), 180);
  const closing = activeModal;
  activeModal = null;
  closing.onClose?.();
}

/**
 * @param {{title?:string, subtitle?:string, body:Node|string, footer?:Node, wide?:boolean, onClose?:Function, native?:boolean, className?:string}} opts
 */
export function openModal(opts) {
  closeModal();
  const root = document.getElementById('modal-root');
  const overlay = el('div', { class: 'modal-overlay' });
  const titleId = `modal-title-${++modalSequence}`;
  const card = el(opts.native ? 'dialog' : 'div', {
    class: `modal${opts.wide ? ' modal-wide' : ''}${opts.className ? ` ${opts.className}` : ''}`,
    role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': opts.title ? titleId : undefined,
  });

  const head = el('div', { class: 'modal-head' });
  const titles = el('div', { class: 'modal-titles' });
  if (opts.title) titles.append(el('h2', { id: titleId, class: 'modal-title', text: opts.title }));
  if (opts.subtitle) titles.append(el('p', { class: 'modal-subtitle', text: opts.subtitle }));
  head.append(titles);

  const closeBtn = el('button', {
    type: 'button',
    class: 'icon-btn',
    'aria-label': 'Đóng',
    html: icon('close', 18),
    onclick: () => closeModal(),
  });
  head.append(closeBtn);

  const body = el('div', { class: 'modal-body' });
  if (typeof opts.body === 'string') body.innerHTML = opts.body;
  else if (opts.body) body.append(opts.body);

  card.append(head, body);
  if (opts.footer) card.append(el('div', { class: 'modal-footer' }, opts.footer));
  if (opts.native) {
    card.addEventListener('close', () => {
      if (nativeModal === card) nativeModal = null;
      card.remove();
      opts.onClose?.();
    }, { once: true });
    root.append(card);
    card.showModal();
    nativeModal = card;
    return { card, body, close: () => card.close() };
  }

  overlay.append(card);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });
  root.append(overlay);
  requestAnimationFrame(() => overlay.classList.add('show'));
  document.body.classList.add('modal-open');
  document.addEventListener('keydown', onKeydown);

  activeModal = { overlay, card, body, close: closeModal, onClose: opts.onClose };
  return activeModal;
}

export function confirmDialog({ title = 'Xác nhận', message = '', okText = 'Đồng ý', cancelText = 'Huỷ', danger = false }) {
  return new Promise((resolve) => {
    let decided = false;
    const done = (value) => {
      if (decided) return;
      decided = true;
      resolve(value);
      closeModal();
    };

    const body = el('div', { class: 'confirm-body' });
    body.append(el('p', { text: message }));

    const footer = el('div', { class: 'btn-row' });
    footer.append(
      el('button', { type: 'button', class: 'btn', text: cancelText, onclick: () => done(false) }),
      el('button', {
        type: 'button',
        class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
        text: okText,
        onclick: () => done(true),
      })
    );

    openModal({ title, body, footer, onClose: () => {
      if (!decided) {
        decided = true;
        resolve(false);
      }
    } });
  });
}

// ------------------------------------------------------------------ misc

export function emptyState({ title, message, action }) {
  const wrap = el('div', { class: 'empty-state' });
  wrap.append(el('div', { class: 'empty-icon', html: icon('spark', 28) }));
  wrap.append(el('h3', { text: title }));
  if (message) wrap.append(el('p', { text: message }));
  if (action) wrap.append(action);
  return wrap;
}

export function field(label, input, hint) {
  const wrap = el('label', { class: 'field' });
  wrap.append(el('span', { class: 'field-label', text: label }));
  wrap.append(input);
  if (hint) wrap.append(el('span', { class: 'field-hint', text: hint }));
  return wrap;
}

export function debounce(fn, ms = 220) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/**
 * Bọc ảnh phiếu và khoanh các vị trí OMR cần soát (toạ độ chuẩn hoá 0..1).
 * @param {HTMLImageElement} img
 * @param {Array<{type?:string,x?:number,y?:number}>} flags
 */
export function photoWithFlags(img, flags = []) {
  const frame = el('div', { class: 'photo-frame' });
  frame.append(img);
  let n = 0;
  for (const [i, f] of (flags || []).entries()) {
    if (!Number.isFinite(f?.x) || !Number.isFinite(f?.y)) continue;
    if (f.x < 0 || f.x > 1 || f.y < 0 || f.y > 1) continue;
    n += 1;
    frame.append(
      el('span', {
        class: `photo-mark${f.type === 'faint' || f.type === 'glare' ? ` is-${f.type}` : ''}`,
        style: { left: `${(f.x * 100).toFixed(2)}%`, top: `${(f.y * 100).toFixed(2)}%` },
        text: String(i + 1),
        'aria-hidden': 'true',
      })
    );
  }
  frame.dataset.marks = String(n);
  return frame;
}
