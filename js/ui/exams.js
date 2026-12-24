import { el, icon, openModal, closeModal, toast, emptyState, field, fmtDate, fmtNum } from './common.js';
import { state, saveExam, deleteExam, setActiveExam, resultsFor, examById, duplicateExamRecord } from '../state.js';
import { cloneSections, parseChoices, subjectOfCode, totalMax } from '../grader.js';
import {
  BGD_2025_CAPACITY,
  BGD_2025_PDF,
  BGD_2025_PREVIEW,
  SHEET_GROUPS,
  STANDARD_SHEET_KINDS,
  SHEET_KINDS,
  choicesOf,
  codeDigitsOf,
  sheetBadge,
  sheetMeta,
} from '../layout.js';
import { importAnswerKeys, importCentralKeys, CENTRAL_PART_RANGES, isCentralKeySheet, normalizePart2Key, normalizeWaiverCell } from '../key-import.js';
import { readXlsx, writeXlsx } from '../xlsx.js';
import { printSheets, sheetSVG } from '../render-svg.js';
import { toCSV, parseCSV, downloadText, downloadBlob, safeName } from '../csv.js';
import { openQrTools } from './qr-tools.js';
import { ANSWER_TEXT_PREFIX, encodeAnswerText, parseAnswerText } from '../qr.js';
import { openSheetCustomizer, openTemplateGallery, openTNMakerPrint } from './templates.js';
import { TNMAKER_CATALOG, tnmakerTemplate } from '../tnmaker-catalog.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const normHead = (v) =>
  String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/\s+/g, '');
const lastFilled = (arr) => {
  const list = arr || [];
  let last = 0;
  for (let i = 0; i < list.length; i += 1) if (String(list[i] ?? '').trim()) last = i + 1;
  return last;
};

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();

const PART_LABEL = { part1: 'I', part2: 'II', part3: 'III' };
const PARTS = Object.keys(PART_LABEL);

async function readExcelKeys(file, sections, kind, central) {
  if (!/\.x(?:lsx|lsm)$/i.test(file.name) || file.size > 8 * 1024 * 1024) throw new Error('Chọn tệp .xlsx/.xlsm không quá 8 MB.');
  const sheets = await readXlsx(await file.arrayBuffer());
  if (central) return importCentralKeys(sheets, { codeDigits: 4 });
  if (isCentralKeySheet(sheets)) throw new Error('Bảng Câu\\Mã đề cần bài có tuỳ chọn “Chấm tập trung (Limited)”.');
  return importAnswerKeys(sheets, sections, { codeDigits: codeDigitsOf(kind) });
}

function openKeyTextDialog({ title, fieldLabel, read, action, actionLabel, extra, readonly = false }) {
  const heading = el('h2', { id: 'kg-key-text-title', text: title });
  const input = el('textarea', {
    class: 'textarea', rows: 5, spellcheck: 'false', autocomplete: 'off',
    autocapitalize: 'off', autofocus: !readonly, readonly,
    placeholder: readonly ? '' : ANSWER_TEXT_PREFIX,
  });
  const status = el('p', { role: 'status', class: 'muted small' });
  const preview = el('ul', { class: 'kg-key-text-preview', 'aria-label': 'Mã đề và số câu có đáp án' });
  const run = el('button', { type: 'button', class: 'btn btn-primary', text: actionLabel, disabled: true });
  const share = readonly && typeof navigator.share === 'function'
    ? el('button', { type: 'button', class: 'btn', text: 'Chia sẻ', disabled: true }) : null;
  let entries = null;
  function enableActions(enabled) {
    run.disabled = !enabled;
    if (share) share.disabled = !enabled;
  }
  function update() {
    entries = null;
    enableActions(false);
    preview.replaceChildren();
    status.textContent = '';
    if (!input.value.trim()) return;
    try {
      const result = read(input.value);
      entries = result.entries;
      for (const { code, answers } of entries) {
        const counts = PARTS.map((part) => `${PART_LABEL[part]}: ${answers[part].filter(Boolean).length}`);
        preview.append(el('li', { text: `Mã ${code} — ${counts.join(' · ')}` }));
      }
      status.textContent = result.notice || `Đã nhận ${entries.length} mã đề.`;
      enableActions(true);
    } catch (error) { status.textContent = error.message; }
  }
  const close = el('button', { type: 'button', class: 'btn', text: 'Đóng', onclick: () => dialog.close() });
  const dialog = el('dialog', { class: 'kg-create kg-key-text-dialog', 'aria-labelledby': heading.id },
    el('header', { class: 'kg-dialog-head' }, heading),
    el('div', { class: 'kg-dialog-body form-grid' },
      extra?.({ input, status, update }),
      field(fieldLabel, input, readonly
        ? 'Chuỗi chứa đáp án, không được mã hóa bảo mật. Chỉ gửi cho người phụ trách chấm.'
        : 'Dán nguyên chuỗi KGKEY1: nhận được. Ứng dụng không tự lưu khi dán.'), status, preview),
    el('footer', { class: 'kg-dialog-foot btn-row' }, close, share, run));
  if (share) {
    share.addEventListener('click', async () => {
      if (!entries) return;
      try { await navigator.share({ text: input.value }); }
      catch (error) {
        if (error.name !== 'AbortError') status.textContent = 'Không mở được chia sẻ. Hãy chép chuỗi rồi gửi qua ứng dụng nhắn tin.';
      }
    });
  }
  run.addEventListener('click', async () => {
    if (!entries) return;
    try {
      if (await action({ text: input.value, entries, input, status })) dialog.close();
    } catch (error) { status.textContent = error.message; }
  });
  input.addEventListener('input', update);
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.getElementById('modal-root').append(dialog);
  dialog.showModal();
  return { input, update };
}

async function copyKeyText({ text, input, status }) {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = 'Đã chép mã đáp án.';
  } catch {
    input.focus();
    input.select();
    input.setSelectionRange(0, text.length);
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { /* use system selection */ }
    status.textContent = copied ? 'Đã chép mã đáp án.' : 'Chuỗi đã được chọn. Dùng Sao chép trên thiết bị để chép.';
  }
  return false;
}

export function emptyKey(sections) {
  return {
    part1: Array(sections.part1.count).fill(''),
    part2: Array(sections.part2.count).fill(''),
    part3: Array(sections.part3.count).fill(''),
  };
}

const normPart1 = (v) => {
  const waived = normalizeWaiverCell(v);
  if (waived === '*') return '*';
  const text = String(waived || '').trim().toUpperCase().replace(/[\s,;]+/g, '');
  if (text === '*') return '*';
  return [...parseChoices(text)].join('|');
};

const normPart2 = (v) => normalizePart2Key(v).replace(/[^ĐS*-]/g, '').slice(0, 4);

function parseCodes(text) {
  const seen = new Set();
  return String(text || '')
    .split(/[,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s && !seen.has(s) && seen.add(s));
}

function parseKeyPaste(text, sections, mode, central = false) {
  const out = emptyKey(sections);
  let count = 0;
  const p1 = sections.part1.count;
  const p2 = sections.part2.count;
  const p3 = sections.part3.count;
  const R = CENTRAL_PART_RANGES;
  const assign = (num, val) => {
    if (central) {
      // Chấm tập trung: vị trí câu cố định như bảng “Câu\Mã đề” (1–40, 41–48, 49–56).
      let part = null;
      let idx = -1;
      let normFn = null;
      if (num >= R.part1[0] && num <= R.part1[1]) { part = 'part1'; idx = num - R.part1[0]; normFn = normPart1; }
      else if (num >= R.part2[0] && num <= R.part2[1]) { part = 'part2'; idx = num - R.part2[0]; normFn = normPart2; }
      else if (num >= R.part3[0] && num <= R.part3[1]) { part = 'part3'; idx = num - R.part3[0]; normFn = (v) => String(v).trim(); }
      if (!part || idx < 0 || idx >= sections[part].count) return false;
      const v = normFn(val);
      if (!v) return false;
      out[part][idx] = v;
      return true;
    }
    if (num >= 1 && num <= p1) {
      const v = normPart1(val);
      if (!v) return false;
      out.part1[num - 1] = v;
      return true;
    }
    if (num <= p1 + p2) {
      const v = normPart2(val);
      if (!v) return false;
      out.part2[num - p1 - 1] = v;
      return true;
    }
    if (num <= p1 + p2 + p3) {
      const v = String(val).trim();
      if (!v) return false;
      out.part3[num - p1 - p2 - 1] = v;
      return true;
    }
    return false;
  };
  const maxQ = central ? R.part3[1] : p1 + p2 + p3;

  if (mode === 'sequential') {
    const tokens = String(text || '')
      .split(/[\s;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    let num = 1;
    for (const token of tokens) {
      if (assign(num, token)) count += 1;
      num += 1;
      if (num > maxQ) break;
    }
    return { key: out, count };
  }

  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let m = line.match(/^(?:câu|cau)\s*(\d{1,3})\s*[.):=\-–]?\s*(.+)$/i);
    if (!m) m = line.match(/^(\d{1,3})\s*[.):=\-–]\s*(.+)$/);
    if (!m) m = line.match(/^(\d{1,3})\s+(.+)$/);
    if (!m) m = line.match(/^(\d{1,3})([A-EĐS*].*)$/);
    if (!m) continue;
    if (assign(Number(m[1]), m[2])) count += 1;
  }
  return { key: out, count };
}

function openPasteDialog(sections, onApply, central = false) {
  const textarea = el('textarea', {
    class: 'textarea',
    rows: 8,
    placeholder: central
      ? 'Mỗi dòng: số câu + đáp án (vị trí câu như bảng Câu\\Mã đề)\n1 A\n2 C\n41 ĐSĐS\n49 1,5'
      : 'Mỗi dòng: số câu + đáp án\n1 A\n2 C\n19 ĐSĐS\n23 1,5',
    spellcheck: 'false',
  });

  const mode = el('select', {}, el('option', { value: 'numbered', text: 'Có số câu (khuyến nghị)' }), el('option', { value: 'sequential', text: 'Theo thứ tự, không số' }));
  const error = el('p', { role: 'alert', class: 'kg-form-error' });

  const body = el('div', { class: 'form-grid' });
  body.append(field('Cách dán', mode, central ? 'Phần I: câu 1–40, Phần II: câu 41–48, Phần III: câu 49–56.' : 'Chọn “Theo thứ tự” nếu bạn dán lần lượt đáp án từ câu 1.'), field('Nội dung', textarea), error);

  const footer = el('div', { class: 'btn-row' });
  footer.append(
    el('button', { type: 'button', class: 'btn', text: 'Huỷ', onclick: () => dialog.close() }),
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      text: 'Điền vào mã đang chọn',
      onclick: () => {
        const { key, count } = parseKeyPaste(textarea.value, sections, mode.value, central);
        if (!count) {
          error.textContent = 'Không nhận ra đáp án nào. Kiểm tra lại định dạng.';
          return;
        }
        onApply(key, count);
        dialog.close();
      },
    })
  );

  const title = el('h2', { id: 'kg-paste-title', text: 'Dán nhanh đáp án' });
  const dialog = el('dialog', { class: 'kg-create', 'aria-labelledby': title.id },
    el('header', { class: 'kg-dialog-head' }, title),
    el('div', { class: 'kg-dialog-body' }, body),
    el('footer', { class: 'kg-dialog-foot' }, footer));
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.getElementById('modal-root').append(dialog);
  dialog.showModal();
}

function openPrintDialog(exam) {
  if (sheetMeta(exam.sheetKind)?.sourceUrl) return openTNMakerPrint(exam.sheetKind);
  if (exam.sheetKind === 'bgd-2025') {
    openModal({ title: 'In phiếu gốc Bộ GDĐT 2025', body: el('div', { class: 'form-grid' },
      el('p', { text: 'Mở PDF gốc rồi in khổ A4 ở kích thước thực (100%). Trang 1 là mặt phiếu, trang 2 là hướng dẫn. Chỉ tô các câu có trong đề.' }),
      originalSheetLink()) });
    return;
  }
  const copies = el('input', { type: 'number', min: 1, max: 300, value: state.settings.defaultCopies || 40 });
  const code = el('select', {}, el('option', { value: '', text: 'Không in mã đề' }), ...(exam.codes || []).map((c) => el('option', { value: c, text: `Mã ${c}` })));

  const body = el('div', { class: 'form-grid' });
  body.append(
    field('Số bản in', copies),
    field('Mã đề in trên đầu phiếu', code),
    el('p', { class: 'hint-box', text: 'In đúng 100% trên giấy A4 dọc. Mẫu in giữ nguyên; nếu tắt phần nào, không tô phần đó. Tổng điểm lấy từ cài đặt của bài.' })
  );

  const footer = el('div', { class: 'btn-row' });
  footer.append(
    el('button', { type: 'button', class: 'btn', text: 'Huỷ', onclick: () => closeModal() }),
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      html: icon('print', 18) + '<span>Mở hộp thoại in</span>',
      onclick: () => {
        try {
          printSheets(
            { ...exam, sheetKind: exam.sheetKind },
            {
              copies: Number(copies.value) || 1,
              code: code.value,
              teacher: state.settings.teacher,
              school: state.settings.school,
            }
          );
          closeModal();
        } catch (err) {
          toast(err.message, 'err', 5000);
        }
      },
    })
  );

  openModal({ title: 'In phiếu trả lời', subtitle: `${exam.name} · ${sheetBadge(exam.sheetKind)}`, body, footer });
}

const SHEETS = Object.fromEntries(Object.entries(SHEET_KINDS).map(([kind, meta]) => [kind, meta.label]));
const originalSheetLink = () => el('a', {
  class: 'kg-reference', href: BGD_2025_PDF, target: '_blank', rel: 'noopener noreferrer',
  text: 'Mở PDF phiếu gốc Bộ GDĐT ↗',
});

const previewFor = (kind) => {
  const template = tnmakerTemplate(kind);
  if (template) return el('img', { src: template.preview, alt: template.name, loading: 'lazy', decoding: 'async',
    width: 480, height: Math.round(480 * template.height / template.width) });
  if (kind === 'bgd-2025') return el('img', { src: BGD_2025_PREVIEW, alt: 'Phiếu gốc Bộ GDĐT 2025', loading: 'lazy' });
  return el('div', { class: 'kg-prev-svg', html: sheetSVG(kind, { showFooter: false }) });
};

const partsLine = (sections) => {
  const used = Object.keys(PART_LABEL).filter((part) => sections[part].count > 0);
  return used.length
    ? `Phần ${used.map((part) => `${PART_LABEL[part]} ${sections[part].count}`).join(' · ')} câu`
    : 'Chưa bật phần nào';
};

const isCustom = (kind) => sheetMeta(kind)?.layout === 'custom';

/** New exams can use any layout with a working OMR reader. */
export function openExamEditor(examId = null, onSaved = () => {}, sheetKind = null) {
  if (examId) return openAnswerEditor(examId, onSaved);
  const explicitKind = sheetMeta(sheetKind) ? sheetKind : null;
  let currentKind = explicitKind || 'bgd-2025';
  let prevKind = currentKind;
  let picked = true;
  let pickGroup = sheetMeta(currentKind).group;
  let pickDigits = codeDigitsOf(currentKind);
  let pickChoices = choicesOf(currentKind).length;

  // Giữ giá trị người dùng đã nhập khi chuyển qua lại giữa hai màn.
  const nameInput = el('input', { type: 'text', maxlength: 120, placeholder: 'Thi thử THPT lần 1', autocomplete: 'off' });
  const classInput = el('input', { type: 'text', maxlength: 60, placeholder: '12A1', autocomplete: 'off', list: 'kg-exam-classes' });
  const classes = [...new Set(state.students.map((s) => s.className).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  const classList = el('datalist', { id: 'kg-exam-classes' }, ...classes.map((value) => el('option', { value, text: value })));
  const central = el('input', { type: 'checkbox', class: 'kg-tnm-switch', role: 'switch', 'aria-label': 'Chấm tập trung (Limited)' });
  const essay = el('input', { type: 'checkbox', class: 'kg-tnm-switch', role: 'switch', 'aria-label': 'Phần Tự luận' });
  nameInput.addEventListener('input', () => nameInput.setCustomValidity(''));

  const title = el('h2', { id: 'kg-create-title', text: 'Chọn mẫu phiếu' });
  const back = el('button', { type: 'button', class: 'kg-tnm-back', 'aria-label': 'Đóng', html: icon('arrow-left', 20) });
  const bar = el('div', { class: 'kg-tnm-bar' }, back, title);
  const head = el('header', { class: 'kg-tnm-head' }, bar);
  const host = el('div', { class: 'kg-tnm-host' });
  const dialog = el('dialog', { class: 'kg-create kg-tnm', 'aria-labelledby': title.id }, head, host);
  let busy = false;
  dialog.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.getElementById('modal-root').append(dialog);
  dialog.showModal();

  const row = (label, input) => el('label', { class: 'kg-field' }, el('span', { text: label }), input);

  function showPicker() {
    title.textContent = 'Chọn mẫu phiếu';
    back.setAttribute('aria-label', 'Quay lại tạo bài');
    back.onclick = () => showSetup();
    const itemsOf = () => [
      ...(pickGroup === 'TN' || pickGroup === 'UNT' ? [['bgd-2025', sheetMeta('bgd-2025')]] : []),
      ...Object.entries(SHEET_KINDS).filter(([, meta]) => meta.legacy && meta.group === pickGroup),
      ...TNMAKER_CATALOG.flatMap((template) => {
        const { id, kind } = template;
        const group = id.startsWith('QM_') ? 'QM' : /^(UNT|HSG)_/.test(id) ? 'UNT' : 'TN';
        const meta = STANDARD_SHEET_KINDS[kind];
        if (group !== pickGroup && !(id === 'TN_2025_3MD' && pickGroup === 'QM')) return [];
        return [[kind, meta ?? {
          name: template.name, desc: 'Chỉ xem / in',
          codeDigits: /4MD|_Official$/.test(id) ? 4 : 3, choices: id.includes('5DA') ? 5 : 4,
        }]];
      }),
    ];
    const hasDigits = (d) => itemsOf().some(([, meta]) => meta.codeDigits === d);
    const hasChoices = (c) => itemsOf().some(([, meta]) => meta.codeDigits === pickDigits && meta.choices === c);
    if (!hasDigits(pickDigits)) pickDigits = hasDigits(4) ? 4 : 3;
    if (!hasChoices(pickChoices)) pickChoices = hasChoices(4) ? 4 : 5;
    const items = itemsOf().filter(([, meta]) => meta.codeDigits === pickDigits && meta.choices === pickChoices);

    const groups = SHEET_GROUPS.filter((g) => Object.values(SHEET_KINDS).some((meta) => meta.group === g.id));
    const tabs = el('div', { class: 'kg-pick-tabs', role: 'tablist', 'aria-label': 'Nhóm mẫu phiếu' },
      ...groups.map((g) => el('button', {
        type: 'button', role: 'tab', class: 'kg-pick-tab',
        'aria-selected': String(g.id === pickGroup),
        text: g.label,
        onclick: () => { if (pickGroup !== g.id) { pickGroup = g.id; showPicker(); } },
      })));

    const seg = (label, options, value, available, onPick) => el('div', { class: 'kg-pick-filter' },
      el('small', { text: label }),
      el('div', { class: 'kg-pick-seg' }, ...options.map(([v, text]) => el('button', {
        type: 'button',
        class: 'kg-pick-chip',
        'aria-pressed': String(v === value),
        disabled: !available(v),
        onclick: () => { if (v !== value) onPick(v); },
      }, el('span', { class: 'kg-chip-tick', 'aria-hidden': 'true' }), el('span', { text })))));

    const grid = el('div', { class: 'kg-pick-grid' }, ...items.map(([kind, meta]) => el('button', {
      type: 'button',
      class: `kg-pick-card${picked && kind === currentKind ? ' is-on' : ''}`,
      dataset: { kind },
      'aria-pressed': String(picked && kind === currentKind),
      onclick: () => {
        if (!sheetMeta(kind)) { openTNMakerPrint(kind); return; }
        picked = true; currentKind = prevKind = kind; showSetup();
      },
    },
      el('span', { class: 'kg-pick-check', 'aria-hidden': 'true', html: icon('check', 14) }),
      el('span', { class: 'kg-pick-prev', 'aria-hidden': 'true' }, previewFor(kind)),
      el('b', { text: meta.name }),
      el('small', { text: meta.sourceUrl ? `${meta.desc} · TNMaker` : meta.desc })
    )));

    head.replaceChildren(bar, tabs);
    host.replaceChildren(el('div', { class: 'kg-pick' },
      el('p', { class: 'muted small', text: 'Chọn đúng mẫu trên giấy. Mẫu “Chỉ xem / in” chưa bật chấm.' }),
      el('div', { class: 'kg-pick-filters' },
        seg('MÃ ĐỀ', [[3, '3 số'], [4, '4 số']], pickDigits, hasDigits, (v) => { pickDigits = v; showPicker(); }),
        seg('ĐÁP ÁN', [[4, '4'], [5, '5']], pickChoices, hasChoices, (v) => { pickChoices = v; showPicker(); })),
      grid));
  }

  function showSetup() {
    title.textContent = 'Tạo bài chấm';
    back.setAttribute('aria-label', 'Đóng');
    back.onclick = () => { if (!busy) dialog.close(); };
    head.replaceChildren(bar);

    const kind = currentKind;
    const meta = sheetMeta(kind);
    const digits = codeDigitsOf(kind);
    const choiceCount = meta.choices === 5 ? 5 : 4;
    const defaults = cloneSections(kind);
    const isCentral = central.checked;
    const error = el('p', { class: 'kg-form-error', role: 'alert' });

    const sampleLine = el('small');
    const changeBtn = el('button', {
      type: 'button',
      class: 'kg-sample-change',
      text: 'Đổi',
      disabled: isCentral,
      title: isCentral ? 'Chấm tập trung dùng cố định phiếu gốc Bộ GDĐT 2025' : 'Chọn mẫu phiếu khác',
      onclick: () => showPicker(),
    });
    const sampleCard = el('section', { class: 'kg-setup-card' },
      el('div', { class: 'kg-setup-lbl', text: 'Mẫu phiếu' }),
      el('div', { class: 'kg-sample-row' },
        el('span', { class: 'kg-sample-thumb', 'aria-hidden': 'true' }, previewFor(kind)),
        el('span', { class: 'kg-sample-meta' },
          el('b', { text: meta.name }),
          el('small', { text: `Mã đề ${digits} số · ${choiceCount} đáp án` }),
          sampleLine),
        changeBtn));
    if (kind === 'bgd-2025') sampleCard.append(el('p', { class: 'kg-reference-note' }, originalSheetLink()));
    if (meta.sourceUrl) sampleCard.append(el('p', { class: 'kg-reference-note' },
      el('a', { class: 'kg-reference', href: meta.sourceUrl, target: '_blank', rel: 'noopener noreferrer',
        text: 'Xem mẫu gốc TNMaker ↗' })));

    const infoCard = el('section', { class: 'kg-setup-card' },
      el('label', { class: 'kg-float' }, el('span', { text: 'Tên bài chấm' }), nameInput),
      el('label', { class: 'kg-float' }, el('span', { text: 'Lớp' }), classInput),
      classList);

    const controls = [];
    const partRows = [];
    const totalOut = el('output', { class: 'kg-prow-total-out' });
    const parts = Object.keys(PART_LABEL).filter((part) => defaults[part].count > 0);

    function currentSections() {
      const sec = cloneSections(kind);
      for (const c of controls) {
        const s = sec[c.part];
        if (isCentral) {
          s.count = BGD_2025_CAPACITY[c.part];
          if (c.part === 'part2') s.points = c.scoreInputs.map((input) => input.valueAsNumber);
          else s.pointsEach = c.scoreInputs[0].valueAsNumber;
          continue;
        }
        const on = c.enabled.checked;
        const count = c.countInput
          ? Math.min(Number(c.countInput.max), Math.max(1, Math.floor(Number(c.countInput.value) || 1)))
          : defaults[c.part].count;
        s.count = on ? count : 0;
        if (c.part === 'part2') s.points = c.scoreInputs.map((input) => input.valueAsNumber);
        else s.pointsEach = on && count ? (Number(c.scoreInputs[0].value) || 0) / count : 0;
      }
      return sec;
    }

    function updateTotals() {
      const sec = currentSections();
      totalOut.textContent = fmtNum(totalMax({ sections: sec }));
      sampleLine.textContent = partsLine(sec);
    }

    for (const part of parts) {
      const L = PART_LABEL[part];
      const s = defaults[part];
      const fieldset = el('fieldset', { class: 'kg-part' }, el('legend', { class: 'kg-sr', text: `Phần ${L}` }));
      const scoreInputs = (part === 'part2' ? s.points : [Number((s.count * s.pointsEach).toFixed(6))]).map((n) =>
        el('input', { type: 'number', min: 0, step: 'any', inputmode: 'decimal', required: true, value: n }));
      scoreInputs.forEach((input, i) => fieldset.append(el('label', { class: 'kg-float' },
        el('span', { text: part === 'part2' ? `Đúng ${i + 1} ý` : isCentral ? 'Điểm mỗi câu' : 'Tổng điểm' }), input)));
      scoreInputs.forEach((input) => input.addEventListener('input', updateTotals));
      const ctrl = { part, enabled: null, countInput: null, scoreInputs };
      const section = el('section', { class: 'kg-setup-card kg-setup-part' });
      if (isCentral) {
        section.append(el('div', { class: 'kg-prow' },
          el('b', { text: `Phần ${L}` }),
          el('span', { class: 'kg-prow-val', text: `tối đa ${BGD_2025_CAPACITY[part]} câu` })));
      } else {
        const enabled = el('input', { type: 'checkbox', class: 'kg-tnm-switch', role: 'switch', 'aria-label': `Dùng Phần ${L}`, checked: true });
        const limit = kind === 'bgd-2025' ? BGD_2025_CAPACITY[part] : (meta.parts?.[part] ?? s.count);
        const countInput = limit
          ? el('input', { type: 'number', inputmode: 'numeric', min: 1, max: limit, step: 1, value: s.count, required: true, 'aria-label': `Số câu Phần ${L}` })
          : null;
        section.append(el('label', { class: 'kg-prow kg-prow-switch' }, el('b', { text: `Phần ${L}` }), enabled));
        if (countInput) {
          const hint = el('small', { class: 'kg-count-error', id: `kg-limit-${part}`, role: 'status' });
          countInput.setAttribute('aria-describedby', hint.id);
          const countField = el('label', { class: `kg-float${part === 'part2' ? ' kg-part-count-wide' : ''}` },
            el('span', { text: 'Số câu' }), countInput, hint);
          fieldset.prepend(countField);
          countInput.addEventListener('input', () => {
            const over = countInput.validity.rangeOverflow;
            hint.textContent = over ? `Tối đa ${limit} câu` : '';
            countInput.setAttribute('aria-invalid', String(!countInput.validity.valid));
            updateTotals();
          });
        }
        ctrl.enabled = enabled;
        ctrl.countInput = countInput;
        enabled.addEventListener('change', () => {
          const on = enabled.checked;
          section.classList.toggle('is-off', !on);
          fieldset.hidden = fieldset.disabled = !on;
          if (countInput) countInput.disabled = !on;
          updateTotals();
        });
      }
      controls.push(ctrl);
      section.append(fieldset);
      partRows.push(section);
    }

    const totalCard = el('div', { class: 'kg-setup-card kg-prow kg-prow-total' },
      el('b', { text: 'Tổng điểm' }), totalOut);

    const centralCard = el('section', { class: 'kg-setup-card' },
      el('label', { class: 'kg-prow kg-prow-switch' }, el('b', { text: 'Chấm tập trung (Limited)' }), central),
      el('small', { class: 'kg-setup-hint', text: 'Nhiều môn, nhiều mã đề; chỉ chọn điểm mỗi câu mỗi phần. Số câu lấy theo từng mã khi nhập Excel.' }));

    const essayCard = el('section', { class: 'kg-setup-card' },
      el('label', { class: 'kg-prow kg-prow-switch' }, el('b', { text: 'Phần Tự luận' }), essay),
      el('small', { class: 'kg-setup-hint', text: 'Bật để nhập điểm tự luận cho từng bài.' }));

    const codesInput = el('input', { type: 'text', autocomplete: 'off', placeholder: digits === 4 ? '0101, 0102' : '007, 101' });
    const tolInput = el('input', { type: 'number', step: '0.001', min: '0', value: 0 });
    const advCard = el('details', { class: 'kg-setup-card kg-adv', open: isCentral },
      el('summary', { text: 'Cài đặt thêm' }), centralCard,
      el('div', { class: 'kg-adv-body' },
        el('div', {}, row('Các mã đề', codesInput),
          el('p', { class: 'kg-setup-hint', text: `Mã đề ${digits} chữ số, kể cả số 0 ở đầu. Cách nhau bằng dấu phẩy. Để trống để dùng mã ${digits === 4 ? '0101' : '101'}.` })),
        el('div', {}, row('Dung sai số (Phần III)', tolInput),
          el('p', { class: 'kg-setup-hint', text: 'VD 0.05: chấp nhận 1,45–1,55. Để 0 nếu khớp tuyệt đối.' }))));

    updateTotals();

    const submit = el('button', { type: 'submit', class: 'kg-tnm-primary', text: 'Tạo bài chấm' });
    const form = el('form', {
      class: 'kg-tnm-form',
      onsubmit: async (event) => {
        event.preventDefault();
        if (busy) return;
        error.textContent = '';
        const name = nameInput.value.trim();
        if (!name) {
          nameInput.setCustomValidity('Nhập tên bài chấm.');
          nameInput.reportValidity();
          return;
        }
        const isCentralNow = central.checked;
        if (!isCentralNow && !controls.some((c) => c.enabled.checked)) {
          error.textContent = 'Bật ít nhất một phần.';
          return;
        }
        const p2 = controls.find((c) => c.part === 'part2');
        if (p2 && (isCentralNow || p2.enabled.checked)) {
          const vals = p2.scoreInputs.map((input) => input.valueAsNumber);
          if (vals.some((v, i) => !Number.isFinite(v) || v < 0 || (i > 0 && v < vals[i - 1]))) {
            error.textContent = 'Điểm Phần II không được giảm khi số ý đúng tăng.';
            return;
          }
        }
        if (controls.some((c) => c.scoreInputs.some((input) => !Number.isFinite(input.valueAsNumber) || input.valueAsNumber < 0))) {
          error.textContent = 'Điểm không được âm.';
          return;
        }
        const codes = parseCodes(codesInput.value);
        const list = codes.length ? codes : [digits === 4 ? '0101' : '101'];
        if (list.some((code) => !new RegExp(`^\\d{${digits}}$`).test(code))) {
          advCard.open = true;
          error.textContent = digits === 4
            ? 'Mã đề của phiếu này phải có đủ 4 chữ số (ví dụ 0101).'
            : 'Phiếu này cần mã đề đúng 3 chữ số (ví dụ 007).';
          codesInput.focus();
          return;
        }
        const sections = currentSections();
        busy = true;
        submit.disabled = back.disabled = true;
        try {
          const saved = await saveExam({
            name,
            className: classInput.value.trim(),
            sheetKind: kind,
            tolerance: Math.max(0, Number(tolInput.value) || 0),
            sections,
            codes: list,
            keys: Object.fromEntries(list.map((code) => [code, emptyKey(sections)])),
            ...(isCentralNow ? { central: true, codeSections: {}, subjectNames: {} } : {}),
            ...(essay.checked ? { essay: true } : {}),
          });
          await setActiveExam(saved.id);
          dialog.close();
          onSaved(saved);
          openAnswerEditor(saved.id, onSaved);
        } catch (err) {
          busy = false;
          submit.disabled = back.disabled = false;
          error.textContent = `Không lưu được: ${err.message}`;
        }
      },
    },
      el('div', { class: 'kg-setup-scroll' }, sampleCard, infoCard, ...partRows, essayCard, advCard, error),
      el('div', { class: 'kg-tnm-btns' }, totalCard, submit));

    form.addEventListener('input', () => { error.textContent = ''; });
    host.replaceChildren(form);
  }

  central.addEventListener('change', () => {
    if (central.checked) {
      if (currentKind !== 'bgd-2025') prevKind = currentKind;
      currentKind = 'bgd-2025';
    } else {
      currentKind = sheetMeta(prevKind) ? prevKind : 'bgd-2025';
    }
    if (head.querySelector('.kg-pick-tabs')) showPicker();
    else showSetup();
  });

  if (!explicitKind) pickGroup = 'TN';
  showSetup();
}

function openAnswerEditor(examId, onSaved) {
  const source = examId ? examById(examId) : null;
  if (!source) return;
  const hasResults = resultsFor(source.id).length > 0;

  const draft = JSON.parse(JSON.stringify(source));
  const isCentralExam = !!draft.central;
  draft.codeSections = Object.assign(Object.create(null), draft.codeSections || {});
  draft.subjectNames = Object.assign(Object.create(null), draft.subjectNames || {});

  draft.codes = Array.isArray(draft.codes) && draft.codes.length ? draft.codes : [codeDigitsOf(draft.sheetKind) === 4 ? '0101' : '101'];
  draft.keys = Object.assign(Object.create(null), draft.keys);
  for (const c of draft.codes) {
    if (!draft.keys[c]) draft.keys[c] = emptyKey(draft.sections);
  }

  let selectedCode = draft.codes[0];
  let editingKey = false;

  const nameInput = el('input', { type: 'text', value: draft.name, placeholder: 'VD: Kiểm tra giữa kỳ I — Hóa 12', autocomplete: 'off' });
  const classInput = el('input', { type: 'text', value: draft.className, placeholder: 'VD: 12A1', autocomplete: 'off' });
  const kindSelect = el(
    'select',
    { disabled: hasResults || isCentralExam },
    ...Object.entries(SHEETS).map(([value, text]) => el('option', { value, text })),
    // Phiếu tuỳ chỉnh không có trong danh sách mẫu sẵn.
    ...(SHEETS[draft.sheetKind] ? [] : [el('option', { value: draft.sheetKind, text: sheetMeta(draft.sheetKind)?.label ?? sheetBadge(draft.sheetKind) })])
  );
  kindSelect.value = draft.sheetKind;

  const tolInput = el('input', { type: 'number', step: '0.001', min: '0', value: draft.tolerance ?? 0 });
  const codesInput = el('input', { type: 'text', value: draft.codes.join(', '), autocomplete: 'off' });
  const codeHint = el('p', { class: 'muted small' });
  function updateCodeHint() {
    if (isCentralExam) {
      codesInput.placeholder = '0111, 0104, 0212…';
      codeHint.textContent = 'Mã đề 4 chữ số, 2 chữ số đầu là mã môn (01, 02…). Không giới hạn số mã đề; mỗi mã có bộ câu riêng.';
      return;
    }
    const threeDigits = codeDigitsOf(draft.sheetKind) === 3;
    const official = !threeDigits && (draft.sheetKind === 'bgd-2025' || !!sheetMeta(draft.sheetKind)?.sourceUrl
      || isCustom(draft.sheetKind));
    codesInput.placeholder = official ? '0101, 0102' : threeDigits ? '007, 101' : '101, 102';
    codeHint.textContent = official
      ? 'Nhập đủ 4 chữ số, kể cả số 0 ở đầu. Cách nhau bằng dấu phẩy.'
      : threeDigits ? 'Nhập đúng 3 chữ số, kể cả số 0 ở đầu. Cách nhau bằng dấu phẩy.'
        : 'Cách nhau bằng dấu phẩy. Mỗi mã có bộ đáp án riêng.';
  }
  updateCodeHint();

  const tabHost = el('div', { class: 'code-tabs' });
  const keyHost = el('div', { class: 'key-editor' });
  const keySummary = el('span', { class: 'muted', role: 'status' });
  const excelInput = el('input', {
    type: 'file',
    accept: '.xlsx,.xlsm',
    'aria-label': isCentralExam ? 'Chọn tệp Excel đáp án tổng hợp (Câu\\Mã đề)' : 'Chọn tệp đáp án SmartTest hoặc YoungMix',
  });
  const excelStatus = el('p', { role: 'status', class: 'muted' });
  const editorStatus = el('p', { role: 'status', class: 'kg-form-error' });

  const body = el('div', { class: 'exam-editor' });

  const info = el('div', { class: 'form-grid cols-2' });
  if (isCentralExam) {
    info.append(el('p', {
      class: 'hint-box',
      style: { gridColumn: '1 / -1' },
      text: 'Chấm tập trung (Limited): mã đề 4 chữ số, 2 chữ số đầu là mã môn. Câu 1–40 Phần I, 41–48 Phần II, 49–56 Phần III; câu không dùng để trắng.',
    }));
  }
  const subjectHost = el('div', { class: 'kg-subjects', style: { gridColumn: '1 / -1' } });
  info.append(
    field('Tên kỳ thi', nameInput),
    field('Lớp', classInput),
    field('Loại phiếu', kindSelect, isCentralExam
      ? 'Chấm tập trung dùng phiếu gốc Bộ GDĐT 2025 (tối đa 40/8/6 câu).'
      : hasResults ? 'Đã có bài chấm nên không đổi được loại phiếu.' : 'Đổi loại phiếu sẽ đặt lại đáp án.'),
    field('Dung sai số (Phần III)', tolInput, 'VD 0.05: chấp nhận 1,45–1,55. Để 0 nếu khớp tuyệt đối.'),
    el('div', {}, field('Các mã đề', codesInput), codeHint),
    subjectHost
  );
  function renderSubjects() {
    subjectHost.replaceChildren();
    if (!isCentralExam) return;
    const prefixes = [...new Set(draft.codes.map(subjectOfCode).filter(Boolean))].sort();
    if (!prefixes.length) return;
    subjectHost.append(el('p', { class: 'field-label', text: 'Tên môn theo 2 chữ số đầu của mã đề (không bắt buộc)' }));
    for (const prefix of prefixes) {
      const input = el('input', { type: 'text', value: draft.subjectNames[prefix] || '', placeholder: `Môn ${prefix}`, autocomplete: 'off' });
      input.addEventListener('input', () => { draft.subjectNames[prefix] = input.value.trim(); });
      subjectHost.append(el('label', { class: 'kg-field' }, el('span', { text: `Môn ${prefix}` }), input));
    }
  }
  const options = el('details', { class: 'kg-options' }, el('summary', { text: 'Cài đặt bài' }), info);
  const editCodes = el('button', { type: 'button', class: 'btn btn-sm', text: 'Sửa mã đề', onclick: () => {
    options.open = true;
    codesInput.focus();
  } });

  const keySection = el('section', { class: 'key-section' });
  const keyHead = el('div', { class: 'key-head' });
  keyHead.append(el('h3', { text: 'Mã đề' }), el('button', {
    type: 'button', class: 'btn btn-primary kg-add-key', 'aria-label': 'Thêm đáp án',
    html: icon('plus', 20), onclick: openAddKeyMenu,
  }));
  const tools = el('details', { class: 'kg-options' }, el('summary', { text: 'Nhập / xuất đáp án' }));
  keySection.append(
    keyHead, tabHost, keySummary, excelStatus, keyHost, tools
  );
  tools.append(field(isCentralExam ? 'Excel đáp án tổng hợp (Câu\\Mã đề)' : 'Excel SmartTest / YoungMix', excelInput));
  excelInput.addEventListener('change', async () => {
    const file = excelInput.files?.[0];
    if (!file) return;
    const kind = draft.sheetKind;
    excelInput.disabled = true;
    excelStatus.textContent = 'Đang đọc đáp án…';
    try {
      const imported = await readExcelKeys(file, draft.sections, kind, isCentralExam);
      if (kind !== draft.sheetKind) throw new Error('Loại phiếu đã đổi. Hãy chọn lại tệp.');
      if (codeDigitsOf(kind) === 3 && imported.codes.some((code) => !/^\d{3}$/.test(code))) {
        throw new Error('Tất cả mã đề trong Excel phải có đúng 3 chữ số (mã dạng số thiếu số 0 ở đầu sẽ được tự thêm).');
      }
      const keep = draft.codes.filter((c) => !imported.codes.includes(c) && filledCount(draft.keys[c]) > 0);
      if (imported.codes.some((c) => filledCount(draft.keys[c])) && !window.confirm('Thay đáp án của các mã đề trùng trong tệp Excel?')) {
        excelStatus.textContent = 'Đã huỷ nhập Excel.';
        return;
      }
      draft.codes = [...imported.codes, ...keep];
      draft.keys = Object.assign(Object.create(null), draft.keys, imported.keys);
      if (imported.codeSections) {
        draft.codeSections = Object.assign(Object.create(null), draft.codeSections, imported.codeSections);
      }
      selectedCode = imported.codes[0];
      codesInput.value = draft.codes.join(', ');
      renderTabs();
      renderKeys();
      const subjects = new Set(imported.codes.map(subjectOfCode).filter(Boolean)).size;
      excelStatus.textContent = imported.codeSections
        ? `Đã đọc ${imported.codes.length} mã đề (${subjects} môn). Kiểm tra rồi bấm Lưu đáp án.`
        : `Đã đọc ${imported.codes.length} mã đề. Kiểm tra rồi bấm Lưu đáp án.`;
    } catch (err) {
      excelStatus.textContent = `Không nhập được: ${err.message}`;
    } finally {
      excelInput.value = '';
      excelInput.disabled = false;
    }
  });

  const toolbar = el('div', { class: 'btn-row compact' });
  const sharing = el('div', { class: 'btn-row compact' });
  tools.append(sharing, toolbar, editCodes);
  function currentPayload() {
    const key = draft.keys[selectedCode];
    const answers = Object.fromEntries(PARTS.map((part) =>
      [part, Array.from(key[part] || [], (v) => String(v ?? '').trim()).slice(0, lastFilled(key[part]))]));
    return { type: 'key', code: selectedCode, answers };
  }

  function checkEntries(entries) {
    if (!entries.length) throw new Error('Không có đáp án để nhập.');
    const kind = draft.sheetKind;
    const digits = codeDigitsOf(kind);
    const exact = digits === 3 || kind === 'bgd-2025' || sheetMeta(kind)?.sourceUrl || isCustom(kind);
    const choices = choicesOf(kind);
    for (const { code, answers } of entries) {
      if (exact && code.length !== digits) throw new Error(`Mã ${code}: phiếu này cần đúng ${digits} chữ số.`);
      if (PARTS.some((part) => answers[part].length > draft.sections[part].count)) {
        throw new Error(`Mã ${code}: số câu vượt cấu hình của bài này.`);
      }
      if (answers.part1.some((v) => v && v !== '*' && v.split('|').some((letter) => !choices.includes(letter)))) {
        throw new Error(`Mã ${code}: Phần I có lựa chọn ngoài ${choices.join('–')}.`);
      }
    }
    return entries.filter(({ code }) => filledCount(draft.keys[code]) > 0).map(({ code }) => code);
  }

  function applyEntries(entries, via) {
    const overwrite = checkEntries(entries);
    if (overwrite.length && !window.confirm(`Thay toàn bộ đáp án của mã ${overwrite.join(', ')}?`)) return false;
    for (const { code, answers } of entries) {
      draft.keys[code] = answers;
      if (!draft.codes.includes(code)) draft.codes.push(code);
      for (const key of p3Backup.keys()) if (key.startsWith(`${code}|`)) p3Backup.delete(key);
    }
    selectedCode = entries[0].code;
    editingKey = false;
    codesInput.value = draft.codes.join(', ');
    renderTabs();
    renderKeys();
    excelStatus.textContent = entries.length === 1
      ? `Đã nhập mã ${entries[0].code} từ ${via}. Kiểm tra rồi bấm Lưu đáp án.`
      : `Đã nhập ${entries.length} mã đề từ ${via}: ${entries.map(({ code }) => code).join(', ')}. Kiểm tra rồi bấm Lưu đáp án.`;
    return true;
  }

  function openExportText(fromExcel, text = '') {
    const panel = openKeyTextDialog({
      title: fromExcel ? 'Excel → Mã đáp án' : 'Chép mã đáp án',
      fieldLabel: 'Chuỗi để chia sẻ', readonly: true, actionLabel: 'Chép chuỗi',
      read: (text) => ({ entries: parseAnswerText(text) }), action: copyKeyText,
      extra: fromExcel ? ({ input, status, update }) => {
        const fileInput = el('input', { type: 'file', accept: '.xlsx,.xlsm', autofocus: true });
        fileInput.addEventListener('change', async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          fileInput.disabled = true;
          input.value = '';
          update();
          status.textContent = 'Đang đọc Excel…';
          try {
            const { codes, keys } = await readExcelKeys(file, draft.sections, draft.sheetKind, isCentralExam);
            const entries = codes.map((code) => ({ code, answers: keys[code] }));
            checkEntries(entries);
            input.value = encodeAnswerText(entries);
            update();
          } catch (error) { status.textContent = error.message; }
          finally {
            fileInput.value = '';
            fileInput.disabled = false;
          }
        });
        return field('Tệp Excel đáp án', fileInput, 'Dùng cấu hình của bài đang mở. Tệp được xử lý trên máy; không thay đổi bài.');
      } : undefined,
    });
    if (!fromExcel) {
      panel.input.value = text;
      panel.update();
    }
  }

  function openPasteCode(initialText = '') {
    const panel = openKeyTextDialog({
        title: 'Dán mã đáp án', fieldLabel: 'Chuỗi đáp án', actionLabel: 'Nạp đáp án',
        read: (text) => {
          const entries = parseAnswerText(text);
          const overwrite = checkEntries(entries);
          return { entries, notice: overwrite.length
            ? `Đã nhận ${entries.length} mã đề. Mã ${overwrite.join(', ')} đã có đáp án; ứng dụng sẽ hỏi trước khi thay.`
            : `Đã nhận ${entries.length} mã đề. Xem số câu theo từng phần trước khi nạp.` };
        },
        action: ({ entries }) => applyEntries(entries, 'chuỗi đáp án'),
    });
    if (typeof initialText === 'string' && initialText) {
      panel.input.value = initialText;
      panel.update();
    }
  }

  function openQrKey({ startCamera = false, chooseImage = false } = {}) {
    openQrTools({
      title: 'QR đáp án',
      hint: 'Hỗ trợ QR đáp án TNMaker 2025 (type 7), YoungMix 2025 (type 6) và KIM Grade.',
      startCamera, chooseImage, getPayload: currentPayload,
      onRead: (payload) => {
        if (payload.type !== 'key' && payload.type !== 'keys') throw new Error('Đây là QR bài làm, không phải QR đáp án.');
        const entries = payload.type === 'keys'
          ? Object.entries(payload.keys).map(([code, answers]) => ({ code, answers }))
          : [{ code: payload.code, answers: payload.answers }];
        return applyEntries(entries, payload.source === 'tnmaker' ? 'QR TNMaker' : 'QR');
      },
    });
  }

  const keyPhoto = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
  keyPhoto.addEventListener('change', async () => {
    const file = keyPhoto.files?.[0];
    keyPhoto.value = '';
    if (!file) return;
    const kind = draft.sheetKind;
    const sections = draft.sections;
    excelStatus.textContent = 'Đang đọc phiếu đáp án…';
    try {
      if (file.size > 16 * 1024 ** 2) throw new Error('Chọn ảnh không quá 16 MB.');
      const { decodeFile } = await import('./scan.js');
      const { decoded, previewUrl } = await decodeFile(file, draft);
      URL.revokeObjectURL(previewUrl);
      if (!body.isConnected || kind !== draft.sheetKind || sections !== draft.sections) return;
      if (!decoded.code || decoded.flags?.some(({ key }) => key.startsWith('code|'))) {
        throw new Error('Không đọc chắc mã đề. Kiểm tra ô mã đề rồi chụp lại.');
      }
      if (decoded.flags?.some(({ key }) => /^part[123]\|/.test(key))) {
        throw new Error('Có ô đáp án không rõ hoặc tô kép. Chụp lại hoặc nhập bằng tay.');
      }
      const answers = Object.fromEntries(PARTS.map((part) => [part,
        decoded.answers[part].slice(0, sections[part].count).map((value) =>
          Array.isArray(value) ? value.map((v) => v || '-').join('').replace(/-+$/, '') :
            part === 'part1' ? normPart1(value) : value)]));
      // Open the same preview/confirmation as pasted keys; never save from a photo automatically.
      const text = encodeAnswerText([{ code: decoded.code, answers }]);
      openPasteCode(text);
      excelStatus.textContent = 'Kiểm tra lại các ô đã đọc trước khi lưu đáp án.';
    } catch (error) { excelStatus.textContent = error.message || 'Không đọc được phiếu đáp án.'; }
  });
  keySection.append(keyPhoto);

  function openAddKeyMenu() {
    const menu = el('dialog', { class: 'kg-create kg-add-key-menu', 'aria-labelledby': 'kg-add-key-title' },
      el('header', { class: 'kg-dialog-head' }, el('h2', { id: 'kg-add-key-title', text: 'Thêm đáp án' })),
      el('div', { class: 'kg-dialog-body' }, ...[
        ['camera', 'Quét phiếu đáp án', () => keyPhoto.click()],
        ['edit', 'Nhập bằng tay', () => {
          editingKey = true;
          renderKeys();
          options.open = true;
          codesInput.focus();
        }],
        ['upload', 'Nhập từ Excel', () => excelInput.click()],
        ['scan', 'Quét QR đáp án', () => openQrKey({ startCamera: true })],
        ['upload', 'Nhập ảnh QR', () => openQrKey({ chooseImage: true })],
        ['edit', 'Dán mã đáp án', openPasteCode],
      ].map(([glyph, label, run]) => el('button', {
        type: 'button', class: 'kg-add-key-option', onclick: () => { menu.close(); run(); },
      }, el('span', { 'aria-hidden': 'true', html: icon(glyph, 19) }), label))),
      el('footer', { class: 'kg-dialog-foot' }, el('button', { type: 'button', class: 'btn', text: 'Đóng', onclick: () => menu.close() })));
    menu.addEventListener('close', () => menu.remove(), { once: true });
    document.getElementById('modal-root').append(menu);
    menu.showModal();
  }

  sharing.append(
    el('button', {
      type: 'button', class: 'btn btn-sm', text: 'Chép mã đáp án',
      onclick: () => {
        try {
          if (!filledCount(draft.keys[selectedCode])) throw new Error(`Mã ${selectedCode} chưa có đáp án để chép.`);
          // Validate before opening the modal so failed exports leave no empty dialog.
          const text = encodeAnswerText([currentPayload()]);
          openExportText(false, text);
        } catch (error) { excelStatus.textContent = error.message; }
      },
    }),
    el('button', { type: 'button', class: 'btn btn-sm', text: 'Excel → Mã đáp án', onclick: () => openExportText(true) }),
  );
  const typed = el('input', { type: 'checkbox', checked: isCentralExam, onchange: () => renderKeys() });
  tools.append(el('label', { class: 'kg-typed' }, typed, 'Nhập bằng ô chữ / nhiều đáp án đúng'));
  toolbar.append(
    el('button', {
      type: 'button', class: 'btn btn-sm', text: 'QR đáp án',
      onclick: () => openQrKey(),
    }),
    el('button', {
      type: 'button',
      class: 'btn btn-sm',
      html: icon('edit', 15) + '<span>Dán nhanh</span>',
      onclick: () => {
        openPasteDialog(draft.sections, (key, count) => {
          draft.keys[selectedCode] = key;
          renderKeys();
          excelStatus.textContent = `Đã điền ${count} đáp án cho mã ${selectedCode}.`;
        }, isCentralExam);
      },
    }),
    el('button', {
      type: 'button',
      class: 'btn btn-sm',
      html: icon('upload', 15) + '<span>Nhập CSV</span>',
      onclick: () => importKeyInput.click(),
    }),
    el('button', {
      type: 'button',
      class: 'btn btn-sm',
      html: icon('download', 15) + `<span>${isCentralExam ? 'Xuất Excel tổng hợp' : 'Xuất CSV'}</span>`,
      onclick: () => (isCentralExam ? exportCentralXlsx() : exportKeys()),
    })
  );

  const importKeyInput = el('input', { type: 'file', accept: '.csv,text/csv', style: { display: 'none' } });
  importKeyInput.addEventListener('change', async () => {
    const file = importKeyInput.files?.[0];
    if (!file) return;
    try {
      const rows = parseCSV(await file.text());
      if (rows.length < 2) throw new Error('Tệp CSV trống hoặc thiếu dữ liệu');
      const header = rows[0].map(norm);
      const find = (...names) => header.findIndex((h) => names.includes(h));
      const ci = { code: find('ma de', 'made', 'code'), part: find('phan', 'part'), q: find('cau', 'question', 'q'), a: find('dap an', 'answer', 'a') };
      if (Object.values(ci).some((x) => x < 0)) throw new Error('Cần 4 cột: Mã đề, Phần, Câu, Đáp án');

      let n = 0;
      const R = CENTRAL_PART_RANGES;
      for (const r of rows.slice(1)) {
        const code = (r[ci.code] || '').trim() || selectedCode;
        const partRaw = norm(r[ci.part] || '');
        const part = partRaw === 'i' || partRaw === '1' ? 'part1' : partRaw === 'ii' || partRaw === '2' ? 'part2' : partRaw === 'iii' || partRaw === '3' ? 'part3' : null;
        let q = Number((r[ci.q] || '').trim());
        const answer = (r[ci.a] || '').trim();
        if (!part || !Number.isInteger(q) || q < 1 || !answer) continue;
        // Chấm tập trung: CSV có thể đánh số theo vị trí cố định (41–48, 49–56) hoặc theo thứ tự trong phần.
        if (isCentralExam && q >= R[part][0] && q <= R[part][1]) q = q - R[part][0] + 1;
        if (q > draft.sections[part].count) continue;
        if (!draft.codes.includes(code)) draft.codes.push(code);
        if (!draft.keys[code]) draft.keys[code] = emptyKey(draft.sections);
        const list = draft.keys[code][part];
        list[q - 1] = part === 'part1' ? normPart1(answer) : part === 'part2' ? normPart2(answer) : answer;
        n += 1;
      }
      codesInput.value = draft.codes.join(', ');
      renderTabs();
      renderKeys();
      excelStatus.textContent = `Đã nhập ${n} đáp án từ CSV.`;
    } catch (err) {
      excelStatus.textContent = `Nhập CSV lỗi: ${err.message}`;
    } finally {
      importKeyInput.value = '';
    }
  });

  function exportKeys() {
    const rows = [['Mã đề', 'Phần', 'Câu', 'Đáp án']];
    for (const code of draft.codes) {
      const key = draft.keys[code];
      if (!key) continue;
      ['part1', 'part2', 'part3'].forEach((part) => {
        (key[part] || []).forEach((ans, i) => {
          if (String(ans || '').trim()) rows.push([code, PART_LABEL[part], i + 1, ans]);
        });
      });
    }
    downloadText(`dap-an-${safeName(nameInput.value || 'ky-thi')}.csv`, toCSV(rows));
    toast('Đã xuất đáp án CSV', 'ok');
  }

  function exportCentralXlsx() {
    const codes = draft.codes.slice();
    const R = CENTRAL_PART_RANGES;
    const rows = [['Câu\\Mã đề', ...codes]];
    for (let q = 1; q <= R.part3[1]; q += 1) {
      rows.push([q, ...codes.map((code) => {
        const k = draft.keys[code] || {};
        if (q <= R.part1[1]) return String(k.part1?.[q - R.part1[0]] ?? '').trim();
        if (q <= R.part2[1]) return String(k.part2?.[q - R.part2[0]] ?? '').trim();
        return String(k.part3?.[q - R.part3[0]] ?? '').trim();
      })]);
    }
    const bytes = writeXlsx([{ name: 'Đáp án chế độ tổng hợp', rows }]);
    downloadBlob(`dap-an-tong-hop-${safeName(nameInput.value || 'ky-thi')}.xlsx`, new Blob([bytes], { type: XLSX_MIME }));
    toast('Đã xuất Excel đáp án tổng hợp', 'ok');
  }

  function filledCount(key) {
    return ['part1', 'part2', 'part3'].reduce(
      (a, p) => a + (key?.[p] || []).filter((x) => String(x || '').trim()).length,
      0
    );
  }

  function renderTabs() {
    tabHost.replaceChildren();
    for (const code of draft.codes) {
      const prefix = subjectOfCode(code);
      tabHost.append(
        el(
          'button',
          {
            type: 'button',
            class: `code-tab${code === selectedCode ? ' active' : ''}`,
            'aria-pressed': String(code === selectedCode),
            title: isCentralExam && prefix ? `${draft.subjectNames?.[prefix] || `Môn ${prefix}`} · mã ${code}` : `Mã ${code}`,
            onclick: () => {
              selectedCode = code;
              editingKey = true;
              renderTabs();
              tabHost.querySelector('.active')?.focus();
              renderKeys();
            },
          },
          el('span', { class: 'kg-code-tag', text: code }),
          el('span', { class: 'kg-code-name', 'aria-hidden': 'true', text: `Mã đề ${code}` }),
          el('i', { class: 'code-dot', 'aria-hidden': 'true', title: `${filledCount(draft.keys[code])} đáp án` }),
          el('span', { 'aria-hidden': 'true', html: icon('chevron-right', 16) })
        )
      );
    }
    renderSubjects();
  }

  const p3Backup = new Map();

  function inputCell(value, onInput, opts = {}) {
    const input = el('input', {
      type: 'text',
      class: 'key-input' + (value ? ' filled' : ''),
      value: value || '',
      placeholder: opts.placeholder || '—',
      maxlength: opts.maxlength || 5,
      autocomplete: 'off',
      spellcheck: 'false',
      ...(opts.label ? { 'aria-label': opts.label } : {}),
    });
    input.addEventListener('input', () => {
      const v = onInput(input.value);
      if (input.value !== v) input.value = v;
      input.classList.toggle('filled', !!v);
      updateSummary();
    });
    return input;
  }

  function updateSummary() {
    const key = draft.keys[selectedCode] || emptyKey(draft.sections);
    const a = (key.part1 || []).filter((x) => String(x || '').trim()).length;
    const b = (key.part2 || []).filter((x) => String(x || '').trim()).length;
    const c = (key.part3 || []).filter((x) => String(x || '').trim()).length;
    if (isCentralExam) {
      const prefix = subjectOfCode(selectedCode);
      const subject = prefix ? (draft.subjectNames?.[prefix] || `Môn ${prefix}`) : '';
      const used = [lastFilled(key.part1), lastFilled(key.part2), lastFilled(key.part3)];
      keySummary.textContent = `${subject ? `${subject} · ` : ''}${filledCount(key) ? `dùng ${used[0]}/${used[1]}/${used[2]} câu` : 'chưa nhập đáp án'}`;
    } else {
      const s = draft.sections;
      keySummary.textContent = `Đã nhập ${a + b + c}/${s.part1.count + s.part2.count + s.part3.count} câu`;
    }
    const tab = tabHost.querySelector('.code-tab.active .code-dot');
    if (tab) tab.classList.toggle('done', filledCount(key) > 0);
  }

  function choiceRow(question, answers, read, write, cue = null) {
    const choices = el('div', { class: 'kg-choices', role: 'group', 'aria-label': question });
    const multi = cue !== null;
    const buttons = answers.map((answer) => {
      const tick = multi && answer === '*';
      return el('button', {
        type: 'button',
        class: `kg-choice${tick ? ' kg-choice-tick' : ''}`,
        text: tick ? '✓' : answer,
        ...(tick ? { 'aria-label': 'Sai đề, cho đủ điểm', title: 'Sai đề, cho đủ điểm' } : {}),
        ...(!multi && answer === '*' ? { title: 'Chấp nhận cả Đ lẫn S' } : {}),
        onclick: () => {
          const selected = read().split('|').filter((x) => /^[A-E]$/.test(x));
          write(multi && answer !== '*'
            ? (selected.includes(answer) ? selected.filter((x) => x !== answer) : [...selected, answer]).sort().join('|')
            : read() === answer ? '' : answer);
          sync();
          updateSummary();
        },
      });
    });
    function sync() {
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(read().split('|').includes(answers[i]))));
      if (cue) {
        const selected = read().split('|');
        cue.textContent = read() === '*' ? 'Sai đề · cho đủ điểm' : selected.length > 1 ? `Chấp nhận ${selected.join(', ')}` : '';
      }
    }
    sync();
    choices.append(...buttons);
    return choices;
  }

  function renderKeys() {
    keyHost.replaceChildren();
    keyHost.hidden = !editingKey;
    if (!editingKey) { updateSummary(); return; }
    const key = (draft.keys[selectedCode] = draft.keys[selectedCode] || emptyKey(draft.sections));
    const s = draft.sections;

    if (s.part1.count) {
      const letters = choicesOf(draft.sheetKind);
      const sec = el('div', { class: 'key-block' });
      sec.append(el('div', { class: 'key-block-head' }, el('h4', { text: 'Phần I — Trắc nghiệm' }), el('span', { class: 'muted', text: `${s.part1.count} câu` })),
        el('p', { class: 'muted small', text: 'A|B: chấp nhận A, B hoặc cả A và B. *: sai đề, cho đủ điểm kể cả bỏ trống.' }));
      const grid = el('div', { class: typed.checked ? 'key-grid' : `kg-answer-grid${letters.length === 5 ? ' is-five' : ''}` });
      for (let q = 0; q < s.part1.count; q += 1) {
        if (!typed.checked) {
          const cue = el('small', { class: 'muted kg-answer-cue', 'aria-live': 'polite' });
          const cueSlot = el('div', { class: 'kg-answer-cue-slot' },
            el('small', { class: 'kg-answer-cue-spacer', 'aria-hidden': 'true', text: `Chấp nhận ${letters.join(', ')}` }),
            el('small', { class: 'kg-answer-cue-spacer', 'aria-hidden': 'true', text: 'Sai đề · cho đủ điểm' }), cue);
          grid.append(el('div', { class: 'kg-answer-row kg-answer-row-multi' },
            el('div', { class: 'kg-answer-label' }, el('span', { text: String(q + 1) }), cueSlot),
            choiceRow(`Phần I, câu ${q + 1}`, [...letters, '*'], () => key.part1[q] || '', (v) => { key.part1[q] = v; }, cue)));
          continue;
        }
        const cell = el('label', { class: 'key-cell' });
        cell.append(el('span', { class: 'key-q', text: String(q + 1) }));
        const hint = el('small', { class: 'muted' });
        const describe = (v) => {
          hint.textContent = v === '*' ? 'Sai đề' : v?.includes('|') ? `Nhận ${v.split('|').join(', ')}` : '';
          hint.hidden = !hint.textContent;
        };
        describe(key.part1[q]);
        cell.append(
          inputCell(key.part1[q], (v) => {
            const nv = normPart1(v);
            key.part1[q] = nv;
            describe(nv);
            return nv;
          }, { maxlength: 7, placeholder: 'A|B' }),
          hint
        );
        grid.append(cell);
      }
      sec.append(grid);
      keyHost.append(sec);
    }

    if (s.part2.count) {
      const sec = el('div', { class: 'key-block' });
      sec.append(el('div', { class: 'key-block-head' }, el('h4', { text: 'Phần II — Đúng / Sai' }), el('span', { class: 'muted', text: '* = chấp nhận cả Đ và S' })));
      const grid = el('div', { class: typed.checked ? 'key-grid cols-4' : 'kg-tf-grid' });
      for (let q = 0; q < s.part2.count; q += 1) {
        if (!typed.checked) {
          const n = s.part1.count + q + 1;
          const group = el('fieldset', { class: 'kg-tf' }, el('legend', { text: `Câu ${n}` }));
          for (const [i, label] of ['a', 'b', 'c', 'd'].entries()) {
            const read = () => key.part2[q]?.[i] || '';
            group.append(el('div', { class: 'kg-answer-row' }, el('span', { text: `${label})` }),
              choiceRow(`Câu ${n}, ý ${label}`, ['Đ', 'S', '*'], read, (v) => {
                const letters = Array.from({ length: 4 }, (_, index) => key.part2[q]?.[index] || '-');
                letters[i] = v || '-';
                key.part2[q] = letters.join('').replace(/-+$/, '');
              })));
          }
          grid.append(group);
          continue;
        }
        const cell = el('label', { class: 'key-cell wide' });
        cell.append(el('span', { class: 'key-q', text: String(s.part1.count + q + 1) }));
        cell.append(
          inputCell(key.part2[q], (v) => {
            const nv = normPart2(v);
            key.part2[q] = nv;
            return nv;
          }, { maxlength: 4, placeholder: 'ĐSĐS' })
        );
        grid.append(cell);
      }
      sec.append(grid);
      keyHost.append(sec);
    }

    if (s.part3.count) {
      const sec = el('div', { class: 'key-block' });
      sec.append(el('div', { class: 'key-block-head' }, el('h4', { text: 'Phần III — Trả lời ngắn' }), el('span', { class: 'muted', text: 'Nhiều đáp án: 1,5|1.50 · ✓ = cho điểm cả câu (sai đề)' })));
      const grid = el('div', { class: 'key-grid cols-3' });
      for (let q = 0; q < s.part3.count; q += 1) {
        const n = s.part1.count + s.part2.count + q + 1;
        const backupKey = `${selectedCode}|${q}`;
        const cell = el('div', { class: 'key-cell wide kg-p3-cell' });
        cell.append(el('span', { class: 'key-q', text: String(n) }));
        const isStar = () => String(key.part3[q] ?? '').trim() === '*';
        let tick;
        const input = inputCell(key.part3[q], (v) => {
          key.part3[q] = v;
          if (String(v).trim() !== '*') p3Backup.delete(backupKey);
          syncTick();
          return v;
        }, { maxlength: 16, placeholder: 'VD 1,5', label: `Phần III, câu ${n}` });
        tick = el('button', {
          type: 'button',
          class: 'kg-tick',
          html: icon('check', 16),
          title: 'Cho điểm cả câu (sai đề)',
          'aria-label': `Câu ${n}: cho điểm cả câu (sai đề)`,
          'aria-pressed': 'false',
          onclick: () => {
            if (isStar()) {
              key.part3[q] = p3Backup.get(backupKey) ?? '';
              p3Backup.delete(backupKey);
            } else {
              p3Backup.set(backupKey, key.part3[q] || '');
              key.part3[q] = '*';
            }
            input.value = key.part3[q];
            input.classList.toggle('filled', !!key.part3[q]);
            syncTick();
            updateSummary();
            input.focus();
          },
        });
        function syncTick() {
          const on = isStar();
          tick.setAttribute('aria-pressed', String(on));
          cell.classList.toggle('waived', on);
          tick.title = on ? 'Đang cho điểm cả câu — bấm để bỏ' : 'Cho điểm cả câu (sai đề)';
        }
        syncTick();
        cell.append(input, tick);
        grid.append(cell);
      }
      sec.append(grid);
      keyHost.append(sec);
    }

    updateSummary();
  }

  codesInput.addEventListener('change', () => {
    const codes = parseCodes(codesInput.value);
    if (!codes.length) {
      editorStatus.textContent = 'Cần ít nhất một mã đề.';
      codesInput.value = draft.codes.join(', ');
      return;
    }
    editorStatus.textContent = '';
    draft.codes = codes;
    for (const c of codes) if (!draft.keys[c]) draft.keys[c] = emptyKey(draft.sections);
    if (!codes.includes(selectedCode)) selectedCode = codes[0];
    codesInput.value = codes.join(', ');
    renderTabs();
    renderKeys();
  });

  kindSelect.addEventListener('change', () => {
    const next = kindSelect.value;
    if (next === draft.sheetKind) return;
    const hasKeyData = Object.values(draft.keys).some((k) => filledCount(k) > 0);
    if (hasKeyData && !window.confirm('Đổi loại phiếu sẽ đặt lại toàn bộ đáp án đang nhập. Tiếp tục?')) {
      kindSelect.value = draft.sheetKind;
      return;
    }
    draft.sheetKind = next;
    updateCodeHint();
    draft.sections = cloneSections(next);
    draft.keys = Object.create(null);
    for (const c of draft.codes) draft.keys[c] = emptyKey(draft.sections);
    renderTabs();
    renderKeys();
  });

  const footer = el('div', { class: 'btn-row spread' });
  if (source) {
    options.append(
      el('button', {
        type: 'button',
        class: 'btn btn-danger-ghost',
        html: icon('trash', 16) + '<span>Xoá kỳ thi</span>',
        onclick: async () => {
          const n = resultsFor(source.id).length;
          const ok = window.confirm(`Xóa “${source.name}”${n ? ` cùng ${n} bài đã chấm và ảnh phiếu` : ''}? Không hoàn tác được.`);
          if (!ok) return;
          await deleteExam(source.id);
      closeModal();
          toast('Đã xoá kỳ thi', 'ok');
          onSaved(null);
        },
      })
    );
  }

  const rightActions = el('div', { class: 'btn-row' });
  rightActions.append(
    el('button', { type: 'button', class: 'btn', text: 'Huỷ', onclick: () => closeModal() }),
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      text: 'Lưu đáp án',
      onclick: async (event) => {
        const button = event.currentTarget;
        const name = nameInput.value.trim();
        if (!name) {
          options.open = true;
          editorStatus.textContent = 'Nhập tên bài.';
          nameInput.focus();
          return;
        }
        const codes = parseCodes(codesInput.value);
        if (!codes.length) {
          options.open = true;
          editorStatus.textContent = 'Nhập ít nhất một mã đề.';
          codesInput.focus();
          return;
        }
        if (codeDigitsOf(draft.sheetKind) === 4 && (draft.sheetKind === 'bgd-2025' || sheetMeta(draft.sheetKind)?.sourceUrl || isCustom(draft.sheetKind))
          && codes.some((code) => !/^\d{4}$/.test(code))) {
          options.open = true;
          editorStatus.textContent = 'Mã đề của phiếu này phải có đúng 4 chữ số (ví dụ 0101).';
          codesInput.focus();
          return;
        }
        if (codeDigitsOf(draft.sheetKind) === 3 && codes.some((code) => !/^\d{3}$/.test(code))) {
          options.open = true;
          editorStatus.textContent = 'Phiếu này cần mã đề đúng 3 chữ số (ví dụ 007).';
          codesInput.focus();
          return;
        }
        const keys = Object.create(null);
        for (const c of codes) keys[c] = draft.keys[c] || emptyKey(draft.sections);

        // Chấm tập trung: số câu dùng của từng mã suy ra từ ô đáp án điền cuối cùng.
        let codeSections = draft.codeSections || {};
        let subjectNames = draft.subjectNames || {};
        if (isCentralExam) {
          codeSections = Object.create(null);
          for (const c of codes) {
            const k = keys[c];
            codeSections[c] = {
              part1: lastFilled(k.part1),
              part2: lastFilled(k.part2),
              part3: lastFilled(k.part3),
            };
          }
          subjectNames = { ...draft.subjectNames };
        }

        const record = {
          ...draft,
          name,
          className: classInput.value.trim(),
          sheetKind: draft.sheetKind,
          tolerance: Math.max(0, Number(tolInput.value) || 0),
          codes,
          keys,
          sections: draft.sections,
          ...(isCentralExam ? { central: true, codeSections, subjectNames } : {}),
        };
        button.disabled = true;
        try {
          const saved = await saveExam(record, { regrade: true });
          closeModal();
          toast('Đã lưu đáp án', 'ok');
          onSaved(saved);
        } catch (err) {
          editorStatus.textContent = `Lỗi lưu: ${err.message}`;
          button.disabled = false;
        }
      },
    })
  );

  footer.append(rightActions);
  body.append(editorStatus, keySection, options, importKeyInput);

  renderTabs();
  renderKeys();

  openModal({
    className: 'kg-key-dialog',
    native: true,
    title: 'Đáp án',
    subtitle: source.name,
    wide: true,
    body,
    footer,
  });
}

export function renderExams(root, ctx, menu = null) {
  const create = () => openExamEditor(null, ctx.refresh);
  const query = el('input', { type: 'search', placeholder: 'Tên bài hoặc lớp', 'aria-label': 'Tìm bài kiểm tra' });
  const search = el('details', { class: 'kg-search' }, el('summary', { text: 'Tìm' }), query);
  search.addEventListener('toggle', () => {
    if (search.open) query.focus();
    else if (query.value) { query.value = ''; renderList(); }
  });
  const list = el('div', { class: 'kg-exam-list' });
  function renderList() {
    list.replaceChildren();
    const exams = state.exams.filter((exam) => norm(`${exam.name} ${exam.className || ''}`).includes(norm(query.value)));
    if (!exams.length) {
      list.append(emptyState({
        title: state.exams.length ? 'Không tìm thấy bài' : 'Chưa có bài kiểm tra',
        message: state.exams.length ? 'Thử tên bài hoặc lớp khác.' : 'Bấm dấu + để tạo bài mới.',
      }));
    }
    for (const exam of exams) {
      const isCentral = !!exam.central;
      const subjects = isCentral
        ? new Set((exam.codes || []).map(subjectOfCode).filter(Boolean)).size
        : 0;
      const total = Object.values(exam.sections).reduce((n, part) => n + part.count, 0);
      const count = resultsFor(exam.id).length;
      const go = async (route) => {
        try {
          await setActiveExam(exam.id);
          ctx.go(route);
        } catch (err) {
          toast(`Không mở được bài: ${err.message}`, 'err');
        }
      };
      const card = el('article', { class: 'kg-exam-card' },
        el('button', { type: 'button', class: 'kg-exam-open', onclick: () => openAnswerEditor(exam.id, ctx.refresh) },
          el('span', { class: 'kg-exam-name' }, el('strong', { text: exam.name }),
            el('small', {
              text: isCentral
                ? `Chấm tập trung · ${(exam.codes || []).length} mã · ${subjects} môn`
                : sheetMeta(exam.sheetKind)?.label ?? sheetBadge(exam.sheetKind),
            })),
          el('span', { class: 'kg-exam-meta', text: exam.className || 'Trống' }, el('small', { text: fmtDate(exam.createdAt) })),
          el('span', { class: 'kg-exam-meta', text: isCentral ? 'Số môn' : 'Số câu' }, el('strong', { text: isCentral ? subjects : total }))),
        el('details', { class: 'kg-exam-actions' }, el('summary', { text: 'Thao tác' }),
          el('div', { class: 'btn-row' },
            el('button', { type: 'button', class: 'btn btn-sm', text: 'Chấm bài', onclick: () => go('scan') }),
            el('button', { type: 'button', class: 'btn btn-sm', text: `Kết quả (${count})`, onclick: () => go('results') }),
            el('button', { type: 'button', class: 'btn btn-sm', text: 'In phiếu', onclick: () => openPrintDialog(exam) }),
            el('button', { type: 'button', class: 'btn btn-sm', text: 'Nhân bản', onclick: async () => {
              try {
                await saveExam(duplicateExamRecord(exam));
                toast(`Đã nhân bản “${exam.name}”`, 'ok');
                ctx.refresh();
              } catch (err) {
                toast(`Nhân bản lỗi: ${err.message}`, 'err');
              }
            } }),
            exam.sheetKind !== 'bgd-2025' && el('button', { type: 'button', class: 'btn btn-sm', text: 'Chỉnh phiếu', onclick: () => openSheetCustomizer(exam) }))));
      list.append(card);
    }
  }
  query.addEventListener('input', renderList);
  renderList();
  root.append(el('section', { class: 'kg-exams' },
    el('header', { class: 'kg-exam-head' }, menu, el('h1', { text: 'Kiểm tra' }),
      el('button', { type: 'button', class: 'btn btn-sm', text: 'Mẫu phiếu', onclick: () => openTemplateGallery(ctx) }), search),
    list,
    el('button', { type: 'button', class: 'kg-fab', 'aria-label': 'Tạo bài mới', title: 'Tạo bài mới',
      html: icon('plus', 26), onclick: create })));
}
