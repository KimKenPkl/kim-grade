import { el, icon, openModal, closeModal, toast, emptyState, field, fmtDate } from './common.js';
import { state, saveExam, deleteExam, setActiveExam, resultsFor, examById } from '../state.js';
import { cloneSections, parseChoices, subjectOfCode } from '../grader.js';
import { BGD_2025_CAPACITY, BGD_2025_PDF, SHEET_KINDS, sheetBadge } from '../layout.js';
import { importAnswerKeys, importCentralKeys, CENTRAL_PART_RANGES } from '../key-import.js';
import { readXlsx, writeXlsx } from '../xlsx.js';
import { printSheets } from '../render-svg.js';
import { toCSV, parseCSV, downloadText, downloadBlob, safeName } from '../csv.js';
import { openQrTools } from './qr-tools.js';
import { openSheetCustomizer, openTemplateGallery } from './templates.js';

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

export function emptyKey(sections) {
  return {
    part1: Array(sections.part1.count).fill(''),
    part2: Array(sections.part2.count).fill(''),
    part3: Array(sections.part3.count).fill(''),
  };
}

const normPart1 = (v) => {
  const text = String(v || '').trim().toUpperCase();
  if (text === '*') return '*';
  return [...parseChoices(text)].join('|');
};

const normPart2 = (v) =>
  String(v || '')
    .toUpperCase()
    .replace(/[^ĐS*-]/g, '')
    .slice(0, 4);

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
    if (!m) m = line.match(/^(\d{1,3})([A-DĐS*].*)$/);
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

export function openExamEditor(examId = null, onSaved = () => {}, sheetKind = 'bgd-2025') {
  if (examId) return openAnswerEditor(examId, onSaved);

  const name = el('input', { required: true, maxlength: 120, placeholder: 'Tên bài', autocomplete: 'off', autofocus: true });
  const kind = el('select', {}, ...Object.entries(SHEETS).map(([value, text]) => el('option', { value, text })));
  kind.value = sheetKind;
  let prevKind = sheetKind;
  const className = el('input', { list: 'kg-exam-classes', placeholder: 'Trống', maxlength: 60, autocomplete: 'off' });
  const classes = [...new Set(state.students.map((s) => s.className).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  const classList = el('datalist', { id: 'kg-exam-classes' }, ...classes.map((value) => el('option', { value, text: value })));
  const central = el('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Chấm tập trung (Limited)' });
  const centralRow = el('label', { class: 'kg-central' },
    el('span', {},
      el('strong', { text: 'Chấm tập trung (Limited)' }),
      el('small', { text: 'Nhiều môn, nhiều mã đề; chỉ chọn điểm mỗi câu mỗi phần. Số câu lấy theo từng mã khi nhập Excel.' })),
    central);
  const parts = el('div');
  const error = el('p', { class: 'kg-form-error', role: 'alert' });
  const title = el('h2', { id: 'kg-create-title', text: 'Tạo bài mới' });
  const cancel = el('button', { type: 'button', class: 'btn', text: 'Hủy', onclick: () => dialog.close() });
  const submit = el('button', { type: 'submit', class: 'btn kg-primary', text: 'Tạo' });
  const row = (label, input) => el('label', { class: 'kg-field' }, el('span', { text: label }), input);
  const form = el('form', { 'aria-labelledby': title.id },
    el('header', { class: 'kg-dialog-head' }, title),
    el('div', { class: 'kg-dialog-body' }, row('Tên bài', name), row('Loại phiếu', kind), centralRow,
      el('p', { class: 'kg-reference-note' }, originalSheetLink()),
      row('Lớp', className), classList, parts, error),
    el('footer', { class: 'kg-dialog-foot' }, cancel, submit)
  );
  const dialog = el('dialog', { class: 'kg-create', 'aria-labelledby': title.id }, form);
  let controls;
  const numeric = (value, extra = {}) => el('input', { type: 'number', required: true, min: 0, step: 'any', value, ...extra });
  function showParts() {
    const isCentral = central.checked;
    parts.replaceChildren();
    if (isCentral) {
      kind.value = 'bgd-2025';
      kind.disabled = true;
      const defaults = cloneSections('bgd-2025');
      controls = ['part1', 'part2', 'part3'].map((part) => {
        const s = defaults[part];
        const heading = `Phần ${PART_LABEL[part]}`;
        const scores = part === 'part2' ? s.points.map((n) => numeric(n)) : [numeric(s.pointsEach)];
        const fields = el('fieldset', {}, el('legend', { class: 'kg-sr', text: heading }),
          ...scores.map((input, i) => row(part === 'part2' ? `Đúng ${i + 1} ý` : 'Điểm mỗi câu', input)));
        parts.append(el('section', { class: 'kg-part' },
          el('div', { class: 'kg-part-head' }, el('h3', { text: heading }),
            el('span', { class: 'muted small', text: `tối đa ${BGD_2025_CAPACITY[part]} câu` })), fields));
        return { part, enabled: { checked: true }, scores, count: null };
      });
      error.textContent = '';
      return;
    }
    kind.disabled = false;
    const defaults = cloneSections(kind.value);
    controls = Object.entries(defaults).filter(([, s]) => s.count).map(([part, s]) => {
      const heading = `Phần ${PART_LABEL[part]}`;
      const enabled = el('input', { type: 'checkbox', role: 'switch', checked: true, 'aria-label': `Dùng ${heading}` });
      const limit = kind.value === 'bgd-2025' ? BGD_2025_CAPACITY[part] : null;
      const count = limit ? numeric(s.count, { min: 1, max: limit, step: 1 }) : el('output', { text: s.count });
      const scores = part === 'part2' ? s.points.map((n) => numeric(n)) : [numeric(Number((s.count * s.pointsEach).toFixed(6)))];
      const fields = el('fieldset', {}, el('legend', { class: 'kg-sr', text: heading }), row('Số câu', count),
        ...scores.map((input, i) => row(part === 'part2' ? `Đúng ${i + 1} ý` : 'Tổng điểm', input)));
      enabled.addEventListener('change', () => { fields.hidden = fields.disabled = !enabled.checked; });
      parts.append(el('section', { class: 'kg-part' },
        el('div', { class: 'kg-part-head' }, el('h3', { text: heading }), enabled), fields));
      return { part, enabled, scores, count: limit ? count : null };
    });
    error.textContent = '';
  }
  central.addEventListener('change', () => {
    if (central.checked) {
      prevKind = kind.value;
      kind.value = 'bgd-2025';
    } else {
      kind.value = prevKind;
    }
    showParts();
  });
  kind.addEventListener('change', () => {
    if (!central.checked) prevKind = kind.value;
    showParts();
  });
  form.addEventListener('input', () => { error.textContent = ''; });
  name.addEventListener('input', () => name.setCustomValidity(''));
  showParts();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!name.value.trim()) {
      name.setCustomValidity('Nhập tên bài.');
      name.reportValidity();
      return;
    }
    const isCentral = central.checked;
    if (!isCentral && !controls.some(({ enabled }) => enabled.checked)) {
      error.textContent = 'Bật ít nhất một phần.';
      return;
    }
    const sections = cloneSections(isCentral ? 'bgd-2025' : kind.value);
    if (isCentral) {
      for (const part of ['part1', 'part2', 'part3']) sections[part].count = BGD_2025_CAPACITY[part];
    }
    for (const { part, enabled, scores, count } of controls) {
      const s = sections[part];
      if (isCentral) {
        if (part === 'part2') {
          s.points = scores.map((input) => input.valueAsNumber);
          if (s.points.some((p, i) => i > 0 && p < s.points[i - 1])) {
            error.textContent = 'Điểm Phần II không được giảm khi số ý đúng tăng.';
            return;
          }
        } else {
          s.pointsEach = scores[0].valueAsNumber;
        }
        continue;
      }
      if (!enabled.checked) s.count = 0;
      else if (count) s.count = count.valueAsNumber;
      if (part === 'part2') {
        s.points = scores.map((input) => input.valueAsNumber);
        if (s.count && s.points.some((p, i) => i > 0 && p < s.points[i - 1])) {
          error.textContent = 'Điểm Phần II không được giảm khi số ý đúng tăng.';
          return;
        }
      } else {
        s.pointsEach = s.count ? scores[0].valueAsNumber / s.count : 0;
      }
    }
    submit.disabled = cancel.disabled = true;
    try {
      const code = kind.value === 'bgd-2025' ? '0101' : '101';
      const saved = await saveExam({
        name: name.value.trim(), className: className.value.trim(), sheetKind: kind.value,
        tolerance: 0, sections, codes: [code], keys: { [code]: emptyKey(sections) },
        ...(isCentral ? { central: true, codeSections: {}, subjectNames: {} } : {}),
      });
      await setActiveExam(saved.id);
      dialog.close();
      onSaved(saved);
      openAnswerEditor(saved.id, onSaved);
    } catch (err) {
      error.textContent = `Không lưu được: ${err.message}`;
      submit.disabled = cancel.disabled = false;
    }
  });
  dialog.addEventListener('cancel', (event) => {
    if (submit.disabled) event.preventDefault();
  });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.getElementById('modal-root').append(dialog);
  dialog.showModal();
}

function openAnswerEditor(examId, onSaved) {
  const source = examId ? examById(examId) : null;
  if (!source) return;
  const hasResults = resultsFor(source.id).length > 0;

  const draft = JSON.parse(JSON.stringify(source));
  const isCentralExam = !!draft.central;
  draft.codeSections = Object.assign(Object.create(null), draft.codeSections || {});
  draft.subjectNames = Object.assign(Object.create(null), draft.subjectNames || {});

  draft.codes = Array.isArray(draft.codes) && draft.codes.length ? draft.codes : [draft.sheetKind === 'bgd-2025' ? '0101' : '101'];
  draft.keys = Object.assign(Object.create(null), draft.keys);
  for (const c of draft.codes) {
    if (!draft.keys[c]) draft.keys[c] = emptyKey(draft.sections);
  }

  let selectedCode = draft.codes[0];

  const nameInput = el('input', { type: 'text', value: draft.name, placeholder: 'VD: Kiểm tra giữa kỳ I — Hóa 12', autocomplete: 'off' });
  const classInput = el('input', { type: 'text', value: draft.className, placeholder: 'VD: 12A1', autocomplete: 'off' });
  const kindSelect = el(
    'select',
    { disabled: hasResults || isCentralExam },
    ...Object.entries(SHEETS).map(([value, text]) => el('option', { value, text }))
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
    const official = draft.sheetKind === 'bgd-2025';
    const threeDigits = draft.sheetKind === '3part-3code';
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
    accept: '.xlsx',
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
      text: 'Chấm tập trung (Limited): mã đề 4 chữ số, 2 chữ số đầu là mã môn. Câu 1–40 Phần I, 41–48 Phần II, 49–54 Phần III; câu không dùng để trắng.',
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

  const keySection = el('section', { class: 'key-section' });
  const keyHead = el('div', { class: 'key-head' });
  keyHead.append(el('div', {}, el('h3', { text: 'Mã đề' }), tabHost, keySummary),
    el('button', { type: 'button', class: 'btn btn-sm', text: 'Sửa mã đề', onclick: () => {
      options.open = true;
      codesInput.focus();
    } }));
  const tools = el('details', { class: 'kg-options' }, el('summary', { text: 'Nhập / xuất đáp án' }));
  keySection.append(
    keyHead, tools, keyHost
  );
  tools.append(field(isCentralExam ? 'Excel đáp án tổng hợp (Câu\\Mã đề)' : 'Excel SmartTest / YoungMix', excelInput), excelStatus);
  excelInput.addEventListener('change', async () => {
    const file = excelInput.files?.[0];
    if (!file) return;
    const kind = draft.sheetKind;
    excelInput.disabled = true;
    excelStatus.textContent = 'Đang đọc đáp án…';
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 8 * 1024 * 1024) throw new Error('Chọn tệp .xlsx không quá 8 MB.');
      const sheets = await readXlsx(await file.arrayBuffer());
      let imported;
      if (isCentralExam) {
        imported = importCentralKeys(sheets);
      } else {
        const looksCentral = sheets.some((rows) => normHead(rows?.[0]?.[0]) === 'cau\\made');
        if (looksCentral) {
          throw new Error('Tệp này là bảng đáp án chấm tập trung (nhiều môn). Hãy tạo bài với tuỳ chọn “Chấm tập trung (Limited)”.');
        }
        imported = importAnswerKeys(sheets, draft.sections);
      }
      if (kind !== draft.sheetKind) throw new Error('Loại phiếu đã đổi. Hãy chọn lại tệp.');
      if (kind === '3part-3code' && imported.codes.some((code) => !/^\d{3}$/.test(code))) {
        throw new Error('Tất cả mã đề trong Excel phải có đúng 3 chữ số. Dùng ô dạng văn bản để giữ số 0 ở đầu.');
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
  tools.append(toolbar);
  const typed = el('input', { type: 'checkbox', checked: isCentralExam, onchange: () => renderKeys() });
  tools.append(el('label', { class: 'kg-typed' }, typed, 'Nhập bằng ô chữ / nhiều đáp án đúng'));
  toolbar.append(
    el('button', {
      type: 'button', class: 'btn btn-sm', text: 'QR đáp án',
      onclick: () => openQrTools({
        title: 'QR đáp án',
        hint: 'Quét QR đáp án KIM Grade hoặc QR đáp án TNMaker (type 6, tối đa 9 mã đề mỗi QR).',
        getPayload: () => {
          const key = draft.keys[selectedCode];
          const answers = Object.fromEntries(Object.keys(PART_LABEL).map((part) =>
            [part, Array.from(key[part] || [], (v) => String(v ?? '').trim()).slice(0, lastFilled(key[part]))]));
          return { type: 'key', code: selectedCode, answers };
        },
        onRead: (payload) => {
          if (payload.type !== 'key' && payload.type !== 'keys') {
            throw new Error('Đây là QR bài làm, không phải QR đáp án.');
          }
          const entries = payload.type === 'keys'
            ? Object.entries(payload.keys).map(([code, answers]) => ({ code, answers }))
            : [{ code: payload.code, answers: payload.answers }];
          if (!entries.length) throw new Error('QR không chứa đáp án.');
          for (const { code, answers } of entries) {
            if (draft.sheetKind === 'bgd-2025' && code.length !== 4) {
              throw new Error(`Mã đề ${code} trong QR không phải 4 số. Phiếu Bộ GDĐT cần mã đề 4 số (vd. 0101).`);
            }
            if (draft.sheetKind === '3part-3code' && code.length !== 3) {
              throw new Error(`Mã đề ${code} trong QR không phải 3 số. Phiếu này cần mã đề 3 số (vd. 101).`);
            }
            if (Object.keys(PART_LABEL).some((part) => (answers[part]?.length || 0) > draft.sections[part].count)) {
              throw new Error(`Mã ${code}: số câu trong QR vượt cấu hình của bài này.`);
            }
          }
          const overwrite = entries.filter(({ code }) => filledCount(draft.keys[code]) > 0).map(({ code }) => code);
          if (overwrite.length && !window.confirm(`Thay đáp án của mã ${overwrite.join(', ')}?`)) return false;
          for (const { code, answers } of entries) {
            draft.keys[code] = answers;
            if (!draft.codes.includes(code)) draft.codes.push(code);
          }
          selectedCode = entries[0].code;
          codesInput.value = draft.codes.join(', ');
          renderTabs();
          renderKeys();
          const via = payload.source === 'tnmaker' ? 'QR TNMaker' : 'QR';
          excelStatus.textContent = entries.length === 1
            ? `Đã nhập mã ${entries[0].code} từ ${via}. Kiểm tra rồi bấm Lưu đáp án.`
            : `Đã nhập ${entries.length} mã đề từ ${via}: ${entries.map(({ code }) => code).join(', ')}. Kiểm tra rồi bấm Lưu đáp án.`;
          return true;
        },
      }),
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
              renderTabs();
              tabHost.querySelector('.active')?.focus();
              renderKeys();
            },
          },
          el('span', { text: code }),
          el('i', { class: 'code-dot', 'aria-hidden': 'true', title: `${filledCount(draft.keys[code])} đáp án` })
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

  function choiceRow(question, answers, read, write, multi = false) {
    const choices = el('div', { class: 'kg-choices', role: 'group', 'aria-label': question });
    const cue = multi ? el('small', { class: 'muted', 'aria-live': 'polite', style: { flexBasis: '100%' } }) : null;
    const buttons = answers.map((answer) => {
      const tick = multi && answer === '*';
      return el('button', {
        type: 'button',
        class: `kg-choice${tick ? ' kg-choice-tick' : ''}`,
        text: tick ? '✓' : answer,
        ...(tick ? { 'aria-label': 'Sai đề, cho đủ điểm', title: 'Sai đề, cho đủ điểm' } : {}),
        ...(!multi && answer === '*' ? { title: 'Chấp nhận cả Đ lẫn S' } : {}),
        onclick: () => {
          const selected = read().split('|').filter((x) => /^[A-D]$/.test(x));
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
        cue.hidden = !cue.textContent;
      }
    }
    sync();
    choices.append(...buttons);
    if (cue) choices.append(cue);
    return choices;
  }

  function renderKeys() {
    keyHost.replaceChildren();
    const key = (draft.keys[selectedCode] = draft.keys[selectedCode] || emptyKey(draft.sections));
    const s = draft.sections;

    if (s.part1.count) {
      const sec = el('div', { class: 'key-block' });
      sec.append(el('div', { class: 'key-block-head' }, el('h4', { text: 'Phần I — Trắc nghiệm' }), el('span', { class: 'muted', text: `${s.part1.count} câu` })),
        el('p', { class: 'muted small', text: 'A|B: chấp nhận A, B hoặc cả A và B. *: sai đề, cho đủ điểm kể cả bỏ trống.' }));
      const grid = el('div', { class: typed.checked ? 'key-grid' : 'kg-answer-grid' });
      for (let q = 0; q < s.part1.count; q += 1) {
        if (!typed.checked) {
          grid.append(el('div', { class: 'kg-answer-row' }, el('span', { text: String(q + 1) }),
            choiceRow(`Phần I, câu ${q + 1}`, ['A', 'B', 'C', 'D', '*'], () => key.part1[q] || '', (v) => { key.part1[q] = v; }, true)));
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
        if (draft.sheetKind === 'bgd-2025' && codes.some((code) => !/^\d{4}$/.test(code))) {
          options.open = true;
          editorStatus.textContent = 'Mã đề của phiếu gốc Bộ GDĐT phải có đúng 4 chữ số (ví dụ 0101).';
          codesInput.focus();
          return;
        }
        if (draft.sheetKind === '3part-3code' && codes.some((code) => !/^\d{3}$/.test(code))) {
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
          sheetKind: kindSelect.value,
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
                : SHEETS[exam.sheetKind] || sheetBadge(exam.sheetKind),
            })),
          el('span', { class: 'kg-exam-meta', text: exam.className || 'Trống' }, el('small', { text: fmtDate(exam.createdAt) })),
          el('span', { class: 'kg-exam-meta', text: isCentral ? 'Số môn' : 'Số câu' }, el('strong', { text: isCentral ? subjects : total }))),
        el('details', { class: 'kg-exam-actions' }, el('summary', { text: 'Thao tác' }),
          el('div', { class: 'btn-row' },
            el('button', { type: 'button', class: 'btn btn-sm', text: 'Chấm bài', onclick: () => go('scan') }),
            el('button', { type: 'button', class: 'btn btn-sm', text: `Kết quả (${count})`, onclick: () => go('results') }),
            el('button', { type: 'button', class: 'btn btn-sm', text: 'In phiếu', onclick: () => openPrintDialog(exam) }),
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
