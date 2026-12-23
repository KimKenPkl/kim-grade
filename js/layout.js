/**
 * Bố cục phiếu trả lời, đơn vị milimét (A4 210 × 297).
 * Cùng một layout được dùng cho: in phiếu, đọc OMR, và test tổng hợp.
 */

import { TNMAKER_GEOMETRY } from './tnmaker-geometry.js';

export const PAGE = Object.freeze({ w: 210, h: 297 });

/** Bán kính bong bóng và các vòng lấy mẫu khi đọc OMR. */
export const BUBBLE = Object.freeze({
  r: 2.0,
  inner: 1.15,
  bgMin: 2.45,
  bgMax: 3.0,
});

const INSET = 12;
const MSIZE = 8;

function marker(id, x0, y0) {
  return Object.freeze({
    id,
    x0,
    y0,
    size: MSIZE,
    // tâm ô đen, dùng làm điểm khớp phối cảnh
    x: x0 + MSIZE / 2,
    y: y0 + MSIZE / 2,
  });
}

export const MARKERS = Object.freeze([
  marker('tl', INSET, INSET),
  marker('tr', PAGE.w - INSET - MSIZE, INSET),
  marker('br', PAGE.w - INSET - MSIZE, PAGE.h - INSET - MSIZE),
  marker('bl', INSET, PAGE.h - INSET - MSIZE),
]);

export const LETTERS = Object.freeze(['A', 'B', 'C', 'D']);
export const LETTERS5 = Object.freeze(['A', 'B', 'C', 'D', 'E']);
const DIGITS = Object.freeze(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
const PART3_CHARS = Object.freeze([...DIGITS, ',']);
const TF = Object.freeze(['Đ', 'S']);

/**
 * Metadata từng loại phiếu.
 *  - group    : nhóm để lọc trong màn "Chọn mẫu phiếu" (TN / QM / UNT)
 *  - codeDigits: số cột mã đề (3 hoặc 4)
 *  - choices  : số lựa chọn Phần I (4 = A–D, 5 = A–E)
 *  - layout   : kiểu dựng bố cục trong buildSheet
 */
const KIM_SHEET_KINDS = {
  'bgd-2025': {
    label: 'Phiếu gốc Bộ GDĐT 2025 (mã đề 4 số)',
    short: 'BGD 2025 · 4 số',
    hint: 'CV 1239 · SBD 8 chữ số · mã đề 4 chữ số · tối đa 40 / 8 / 6 câu',
    desc: '40 · 8 · 6',
    name: 'BGDĐT 2025',
    group: 'UNT',
    codeDigits: 4,
    choices: 4,
    layout: 'bgd',
  },
  '3part': {
    label: 'Phiếu 3 phần — 18/4/6',
    short: '3 phần',
    hint: '18 trắc nghiệm · 4 đúng/sai · 6 trả lời ngắn',
    desc: '18 · 4 · 6',
    name: '3 phần 18·4·6',
    group: 'QM',
    codeDigits: 4,
    choices: 4,
    layout: 'part3',
  },
  '3part-3code': {
    label: 'Phiếu 3 phần — mã đề 3 số (18/4/6)',
    short: '3 phần · mã 3 số',
    hint: '18 trắc nghiệm · 4 đúng/sai · 6 trả lời ngắn · mã đề 3 chữ số',
    desc: '18 · 4 · 6 · mã 3 số',
    name: '3 phần · mã 3 số',
    group: 'QM',
    codeDigits: 3,
    choices: 4,
    layout: 'part3',
  },
  '12-4-6': {
    label: 'Phiếu 3 phần — 12/4/6',
    short: '12/4/6',
    hint: '12 trắc nghiệm · 4 đúng/sai · 6 trả lời ngắn',
    desc: '12 · 4 · 6',
    name: '3 phần 12·4·6',
    group: 'QM',
    codeDigits: 4,
    choices: 4,
    layout: 'part3',
  },
  '120q': {
    label: 'Phiếu 120 câu',
    short: '120 câu',
    hint: '120 câu, 4 lựa chọn A B C D',
    desc: '120 câu · 4 đáp án',
    name: 'Trắc nghiệm 120 câu',
    group: 'TN',
    codeDigits: 4,
    choices: 4,
    layout: '120q',
  },
  // ---------- Trắc nghiệm thuần, 5 lựa chọn A–E ----------
  'mc-20-5': {
    label: 'Trắc nghiệm 20 câu — 5 đáp án (A–E)',
    short: 'TN 20 · 5 đáp án',
    hint: '20 câu · 5 lựa chọn A–E · mã đề 4 số',
    desc: '20 câu · 5 đáp án',
    name: 'Trắc nghiệm 20 câu',
    group: 'TN',
    codeDigits: 4,
    choices: 5,
    layout: 'mc',
    count: 20,
  },
  'mc-40-5': {
    label: 'Trắc nghiệm 40 câu — 5 đáp án (A–E)',
    short: 'TN 40 · 5 đáp án',
    hint: '40 câu · 5 lựa chọn A–E · mã đề 4 số',
    desc: '40 câu · 5 đáp án',
    name: 'Trắc nghiệm 40 câu',
    group: 'TN',
    codeDigits: 4,
    choices: 5,
    layout: 'mc',
    count: 40,
  },
  'mc-60-5': {
    label: 'Trắc nghiệm 60 câu — 5 đáp án (A–E)',
    short: 'TN 60 · 5 đáp án',
    hint: '60 câu · 5 lựa chọn A–E · mã đề 4 số',
    desc: '60 câu · 5 đáp án',
    name: 'Trắc nghiệm 60 câu',
    group: 'TN',
    codeDigits: 4,
    choices: 5,
    layout: 'mc',
    count: 60,
  },
  'mc-100-5': {
    label: 'Trắc nghiệm 100 câu — 5 đáp án (A–E)',
    short: 'TN 100 · 5 đáp án',
    hint: '100 câu · 5 lựa chọn A–E · mã đề 4 số',
    desc: '100 câu · 5 đáp án',
    name: 'Trắc nghiệm 100 câu',
    group: 'TN',
    codeDigits: 4,
    choices: 5,
    layout: 'mc',
    count: 100,
  },
  // ---------- Ba phần kiểu TNMaker (40/8/6, 40/16/12, 30/8/10) ----------
  'qm-2025': {
    label: 'QM 2025 — 40 · 8 · 6 (4 mã đề)',
    short: 'QM 2025 · 40·8·6',
    hint: '40 trắc nghiệm · 8 đúng/sai · 6 trả lời ngắn · mã đề 4 số',
    desc: '40 · 8 · 6',
    name: 'QM 2025 (4MĐ)',
    group: 'QM',
    codeDigits: 4,
    choices: 4,
    layout: 'big3',
    parts: Object.freeze({ part1: 40, part2: 8, part3: 6 }),
  },
  'qm-40-16-12': {
    label: 'QM — 40 · 16 · 12',
    short: 'QM · 40·16·12',
    hint: '40 trắc nghiệm · 16 đúng/sai · 12 trả lời ngắn · mã đề 4 số',
    desc: '40 · 16 · 12',
    name: 'QM 40-16-12',
    group: 'QM',
    codeDigits: 4,
    choices: 4,
    layout: 'big3',
    parts: Object.freeze({ part1: 40, part2: 16, part3: 12 }),
  },
  'unt-2025': {
    label: 'UnT THPT 2025 — 40 · 8 · 6',
    short: 'UnT 2025 · 40·8·6',
    hint: '40 trắc nghiệm · 8 đúng/sai · 6 trả lời ngắn · mã đề 4 số',
    desc: '40 · 8 · 6',
    name: 'UnT THPT 2025 (40-8-6)',
    group: 'UNT',
    codeDigits: 4,
    choices: 4,
    layout: 'big3',
    parts: Object.freeze({ part1: 40, part2: 8, part3: 6 }),
  },
  'unt-30-8-10': {
    label: 'UnT — 30 · 8 · 10',
    short: 'UnT · 30·8·10',
    hint: '30 trắc nghiệm · 8 đúng/sai · 10 trả lời ngắn · mã đề 4 số',
    desc: '30 · 8 · 10',
    name: 'UnT 30-8-10',
    group: 'UNT',
    codeDigits: 4,
    choices: 4,
    layout: 'big3',
    parts: Object.freeze({ part1: 30, part2: 8, part3: 10 }),
  },
};

export const TNMAKER_SOURCE = Object.freeze({
  'qm-2025': 'QM_2025_4MD',
  'qm-40-16-12': 'QM_2025_40_16_12',
  'unt-2025': 'UNT_40_8_6',
  'unt-30-8-10': 'UNT_30_8_10',
  'mc-20-5': 'TN_20_4MD_5DA',
  'mc-40-5': 'TN_40_4MD_5DA',
  'mc-60-5': 'TN_60_4MD_5DA',
  'mc-100-5': 'TN_100_4MD_5DA',
});

export const SHEET_KINDS = Object.freeze({
  ...Object.fromEntries(Object.entries(KIM_SHEET_KINDS).map(([kind, meta]) => [kind, {
    ...meta, legacy: kind !== 'bgd-2025',
  }])),
  ...Object.fromEntries(Object.entries(TNMAKER_SOURCE).map(([baseKind, source]) => {
    const base = KIM_SHEET_KINDS[baseKind];
    return [`tnm-${baseKind}`, {
      ...base, baseKind, layout: 'tnmaker', label: `${base.label} — TNMaker`,
      name: `${base.name} · TNMaker`, short: `${base.short} · TNMaker`,
      sourceUrl: `https://sua-phieu.tnmaker.net/?mau=${source}`,
    }];
  })),
  'tnm-tn-2025-3md': {
    ...KIM_SHEET_KINDS['qm-2025'],
    baseKind: 'qm-2025',
    sourceId: 'TN_2025_3MD',
    layout: 'tnmaker',
    codeDigits: 3,
    label: 'TNMaker 2025 — mã đề 3 số (40/8/6)',
    name: 'TNMaker 2025 · mã đề 3 số',
    short: 'TNMaker 3 số',
    desc: 'A4 dọc · 40 / 8 / 6',
    hint: 'A4 dọc · mã đề 3 chữ số · tối đa 40 / 8 / 6 câu',
    sourceUrl: 'https://sua-phieu.tnmaker.net/?mau=TN_2025_3MD',
  },
});

/** Only original standardized sheets are offered for new exams. Old kinds remain readable. */
export const STANDARD_SHEET_KINDS = Object.freeze(Object.fromEntries(
  Object.entries(SHEET_KINDS).filter(([, meta]) => !meta.legacy)
));

export const SHEET_GROUPS = Object.freeze([
  { id: 'TN', label: 'TN' },
  { id: 'QM', label: 'QM' },
  { id: 'UNT', label: 'UnT' },
]);

/** Giới hạn số câu của phiếu tuỳ chỉnh (còn phải vừa một mặt A4). */
export const CUSTOM_LIMITS = Object.freeze({ part1: 200, part2: 40, part3: 24 });

const CUSTOM_RE = /^tc-(0|[1-9]\d{0,2})-(0|[1-9]\d?)-(0|[1-9]\d?)-a([45])-m([34])$/;
const CUSTOM_BOTTOM = 273; // phía trên hai mốc dưới
const CUSTOM_DENSITIES = Object.freeze([
  { r: 2, scale: 1, dy: 5.6, pitch: { 4: 6.2, 5: 5.6 }, colMin: { 4: 34, 5: 36.4 }, first: 9, num: 6, head: 9.8, gap: 7, dy2: 7.2, gdy: 4.15 },
  { r: 2, scale: 1, dy: 5, pitch: { 4: 6.2, 5: 5.6 }, colMin: { 4: 34, 5: 36.4 }, first: 9, num: 6, head: 9.8, gap: 6.4, dy2: 6, gdy: 3.8 },
  { r: 1.6, scale: 0.72, dy: 4.6, pitch: { 4: 5.3, 5: 5.2 }, colMin: { 4: 30, 5: 36 }, first: 8, num: 5.4, head: 7, gap: 5.6, dy2: 5.2, gdy: 3.7 },
]);

/** Tên loại của phiếu tuỳ chỉnh: cấu hình nằm trọn trong tên nên in, quét, sao lưu dùng chung. */
export function customKind({ part1 = 0, part2 = 0, part3 = 0, choices = 4, codeDigits = 4 }) {
  return `tc-${part1}-${part2}-${part3}-a${choices}-m${codeDigits}`;
}

/** Chọn mật độ và số cột thoáng nhất mà vẫn vừa một mặt A4; null nếu không vừa. */
function planCustom({ part1, part2, part3, choices }) {
  for (const d of CUSTOM_DENSITIES) {
    const maxCols = Math.floor(182 / d.colMin[choices]);
    const minCols = Math.min(maxCols, part1 <= 12 ? 2 : part1 <= 30 ? 3 : 4);
    for (let cols = minCols; cols <= maxCols; cols += 1) {
      const rows = Math.ceil(part1 / cols);
      let y = 78;
      let end = y;
      let y1 = 0;
      let y2 = 0;
      let y3 = 0;
      if (part1) { y1 = y; end = y + d.head + (rows - 1) * d.dy + d.r; y = end + d.gap; }
      if (part2) { y2 = y; end = y + d.head + (Math.ceil(part2 / 2) - 1) * d.dy2 + d.r; y = end + d.gap; }
      if (part3) {
        const groups = Math.ceil(part3 / 6);
        y3 = y;
        end = y + 9.7 + groups * 10 * d.gdy + (groups - 1) * 7 + 1.5;
      }
      if (end > CUSTOM_BOTTOM) { if (!part1) break; continue; }
      // Còn chỗ thì giãn dòng Phần I cho dễ tô.
      const extra = rows > 1 ? Math.min(1.4, (CUSTOM_BOTTOM - end) / (rows - 1)) : 0;
      const shift = extra * Math.max(0, rows - 1);
      return { d, cols, rows, dy: d.dy + extra, y1, y2: y2 + shift, y3: y3 + shift };
    }
  }
  return null;
}

/** Kiểm cấu hình phiếu tuỳ chỉnh. Trả về '' nếu dùng được, ngược lại là câu báo lỗi. */
export function customSheetError(spec) {
  const names = { part1: 'I', part2: 'II', part3: 'III' };
  for (const part of ['part1', 'part2', 'part3']) {
    const n = spec[part];
    if (!Number.isInteger(n) || n < 0 || n > CUSTOM_LIMITS[part]) {
      return `Số câu Phần ${names[part]} phải là số nguyên từ 0 đến ${CUSTOM_LIMITS[part]}.`;
    }
  }
  if (![4, 5].includes(spec.choices)) return 'Phần I chỉ có 4 hoặc 5 lựa chọn.';
  if (![3, 4].includes(spec.codeDigits)) return 'Mã đề chỉ có 3 hoặc 4 chữ số.';
  if (spec.part1 + spec.part2 + spec.part3 === 0) return 'Nhập số câu cho ít nhất một phần.';
  if (planCustom(spec)) return '';
  for (let n = spec.part1 - 1; n > 0; n -= 1) {
    if (planCustom({ ...spec, part1: n })) {
      return `Không vừa một mặt A4. Giữ nguyên Phần II và III thì Phần I tối đa ${n} câu.`;
    }
  }
  return 'Không vừa một mặt A4. Hãy giảm số câu Phần II hoặc Phần III.';
}

const customCache = new Map();

function customMeta(kind) {
  if (typeof kind !== 'string') return null;
  if (customCache.has(kind)) return customCache.get(kind);
  const m = CUSTOM_RE.exec(kind);
  if (!m) return null;
  const [part1, part2, part3, choices, codeDigits] = m.slice(1).map(Number);
  if (customSheetError({ part1, part2, part3, choices, codeDigits })) return null;
  const counts = [part1, part2, part3].join(' · ');
  const meta = Object.freeze({
    label: `Phiếu tuỳ chỉnh — ${counts}`,
    short: `Tuỳ chỉnh · ${part1}·${part2}·${part3}`,
    hint: [
      part1 && `${part1} trắc nghiệm A–${choices === 5 ? 'E' : 'D'}`,
      part2 && `${part2} đúng/sai`,
      part3 && `${part3} trả lời ngắn`,
      `mã đề ${codeDigits} số`,
    ].filter(Boolean).join(' · '),
    desc: counts,
    name: `Tuỳ chỉnh ${part1}·${part2}·${part3}`,
    group: 'TC',
    codeDigits,
    choices,
    layout: 'custom',
    legacy: true,
    parts: Object.freeze({ part1, part2, part3 }),
  });
  customCache.set(kind, meta);
  return meta;
}

/** Metadata của mẫu có sẵn hoặc phiếu tuỳ chỉnh; undefined nếu tên không hợp lệ. */
export function sheetMeta(kind) {
  return Object.hasOwn(SHEET_KINDS, kind ?? '') ? SHEET_KINDS[kind] : customMeta(kind) ?? undefined;
}

/** Nhãn ngắn để gắn chip/pill trong danh sách. */
export function sheetBadge(kind) {
  return sheetMeta(kind)?.short ?? String(kind ?? '');
}

/** Số cột mã đề của loại phiếu (mặc định 4). */
export function codeDigitsOf(kind) {
  return sheetMeta(kind)?.codeDigits ?? 4;
}

/** Bộ chữ cái Phần I theo loại phiếu: A–D hoặc A–E. */
export function choicesOf(kind) {
  return sheetMeta(kind)?.choices === 5 ? LETTERS5 : LETTERS;
}

/**
 * @param {string} kind tên trong SHEET_KINDS hoặc tên do customKind() tạo
 * @returns {{kind:string,label:string,hint:string,markers:readonly,bubbles:Array,labels:Array}}
 */
export function buildSheet(kind = '3part') {
  const meta = sheetMeta(kind);
  if (!meta) throw new Error('Loại phiếu không hợp lệ: ' + kind);
  if (meta.layout === 'tnmaker') {
    const source = TNMAKER_GEOMETRY[meta.sourceId ?? TNMAKER_SOURCE[meta.baseKind]];
    const mx = (x) => x * PAGE.w / source.width;
    const my = (y) => y * PAGE.h / source.height;
    return {
      kind, label: meta.label, hint: meta.hint, labels: [],
      suppressPrintColor: true, printedDigits: true,
      markers: source.candidateMarkers.map(([x0, y0, x1, y1], i) => ({
        id: MARKERS[i].id, x0: mx(x0), y0: my(y0), size: mx(x1 - x0),
        x: mx((x0 + x1) / 2), y: my((y0 + y1) / 2),
      })),
      bubbles: source.bubbles.map(([section, q, slot, char, x, y, r]) => ({
        section, q, slot, char, x: mx(x), y: my(y), r: mx(r), sampleScale: mx(r) / BUBBLE.r,
      })),
    };
  }
  if (meta.layout === 'custom') return buildCustom(kind, meta);
  if (kind === 'bgd-2025') return buildBgd2025();
  if (meta.layout === 'mc') return buildMc(kind);
  if (meta.layout === 'big3') return buildBig3(kind);

  const bubbles = [];
  const labels = [];

  const add = (section, q, slot, char, x, y) =>
    bubbles.push({ section, q, slot, char, x, y, r: BUBBLE.r });

  const label = (x, y, text, o = {}) =>
    labels.push({
      x,
      y,
      text,
      size: o.size ?? 3,
      bold: !!o.bold,
      align: o.align ?? 'left',
      alpha: o.alpha ?? 1,
    });

  const is120 = kind === '120q';
  const choiceCount = kind === '12-4-6' ? 12 : 18;

  // ---------- Đầu phiếu ----------
  label(105, 20, 'PHIẾU TRẢ LỜI TRẮC NGHIỆM', { size: 4.2, bold: true, align: 'center' });
  label(
    105,
    25.4,
    is120
      ? '120 câu · 4 lựa chọn · dữ liệu lưu trên thiết bị, không cần đăng nhập'
      : `${choiceCount} trắc nghiệm · 4 đúng/sai · 6 trả lời ngắn`,
    { size: 2.5, align: 'center', alpha: 0.72 }
  );
  nameLines(label);

  // Số báo danh: 8 cột × 10 chữ số
  label(168, 30, 'SỐ BÁO DANH', { size: 2.3, align: 'center', alpha: 0.8 });
  for (let c = 0; c < 8; c += 1) {
    for (let r = 0; r < DIGITS.length; r += 1) {
      add('sbd', null, c, DIGITS[r], 148 + c * 6, 33 + r * 4.35);
    }
  }

  const codeColumns = kind === '3part-3code' ? 3 : 4;
  label(80, 30, codeColumns === 3 ? 'MÃ ĐỀ (3 SỐ)' : 'MÃ ĐỀ', { size: 2.3, align: 'center', alpha: 0.8 });
  digitRows(label);
  for (let c = 0; c < codeColumns; c += 1) {
    for (let r = 0; r < DIGITS.length; r += 1) {
      add('code', null, c, DIGITS[r], 66 + c * 7, 33 + r * 4.35);
    }
  }

  if (is120) {
    // ---------- 120 câu: 4 cột × 30 dòng ----------
    label(14, 79, 'PHẦN I. TRẮC NGHIỆM — 120 câu', { size: 3.1, bold: true });
    label(14, 83.6, 'Mỗi câu 4 lựa chọn. Tô kín một ô mỗi dòng.', { size: 2.4, alpha: 0.7 });

    const cols = 4;
    const rows = 30;
    const y0 = 89;
    const dy = 5.0;
    for (let c = 0; c < cols; c += 1) {
      const x = 14 + c * 47;
      for (let k = 0; k < 4; k += 1) label(x + 8 + k * 5.6, 86, LETTERS[k], { size: 1.9, align: 'center', alpha: 0.6 });
      for (let r = 0; r < rows; r += 1) {
        const q = c * rows + r;
        const y = y0 + r * dy;
        label(x + 5.6, y + 1, String(q + 1), { size: 2.3, align: 'right', alpha: 0.85 });
        for (let k = 0; k < 4; k += 1) {
          add('part1', q, 0, LETTERS[k], x + 8 + k * 5.6, y);
        }
      }
    }
    label(14, 240, 'Hướng dẫn: tô kín một ô mỗi câu, tẩy sạch nếu đổi đáp án. Không gấp phiếu.', {
      size: 2.5,
      alpha: 0.7,
    });
  } else {
    // ---------- Phần I: 18 câu, 2 cột × 9 dòng ----------
    label(14, 79, `PHẦN I. TRẮC NGHIỆM — ${choiceCount} câu (0,25 điểm/câu)`, { size: 3.1, bold: true });

    const rows = choiceCount / 2;
    const y0 = 88;
    const dy = 7.2;
    for (let c = 0; c < 2; c += 1) {
      const x = 16 + c * 94;
      for (let k = 0; k < 4; k += 1) {
        label(x + 10 + k * 6.2, y0 - 3.2, LETTERS[k], {
          size: 2.2,
          align: 'center',
          alpha: 0.6,
        });
      }
      for (let r = 0; r < rows; r += 1) {
        const q = c * rows + r;
        const y = y0 + r * dy;
        label(x + 4.6, y + 1, String(q + 1), { size: 2.5, align: 'right' });
        for (let k = 0; k < 4; k += 1) {
          add('part1', q, 0, LETTERS[k], x + 10 + k * 6.2, y);
        }
      }
    }

    // ---------- Phần II: 4 câu × 4 ý ----------
    label(14, 151.5, 'PHẦN II. ĐÚNG / SAI — 4 câu', { size: 3.1, bold: true });
    label(
      14,
      155.9,
      'Mỗi câu 4 ý a, b, c, d. Thang điểm: 1 ý 0,1 · 2 ý 0,25 · 3 ý 0,5 · 4 ý 1,0',
      { size: 2.4, alpha: 0.7 }
    );

    const py0 = 162.2;
    const pdy = 9.0;
    for (let q = 0; q < 4; q += 1) {
      const y = py0 + q * pdy;
      label(16, y + 1, `Câu ${choiceCount + 1 + q}`, { size: 2.5 });
      for (let i = 0; i < 4; i += 1) {
        const x = 42 + i * 38;
        if (q === 0) {
          ideaHead(label, i, x + 4.5, x + 10.5, 159.2, 2.2);
        }
        add('part2', q, i, TF[0], x + 4.5, y);
        add('part2', q, i, TF[1], x + 10.5, y);
      }
    }
    label(16, 194, 'Đ = Đúng · S = Sai', { size: 2.2, alpha: 0.6 });

    // ---------- Phần III: 6 câu × 4 cột chữ số ----------
    label(14, 199, `PHẦN III. TRẢ LỜI NGẮN — 6 câu (${choiceCount === 12 ? '0,5' : '0,25'} điểm/câu)`, {
      size: 3.1,
      bold: true,
    });
    label(14, 203.2, 'Ghi kết quả vào 4 cột; dùng hàng "," cho dấu thập phân.', {
      size: 2.3,
      alpha: 0.7,
    });

    const gy0 = 207.2;
    const gdy = 4.15;
    for (let q = 0; q < 6; q += 1) {
      const bx = 22 + q * 30;
      label(bx + 12.4, 205.4, `Câu ${choiceCount + 5 + q}`, { size: 2.3, align: 'center', alpha: 0.85 });
      part3Rows(label, bx - 3.5, gy0, gdy);
      for (let d = 0; d < 4; d += 1) {
        const x = bx + d * 6.2;
        for (let r = 0; r < PART3_CHARS.length; r += 1) {
          add('part3', q, d, PART3_CHARS[r], x, gy0 + r * gdy);
        }
      }
    }

    label(14, 258, 'Hướng dẫn: tô kín một ô mỗi hàng, tẩy sạch nếu đổi đáp án. Không gấp phiếu.', {
      size: 2.5,
      alpha: 0.7,
    });
  }

  return {
    kind,
    label: SHEET_KINDS[kind].label,
    hint: SHEET_KINDS[kind].hint,
    markers: MARKERS,
    bubbles,
    labels,
  };
}

export const BGD_2025_PDF = new URL('../assets/phieu-goc-bgddt-2025.pdf', import.meta.url).href;
export const BGD_2025_PREVIEW = new URL('../assets/phieu-goc-bgddt-2025.png', import.meta.url).href;
export const BGD_2025_CAPACITY = Object.freeze({ part1: 40, part2: 8, part3: 6 });

function buildBgd2025() {
  // Tâm ô lấy từ đường vector trên mặt trước PDF gốc (không vẽ lại phiếu).
  const mx = (x) => x * PAGE.w / 589.606323;
  const my = (y) => y * PAGE.h / 841.889771;
  const markers = [
    ['tl', 13.597, 10.178], ['tr', 568.489, 9.859],
    ['br', 568.659, 811.156], ['bl', 13.482, 811.181],
  ].map(([id, x, y]) => ({
    id, x0: mx(x), y0: my(y), size: mx(10.743), x: mx(x + 5.3715), y: my(y + 5.3715),
  }));
  const bubbles = [];
  const add = (section, q, slot, char, x, y) =>
    bubbles.push({ section, q, slot, char, x: mx(x), y: my(y), r: 1.45, sampleScale: 0.76 });
  const ids = [413.12, 424.46, 435.91, 447.36, 458.82, 470.27, 481.72, 493.06, 515.93, 527.27, 538.68, 550.26];
  ids.forEach((x, i) => DIGITS.forEach((ch, d) =>
    add(i < 8 ? 'sbd' : 'code', null, i < 8 ? i : i - 8, ch, x, 96.3 + 16.55 * d)));
  const choices = [63.98, 87.64, 111.3, 134.69, 197.2, 220.87, 244.53, 267.91, 330.43, 354.09, 377.75, 401.14, 463.66, 487.32, 510.98, 534.37];
  for (let q = 0; q < 40; q += 1) LETTERS.forEach((ch, i) =>
    add('part1', q, 0, ch, choices[Math.floor(q / 10) * 4 + i], 309.1 + (q % 10) * 14.18));
  const tf = [64.18, 87.44, 111.23, 134.92, 196.78, 220.76, 244.26, 267.96, 330.3, 353.85, 377.78, 401.18, 463.24, 486.93, 510.44, 534.37];
  for (let q = 0; q < 8; q += 1) for (let i = 0; i < 4; i += 1) TF.forEach((ch, j) =>
    add('part2', q, i, ch, tf[q * 2 + j], 508.5 + i * 14.17));
  for (let q = 0; q < 6; q += 1) {
    for (let slot = 0; slot < 4; slot += 1) {
      const x = 60.92 + q * 85.038 + slot * 14.172;
      if (slot === 0) add('part3', q, slot, '-', x, 615.6);
      if (slot === 1 || slot === 2) add('part3', q, slot, ',', x, 631.4);
      DIGITS.forEach((ch, d) => add('part3', q, slot, ch, x, 647.2 + 15.8 * d));
    }
  }
  const { label, hint } = SHEET_KINDS['bgd-2025'];
  return { kind: 'bgd-2025', label, hint, markers, bubbles, labels: [], suppressPrintColor: true };
}

/** Chỗ ghi họ tên và lớp: dòng chấm dừng trước cột số của lưới Mã đề (x = 58). */
function nameLines(label) {
  label(14, 33, 'Họ và tên:', { size: 3.4 });
  label(14, 41, '.'.repeat(45), { size: 3.4 });
  label(14, 49, `Lớp: ${'.'.repeat(35)}`, { size: 3.4 });
}

/** Chữ số ở mép trái hai lưới Mã đề và SBD để biết mỗi hàng là số mấy. */
function digitRows(label) {
  DIGITS.forEach((digit, row) => {
    for (const x of [60, 142]) label(x, 33.8 + row * 4.35, digit, { size: 2.1, align: 'right' });
  });
}

/** Tên hàng (0–9 và dấu phẩy) ở mép trái một câu Phần III. */
function part3Rows(label, x, gy0, gdy) {
  PART3_CHARS.forEach((ch, r) => label(x, gy0 + r * gdy + 0.7, ch, { size: 2, align: 'right', alpha: 0.85 }));
}

/** Đầu cột một ý Phần II: "a)" rồi Đ, S ngay trên hai ô tô. */
function ideaHead(label, i, xD, xS, y, size) {
  label(xD - 3.7, y, `${String.fromCharCode(97 + i)})`, { size, align: 'center', alpha: 0.8 });
  label(xD, y, TF[0], { size, align: 'center', alpha: 0.65 });
  label(xS, y, TF[1], { size, align: 'center', alpha: 0.65 });
}

/**
 * Đầu phiếu chung cho các mẫu mới: tiêu đề, họ tên, lớp, SBD 8 chữ số, mã đề
 * 3 hoặc 4 chữ số (cùng vị trí với phiếu 3 phần sẵn có).
 */
function buildHeader(add, label, title, subtitle, codeDigits = 4) {
  label(105, 20, 'PHIẾU TRẢ LỜI TRẮC NGHIỆM', { size: 4.2, bold: true, align: 'center' });
  label(105, 25.4, subtitle, { size: 2.5, align: 'center', alpha: 0.72 });
  nameLines(label);

  label(168, 30, 'SỐ BÁO DANH', { size: 2.3, align: 'center', alpha: 0.8 });
  for (let c = 0; c < 8; c += 1) {
    for (let r = 0; r < DIGITS.length; r += 1) {
      add('sbd', null, c, DIGITS[r], 148 + c * 6, 33 + r * 4.35);
    }
  }

  digitRows(label);
  label(66 + (codeDigits - 1) * 3.5, 30, `MÃ ĐỀ (${codeDigits} SỐ)`, { size: 2.3, align: 'center', alpha: 0.8 });
  for (let c = 0; c < codeDigits; c += 1) {
    for (let r = 0; r < DIGITS.length; r += 1) {
      add('code', null, c, DIGITS[r], 66 + c * 7, 33 + r * 4.35);
    }
  }
  void title;
}

/**
 * Trắc nghiệm thuần 5 lựa chọn A–E (mc-20-5, mc-40-5, mc-60-5, mc-100-5).
 *  20 câu: 2 cột × 10 dòng — 40/60/100 câu: 4 cột.
 */
function buildMc(kind) {
  const meta = SHEET_KINDS[kind];
  const count = meta.count;
  const bubbles = [];
  const labels = [];
  const add = (section, q, slot, char, x, y) =>
    bubbles.push({ section, q, slot, char, x, y, r: BUBBLE.r });
  const label = (x, y, text, o = {}) =>
    labels.push({
      x,
      y,
      text,
      size: o.size ?? 3,
      bold: !!o.bold,
      align: o.align ?? 'left',
      alpha: o.alpha ?? 1,
    });

  buildHeader(add, label, meta.name, `${count} câu · 5 lựa chọn A–E · mã đề 4 số`);

  label(14, 78.3, `PHẦN I. TRẮC NGHIỆM — ${count} câu (5 lựa chọn A–E)`, { size: 3.1, bold: true });
  label(14, 83.2, 'Mỗi câu chọn một đáp án A, B, C, D hoặc E. Tô kín một ô mỗi dòng.', {
    size: 2.4,
    alpha: 0.7,
  });

  const cols = count <= 20 ? 2 : 4;
  const rows = count / cols;
  const y0 = 92;
  const dy = rows <= 10 ? 14 : rows <= 15 ? 12.4 : 7.4;
  const pitch = cols === 2 ? 6.6 : 5.6;

  for (let c = 0; c < cols; c += 1) {
    const x = cols === 2 ? 40 + c * 92 : 14 + c * 46.5;
    const bubX = x + (cols === 2 ? 10 : 8.5);
    for (let k = 0; k < 5; k += 1) {
      label(bubX + k * pitch, 88.0, LETTERS5[k], { size: 2.1, align: 'center', alpha: 0.6 });
    }
    for (let r = 0; r < rows; r += 1) {
      const q = c * rows + r;
      const y = y0 + r * dy;
      label(x + (cols === 2 ? 6 : 5.8), y + 1, String(q + 1), { size: 2.4, align: 'right', alpha: 0.9 });
      for (let k = 0; k < 5; k += 1) {
        add('part1', q, 0, LETTERS5[k], bubX + k * pitch, y);
      }
    }
  }

  const lastY = y0 + (rows - 1) * dy;
  label(14, Math.min(277, lastY + 13), 'Hướng dẫn: tô kín một ô mỗi câu, tẩy sạch nếu đổi đáp án. Không gấp phiếu.', {
    size: 2.4,
    alpha: 0.7,
  });

  return { kind, label: meta.label, hint: meta.hint, markers: MARKERS, bubbles, labels };
}

/**
 * Ba phần kiểu TNMaker: QM 2025 (40/8/6), QM 40·16·12, UnT THPT 2025
 * (40/8/6), UnT 30·8·10. Tất cả dùng mã đề 4 số, 4 đáp án A–D.
 */
function buildBig3(kind) {
  const meta = SHEET_KINDS[kind];
  const { part1: p1, part2: p2, part3: p3 } = meta.parts;
  // Bản 40/16/12 dày đặc: thu nhỏ bong bóng + khoảng dòng để vẫn nằm gọn trong A4.
  const dense = p2 > 8 || p3 > 10;
  const bubbles = [];
  const labels = [];
  const add = (section, q, slot, char, x, y, r = BUBBLE.r, sampleScale = 1) => {
    const b = { section, q, slot, char, x, y, r };
    if (sampleScale !== 1) b.sampleScale = sampleScale;
    bubbles.push(b);
  };
  const addP3 = (q, d, char, x, y) => add('part3', q, d, char, x, y, 1.5, 0.7);
  const label = (x, y, text, o = {}) =>
    labels.push({
      x,
      y,
      text,
      size: o.size ?? 3,
      bold: !!o.bold,
      align: o.align ?? 'left',
      alpha: o.alpha ?? 1,
    });

  buildHeader(
    add,
    label,
    meta.name,
    `${p1} trắc nghiệm · ${p2} đúng/sai · ${p3} trả lời ngắn · mã đề 4 số`
  );

  // ---------- Phần I ----------
  const hSize = dense ? 2.8 : 3.0;
  label(14, dense ? 77.6 : 77.2, `PHẦN I. TRẮC NGHIỆM — ${p1} câu`, { size: hSize, bold: true });
  if (!dense) {
    label(14, 81.0, 'Mỗi câu 4 lựa chọn A–D. Tô kín một ô mỗi dòng.', { size: 2.2, alpha: 0.7 });
  }
  {
    const cols = p1 === 30 ? 3 : 4;
    const rows = p1 / cols;
    const y0 = dense ? 84.2 : 87.0;
    const dy = dense ? 4.6 : 5.6;
    const pitch = dense ? 5.3 : 6.2;
    const r = dense ? 1.6 : BUBBLE.r;
    const scale = dense ? 0.72 : 1;
    const firstBub = dense ? 8 : 9;
    const colW = 182 / cols;
    const blockW = dense ? 26 : 30;
    const baseX = 14 + (colW - blockW) / 2;
    for (let c = 0; c < cols; c += 1) {
      const x = baseX + c * colW;
      for (let k = 0; k < 4; k += 1) {
        label(x + firstBub + k * pitch, y0 - 3.4, LETTERS[k], {
          size: dense ? 2.0 : 2.1,
          align: 'center',
          alpha: 0.6,
        });
      }
      for (let row = 0; row < rows; row += 1) {
        const q = c * rows + row;
        const y = y0 + row * dy;
        label(x + (dense ? 5.4 : 6), y + 1, String(q + 1), {
          size: dense ? 2.1 : 2.4,
          align: 'right',
          alpha: 0.9,
        });
        for (let k = 0; k < 4; k += 1) {
          add('part1', q, 0, LETTERS[k], x + firstBub + k * pitch, y, r, scale);
        }
      }
    }
  }

  // ---------- Phần II ----------
  {
    const y0 = dense ? 140.8 : 155.4;
    const rowDy = dense ? 5.2 : 7.2;
    const r = dense ? 1.6 : BUBBLE.r;
    const scale = dense ? 0.72 : 1;
    label(14, dense ? 130.6 : 143.6, `PHẦN II. ĐÚNG / SAI — ${p2} câu`, { size: hSize, bold: true });
    label(
      14,
      dense ? 134.4 : 147.4,
      'Mỗi câu 4 ý a–d (Đ = Đúng, S = Sai). Thang điểm: 1 ý 0,1 · 2 ý 0,25 · 3 ý 0,5 · 4 ý 1,0',
      { size: dense ? 2.1 : 2.2, alpha: 0.7 }
    );

    const cols = 2;
    const rows = Math.ceil(p2 / cols);
    const blockPitch = dense ? 91 : 84;
    const blockX = dense ? 27 : 28;
    const ideaPitch = dense ? 14.5 : 15;
    const ideaStart = dense ? 10 : 12;
    const dxD = dense ? 4.3 : 4.5;
    const dxS = dense ? 9.7 : 10.5;

    for (let c = 0; c < cols; c += 1) {
      const x0 = blockX + c * blockPitch;
      for (let i = 0; i < 4; i += 1) {
        const ix = x0 + ideaStart + i * ideaPitch;
        ideaHead(label, i, ix + dxD, ix + dxS, dense ? 137.8 : 151.6, dense ? 1.9 : 2.1);
      }
      for (let row = 0; row < rows; row += 1) {
        const q = c * rows + row;
        if (q >= p2) break;
        const y = y0 + row * rowDy;
        label(x0, y + 0.9, `Câu ${p1 + 1 + q}`, { size: dense ? 2.1 : 2.3 });
        for (let i = 0; i < 4; i += 1) {
          const ix = x0 + ideaStart + i * ideaPitch;
          add('part2', q, i, TF[0], ix + dxD, y, r, scale);
          add('part2', q, i, TF[1], ix + dxS, y, r, scale);
        }
      }
    }
  }

  // ---------- Phần III ----------
  {
    const perRow = 6;
    const pitch = 29.8;
    const groups = Math.ceil(p3 / perRow);
    const twoGroups = groups > 1;
    const startY = dense ? 183.8 : 186.0;

    label(14, startY, `PHẦN III. TRẢ LỜI NGẮN — ${p3} câu`, { size: hSize, bold: true });
    label(14, startY + (dense ? 3.6 : 3.6), 'Ghi kết quả vào 4 cột; dùng hàng "," cho dấu thập phân.', {
      size: dense ? 2.0 : 2.2,
      alpha: 0.7,
    });

    const gdy = dense ? 3.8 : twoGroups ? 3.7 : 4.15;
    let gy0 = startY + (dense ? 8.7 : 9.7);
    const labelGap = dense ? 4.2 : 4.7;

    for (let g = 0; g < groups; g += 1) {
      const first = g * perRow;
      const count = Math.min(perRow, p3 - first);
      const baseX = 22 + ((perRow - count) * pitch) / 2;
      if (g > 0) gy0 += 10 * gdy + labelGap + 2.3;
      for (let i = 0; i < count; i += 1) {
        const q = first + i;
        const bx = baseX + i * pitch;
        label(bx + 9.3, gy0 - 2.3, `Câu ${p1 + p2 + 1 + q}`, {
          size: dense ? 1.9 : 2.2,
          align: 'center',
          alpha: 0.85,
        });
        part3Rows(label, bx - 2.8, gy0, gdy);
        for (let d = 0; d < 4; d += 1) {
          const x = bx + d * 6.2;
          for (let r = 0; r < PART3_CHARS.length; r += 1) {
            addP3(q, d, PART3_CHARS[r], x, gy0 + r * gdy);
          }
        }
      }
    }

    if (!twoGroups) {
      label(14, 254, 'Hướng dẫn: tô kín một ô mỗi hàng, tẩy sạch nếu đổi đáp án. Không gấp phiếu.', {
        size: 2.4,
        alpha: 0.7,
      });
    }
  }

  return { kind, label: meta.label, hint: meta.hint, markers: MARKERS, bubbles, labels };
}

/** Phiếu tuỳ chỉnh: vị trí mọi ô suy ra từ planCustom nên cùng tên luôn cho cùng bố cục. */
function buildCustom(kind, meta) {
  const { part1: p1, part2: p2, part3: p3 } = meta.parts;
  const { d, cols, rows, dy, y1, y2, y3 } = planCustom({ ...meta.parts, choices: meta.choices });
  const letters = meta.choices === 5 ? LETTERS5 : LETTERS;
  const pitch = d.pitch[meta.choices];
  const roomy = d.scale === 1;
  const bubbles = [];
  const labels = [];
  const add = (section, q, slot, char, x, y, r = BUBBLE.r, sampleScale = 1) => {
    const b = { section, q, slot, char, x, y, r };
    if (sampleScale !== 1) b.sampleScale = sampleScale;
    bubbles.push(b);
  };
  const label = (x, y, text, o = {}) =>
    labels.push({ x, y, text, size: o.size ?? 3, bold: !!o.bold, align: o.align ?? 'left', alpha: o.alpha ?? 1 });

  buildHeader(add, label, meta.name, meta.hint, meta.codeDigits);
  const heading = (y, text, hint) => {
    label(14, y, text, { size: 3, bold: true });
    if (roomy) label(14, y + 3.6, hint, { size: 2.2, alpha: 0.7 });
  };

  if (p1) {
    heading(y1, `PHẦN I. TRẮC NGHIỆM — ${p1} câu`, 'Mỗi câu tô kín một ô.');
    const y0 = y1 + d.head;
    const colW = 182 / cols;
    const baseX = 14 + (colW - (d.first + (letters.length - 1) * pitch + d.r)) / 2;
    for (let q = 0; q < p1; q += 1) {
      const row = q % rows;
      const x = baseX + Math.floor(q / rows) * colW;
      const y = y0 + row * dy;
      if (row === 0) {
        letters.forEach((ch, k) => label(x + d.first + k * pitch, y0 - 3.1, ch, { size: 2, align: 'center', alpha: 0.65 }));
      }
      label(x + d.num, y + 0.8, String(q + 1), { size: roomy ? 2.4 : 2.1, align: 'right', alpha: 0.9 });
      letters.forEach((ch, k) => add('part1', q, 0, ch, x + d.first + k * pitch, y, d.r, d.scale));
    }
  }

  if (p2) {
    heading(y2, `PHẦN II. ĐÚNG / SAI — ${p2} câu`, 'Mỗi câu 4 ý a–d. Đ = Đúng, S = Sai.');
    const y0 = y2 + d.head;
    const perCol = Math.ceil(p2 / 2);
    for (let q = 0; q < p2; q += 1) {
      const row = q % perCol;
      const x0 = 24 + Math.floor(q / perCol) * 88;
      const y = y0 + row * d.dy2;
      label(x0, y + 0.8, `Câu ${p1 + 1 + q}`, { size: 2.2 });
      for (let i = 0; i < 4; i += 1) {
        const xD = x0 + 16.5 + i * 15;
        if (row === 0) ideaHead(label, i, xD, xD + 6, y0 - 3.1, 2);
        add('part2', q, i, TF[0], xD, y, d.r, d.scale);
        add('part2', q, i, TF[1], xD + 6, y, d.r, d.scale);
      }
    }
  }

  if (p3) {
    label(14, y3, `PHẦN III. TRẢ LỜI NGẮN — ${p3} câu`, { size: 3, bold: true });
    label(14, y3 + 3.6, 'Ghi kết quả vào 4 cột; dùng hàng "," cho dấu thập phân.', { size: 2.2, alpha: 0.7 });
    for (let q = 0; q < p3; q += 1) {
      const gy0 = y3 + 9.7 + Math.floor(q / 6) * (10 * d.gdy + 7);
      const bx = 22 + (q % 6) * 29.8;
      label(bx + 9.3, gy0 - 2.4, `Câu ${p1 + p2 + 1 + q}`, { size: 2.1, align: 'center', alpha: 0.85 });
      part3Rows(label, bx - 2.8, gy0, d.gdy);
      for (let s = 0; s < 4; s += 1) {
        PART3_CHARS.forEach((ch, r) => add('part3', q, s, ch, bx + s * 6.2, gy0 + r * d.gdy, 1.5, 0.7));
      }
    }
  }

  label(105, 282, 'Tô kín ô, tẩy sạch nếu đổi đáp án. Không gấp phiếu.', { size: 2.3, align: 'center', alpha: 0.7 });
  return { kind, label: meta.label, hint: meta.hint, markers: MARKERS, bubbles, labels };
}
