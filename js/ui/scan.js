import { el, icon, openModal, closeModal, confirmDialog, toast, emptyState, fmtNum, photoWithFlags } from './common.js';
import { state, examById, studentBySbd, upsertResult, setActiveExam, uid, DEFAULT_SETTINGS } from '../state.js';
import { buildSheet, sheetBadge, codeDigitsOf, choicesOf } from '../layout.js';
import { decodeSheet } from '../omr.js';
import { detectPaperQuad, warpQuad } from '../docscan.js';
import { gradeResult, totalMax, sectionsForCode, sectionOffsets, subjectOfCode } from '../grader.js';
import { createAnswerForm } from './answer-form.js';
import { openLiveCamera } from './live-camera.js';
import { openQrTools } from './qr-tools.js';
import { detectDeviceProfile, createAdaptiveTuner } from '../device.js';

let queue = [];
let busy = false;
let queueHost = null;
let progressHost = null;
let rootRef = null;
let autoSaveToggle = null;

// Hồ sơ thiết bị chọn cỡ ảnh OMR phù hợp; nếu máy chạy chậm thực tế thì
// bộ điều tiết tự hạ dần (không xuống dưới SCAN_MIN_WIDTH).
const deviceProfile = detectDeviceProfile();
const scanTuner = createAdaptiveTuner(deviceProfile);

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

function revokeQueue() {
  for (const item of queue) {
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
  }
}

function resetQueue() {
  revokeQueue();
  queue = [];
}

/** Tên môn suy từ tiền tố mã đề (chấm tập trung); rỗng nếu không có. */
function subjectName(exam, code) {
  const prefix = subjectOfCode(code);
  if (!prefix) return '';
  return exam?.subjectNames?.[prefix] || `Môn ${prefix}`;
}

/** Cảnh báo OMR còn nằm trong số câu dùng của mã đề. */
function flagsForCode(exam, decoded, code) {
  const s = sectionsForCode(exam, code);
  return (decoded?.flags || []).filter((f) => {
    const [part, index] = String(f.key).split('|');
    return !Object.hasOwn(s, part) || Number(index) < s[part].count;
  });
}

function loadViaImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Trình duyệt không đọc được ảnh này. Hãy dùng JPG/PNG hoặc chụp lại.'));
    };
    img.src = url;
  });
}

export async function decodeFile(file, exam) {
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      bitmap = await loadViaImage(file);
    }
  }

  // Người dùng chỉnh "Độ nét ảnh" trong Cài đặt thì ưu tiên trị đó; còn mặc định
  // thì dùng cỡ ảnh thích ứng theo thiết bị (máy chậm tự hạ dần).
  const configuredW = Math.round(Number(state.settings?.scanMaxWidth) || 0);
  const maxW = configuredW > 0 && configuredW !== DEFAULT_SETTINGS.scanMaxWidth ? configuredW : scanTuner.width;
  const scale = Math.min(1, maxW / (bitmap.width || 1));
  const w = Math.max(1, Math.round((bitmap.width || 1) * scale));
  const h = Math.max(1, Math.round((bitmap.height || 1) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const imageData = ctx.getImageData(0, 0, w, h);
  const sheet = buildSheet(exam.sheetKind);
  const started = performance.now();
  const fillThreshold = Number(state.settings?.fillThreshold);
  const faintThreshold = Number(state.settings?.faintThreshold);
  const scanOpts = {
    maxWidth: maxW,
    ...(Number.isFinite(fillThreshold) && fillThreshold > 0 ? { fillThreshold } : null),
    ...(Number.isFinite(faintThreshold) && faintThreshold > 0 ? { faintThreshold } : null),
  };

  // Nhận diện 4 góc tờ phiếu rồi làm thẳng như máy scan (bỏ mặt bàn thừa).
  // Nếu ảnh đã cắt sát phiếu hoặc không chắc 4 góc thì giữ nguyên ảnh gốc.
  let source = imageData;
  let cropped = false;
  let decoded;
  if (state.settings?.autoCrop !== false) {
    try {
      const quad = detectPaperQuad(imageData);
      if (quad) {
        const flat = warpQuad(imageData, quad, { maxWidth: maxW });
        if (flat.width >= 64 && flat.height >= 64) {
          try {
            const decodedWarped = decodeSheet(flat, sheet, scanOpts);
            decoded = decodedWarped;
            source = flat;
            cropped = true;
          } catch {
            /* làm thẳng không đọc được → thử lại ảnh gốc bên dưới */
          }
        }
      }
    } catch {
      /* lỗi nhận diện góc: dùng ảnh gốc */
    }
  }
  if (!cropped) decoded = decodeSheet(imageData, sheet, scanOpts);
  scanTuner.record(performance.now() - started);
  decoded.flags = flagsForCode(exam, decoded, decoded.code);
  decoded.cropped = cropped;

  const sw = source.width;
  const sh = source.height;
  let srcCanvas = canvas;
  if (source !== imageData) {
    srcCanvas = document.createElement('canvas');
    srcCanvas.width = sw;
    srcCanvas.height = sh;
    const sctx = srcCanvas.getContext('2d');
    sctx.putImageData(new ImageData(new Uint8ClampedArray(source.data), sw, sh), 0, 0);
  }

  const pw = Math.min(deviceProfile.previewMaxWidth, sw);
  const ph = Math.max(1, Math.round((sh * pw) / sw));
  const preview = document.createElement('canvas');
  preview.width = pw;
  preview.height = ph;
  const pctx = preview.getContext('2d');
  pctx.fillStyle = '#ffffff';
  pctx.fillRect(0, 0, pw, ph);
  pctx.drawImage(srcCanvas, 0, 0, pw, ph);
  const blob = await new Promise((resolve) => preview.toBlob(resolve, 'image/jpeg', 0.72));

  return {
    previewBlob: blob,
    previewUrl: URL.createObjectURL(blob),
    width: sw,
    height: sh,
    decoded,
  };
}

function sectionQuestionNo(exam, key, code = '') {
  const [sec, q] = String(key).split('|');
  const n = Number(q);
  const off = sectionOffsets(exam, code);
  if (sec === 'part1') return String(n + 1);
  if (sec === 'part2') return String(off.part2 + n + 1);
  if (sec === 'part3') return String(off.part3 + n + 1);
  if (sec === 'sbd') return `SBD cột ${n + 1}`;
  if (sec === 'code') return `Mã đề cột ${n + 1}`;
  return `${sec} ${q}`;
}

function flagText(exam, f, code = '') {
  const q = sectionQuestionNo(exam, f.key, code);
  if (f.type === 'double') return `${q}: tô nhiều ô (${f.chosen}/${f.other})`;
  if (f.type === 'faint') return `${q}: ô tô mờ`;
  if (f.type === 'glare') return `${q}: nghi bị chói${f.chosen ? ` (${f.chosen}?)` : ''}`;
  return `${q}: cần soát`;
}

/**
 * Lưu một bài từ hàng đợi (ảnh OMR hoặc nhập tay). Dùng chung cho nút
 * "Lưu & bài tiếp" trong hộp soát và luồng tự lưu khi quét hàng loạt.
 */
async function persistResult(exam, item, { sbd, code, answers, source }) {
  const key = exam.keys?.[code];
  const graded = key ? gradeResult(exam, code, answers) : null;
  const student = studentBySbd(sbd);
  const existing = state.results.find((r) => r.examId === exam.id && String(r.sbd) === String(sbd));

  const scanPhoto = item.previewBlob
    ? {
      examId: exam.id,
      sbd,
      blob: item.previewBlob,
      w: item.width,
      h: item.height,
      mime: 'image/jpeg',
      createdAt: new Date().toISOString(),
    }
    : null;

  await upsertResult({
    examId: exam.id,
    sbd,
    name: student?.name || '',
    className: student?.className || '',
    room: student?.room || '',
    code,
    answers,
    score: graded ? graded.score : 0,
    max: graded ? graded.max : totalMax(exam, code),
    detail: graded ? graded.detail : null,
    correct: graded ? graded.correct : null,
    flags: item.decoded?.flags || [],
    source: source || (item.file ? 'omr' : 'manual'),
    note: key ? '' : 'Chưa có đáp án cho mã đề này',
  }, { scanPhoto });

  return { graded, replaced: !!existing, key };
}

function saveFailure(error) {
  return error?.name === 'QuotaExceededError'
    ? 'Bộ nhớ đầy. Sao lưu và giải phóng dung lượng rồi thử lưu lại.'
    : 'Không ghi được bài. Phiếu vẫn ở hàng đợi; hãy thử lưu lại.';
}

/**
 * Quét hàng loạt: ảnh đọc được đủ SBD + mã đề có đáp án thì lưu ngay,
 * không bắt người dùng bấm "Soát" từng ảnh.
 */
async function tryAutoSave(exam, item) {
  if (item.saved) return false;
  const d = item.decoded;
  if (!d) return false;
  const sbd = String(d.sbd || '').trim();
  const code = String(d.code || '').trim();
  if (!sbd || !code) return false;
  const digits = codeDigitsOf(exam.sheetKind);
  if (code.length !== digits || !/^\d+$/.test(code)) return false;
  if (d.flags?.some((flag) => /^(sbd|code)\|/.test(flag.key))) return false;
  if (d.flags?.some((flag) => flag.type === 'double' && flag.key.startsWith('part1|'))) return false;
  // Nghi chói đèn: ô có thể đã tô mà đọc ra trống, phải để người chấm xem ảnh.
  if (d.flags?.some((flag) => flag.type === 'glare')) return false;
  if (!exam.keys?.[code]) return false;
  if (String(sbd).length < 4) return false;

  const dup = queue.find((x) => x !== item && x.saved && x.savedSbd === sbd);
  if (dup) {
    item.duplicateOf = dup.file?.name || 'khác';
    return false;
  }

  try {
    const { graded, replaced } = await persistResult(exam, item, {
      sbd,
      code,
      answers: d.answers || { part1: [], part2: [], part3: [] },
      source: 'omr',
    });
    item.saved = true;
    item.autoSaved = true;
    item.savedSbd = sbd;
    item.replaced = replaced;
    item.score = graded?.score;
    return true;
  } catch (err) {
    item.saveError = saveFailure(err);
    return false;
  }
}

function openReview(item) {
  const exam = examById(state.activeExamId);
  if (!exam) return;

  const decoded = item.decoded || {
    sbd: '',
    code: '',
    answers: { part1: [], part2: [], part3: [] },
    flags: [],
  };

  const sbdInput = el('input', {
    type: 'text',
    class: 'input',
    inputmode: 'numeric',
    autocomplete: 'off',
    maxlength: 12,
    value: decoded.sbd || '',
    placeholder: 'VD: 01234',
  });
  const codeInput = el('input', {
    type: 'text',
    class: 'input',
    autocomplete: 'off',
    maxlength: 8,
    value: decoded.code || exam.codes?.[0] || '',
    placeholder: exam.codes?.[0] || '101',
  });
  const codeHint = el('p', { class: 'muted small', hidden: true });
  const studentNote = el('p', { class: 'muted small' });
  const scoreBox = el('div', { class: 'score-preview' });
  const flagTitle = el('h4', { class: 'flag-title' });
  const flagList = el('div', { class: 'flag-list' });
  const formHost = el('div', {});

  let builtCode = null;
  let form = null;

  function currentFlags() {
    return flagsForCode(exam, decoded, codeInput.value.trim());
  }

  const photoHost = el('div', {});
  function renderPhoto() {
    if (!item.previewUrl) return;
    photoHost.replaceChildren(
      photoWithFlags(
        el('img', { class: 'review-photo', src: item.previewUrl, alt: 'Ảnh phiếu vừa chụp' }),
        currentFlags()
      )
    );
  }

  function renderFlags() {
    const code = codeInput.value.trim();
    const flags = currentFlags();
    flagTitle.textContent = flags.length ? `Cần soát ${flags.length} chỗ` : 'Không có cảnh báo';
    flagList.replaceChildren();
    flags.forEach((f, i) => {
      flagList.append(
        el('button', {
          type: 'button',
          class: 'flag-chip',
          text: `${i + 1}. ${flagText(exam, f, code)}`,
          onclick: () => form?.focusFlag(f.key),
        })
      );
    });
    renderPhoto();
  }

  function buildForm(code) {
    const sections = sectionsForCode(exam, code);
    const answers = form ? form.getAnswers() : decoded.answers || {};
    form = createAnswerForm({
      sections,
      answers,
      key: exam.keys?.[code] || null,
      flags: currentFlags(),
      onChange: () => updateScore(),
      base: sectionOffsets(exam, code),
      choices: choicesOf(exam.sheetKind),
    });
    formHost.replaceChildren(form.root);
    builtCode = code;
  }

  function refreshStudent() {
    const sbd = sbdInput.value.trim();
    const student = sbd ? studentBySbd(sbd) : null;
    studentNote.textContent = student
      ? `Khớp danh bạ: ${student.name}${student.className ? ` · ${student.className}` : ''}${student.room ? ` · Phòng ${student.room}` : ''}`
      : sbd
        ? 'Không có trong danh bạ — vẫn lưu bình thường.'
        : 'Chưa nhập SBD.';
    studentNote.classList.toggle('ok', !!student);
  }

  function refreshCodeHint() {
    const code = codeInput.value.trim();
    if (!exam.central) {
      codeHint.hidden = true;
      codeHint.textContent = '';
      return;
    }
    codeHint.hidden = false;
    const s = sectionsForCode(exam, code);
    const subj = subjectName(exam, code);
    codeHint.textContent = exam.keys?.[code]
      ? `${subj || `Mã ${code}`} · dùng ${s.part1.count}/${s.part2.count}/${s.part3.count} câu`
      : `${subj || `Mã ${code}`} · chưa có đáp án cho mã này`;
  }

  function updateScore() {
    const code = codeInput.value.trim();
    const key = exam.keys?.[code];
    const answers = form.getAnswers();
    if (!key) {
      scoreBox.replaceChildren(
        el('div', { class: 'score-main muted', text: '—' }),
        el('div', { class: 'score-label', text: code ? `Chưa có đáp án cho mã ${code}` : 'Chưa nhập mã đề' })
      );
      scoreBox.classList.add('warn');
      return;
    }
    const g = gradeResult(exam, code, answers);
    scoreBox.classList.remove('warn');
    scoreBox.replaceChildren(
      el('div', { class: 'score-main', text: `${fmtNum(g.score, 2)}` }),
      el('div', { class: 'score-label', text: `điểm / ${fmtNum(g.max, 0)} · I ${g.correct.part1} · II ${g.correct.part2} ý · III ${g.correct.part3}` })
    );
  }

  function onCodeChanged() {
    const code = codeInput.value.trim();
    if (code !== builtCode) buildForm(code);
    renderFlags();
    refreshCodeHint();
    updateScore();
  }

  sbdInput.addEventListener('input', refreshStudent);
  codeInput.addEventListener('input', onCodeChanged);
  codeInput.addEventListener('change', onCodeChanged);

  // Ảnh + cảnh báo
  const left = el('div', { class: 'review-left' });
  if (item.previewUrl) {
    left.append(photoHost);
  } else {
    left.append(el('div', { class: 'review-photo placeholder', html: icon('edit', 28) + '<span>Nhập tay</span>' }));
  }
  left.append(el('p', { class: 'photo-note', text: 'Ảnh chỉ lưu trên máy này, không gửi lên máy chủ nào.' }));
  left.append(flagTitle, flagList);

  const right = el('div', { class: 'review-right' });
  const meta = el('div', { class: 'form-grid cols-2' });
  meta.append(
    el('label', { class: 'field' }, el('span', { class: 'field-label', text: 'Số báo danh' }), sbdInput),
    el('label', { class: 'field' }, el('span', { class: 'field-label', text: 'Mã đề' }), codeInput)
  );
  right.append(meta, codeHint, studentNote, scoreBox, formHost);

  const body = el('div', { class: 'review' }, left, right);

  const footer = el('div', { class: 'btn-row spread' });
  const leftBtns = el('div', { class: 'btn-row' });
  leftBtns.append(
    el('button', {
      type: 'button', class: 'btn', text: 'Tạo QR bài làm',
      onclick: () => openQrTools({
        title: 'QR bài làm',
        getPayload: () => ({
          type: 'submission', code: codeInput.value.trim(), sbd: sbdInput.value.trim(), answers: form.getAnswers(),
        }),
      }),
    }),
    el('button', {
      type: 'button',
      class: 'btn',
      text: 'Bỏ qua',
      onclick: () => {
        closeModal();
        renderQueue();
      },
    })
  );

  const saveBtn = el('button', {
    type: 'button',
    class: 'btn btn-primary',
    html: icon('check', 17) + '<span>Lưu & bài tiếp</span>',
    onclick: async () => {
      const sbd = sbdInput.value.trim();
      if (!sbd) {
        toast('Nhập số báo danh trước khi lưu', 'warn');
        sbdInput.focus();
        return;
      }
      const code = codeInput.value.trim();
      const codeLen = codeDigitsOf(exam.sheetKind);
      if (code.length !== codeLen || !/^\d+$/.test(code)) {
        toast(`Nhập mã đề đúng ${codeLen} chữ số, kể cả số 0 ở đầu.`, 'warn');
        codeInput.focus();
        return;
      }
      const answers = form.getAnswers();

      const existing = state.results.find((r) => r.examId === exam.id && String(r.sbd) === String(sbd));
      if (existing) {
        const ok = await confirmDialog({
          title: 'Trùng số báo danh',
          message: `SBD ${sbd} đã có bài trong kỳ này. Thay thế bài cũ?`,
          okText: 'Thay thế',
          danger: true,
        });
        if (!ok) return;
      }

      let saved;
      try {
        saved = await persistResult(exam, item, { sbd, code, answers, source: item.source || (item.file ? 'omr' : 'manual') });
      } catch (err) {
        item.saveError = saveFailure(err);
        renderQueue();
        toast(`Chưa lưu: ${item.saveError}`, 'warn');
        return;
      }
      const graded = saved.graded;

      item.saveError = '';
      item.saved = true;
      item.savedSbd = sbd;
      closeModal();
      renderQueue();
      toast(`Đã lưu SBD ${sbd}${graded ? ` · ${fmtNum(graded.score, 2)} điểm` : ''}`, 'ok');

      const next = queue.find((i) => i.status === 'ready' && !i.saved);
      if (next) setTimeout(() => openReview(next), 260);
    },
  });

  footer.append(leftBtns, saveBtn);

  const initialCode = codeInput.value.trim();
  buildForm(initialCode);
  renderFlags();
  refreshCodeHint();
  refreshStudent();
  updateScore();

  openModal({
    title: item.source === 'qr' ? 'Soát bài làm từ QR' : item.file ? 'Soát phiếu đã quét' : 'Nhập bài thủ công',
    subtitle: item.source === 'qr' || item.file ? 'Kiểm tra SBD, mã đề và đáp án rồi lưu.' : 'Nhập SBD và tô đáp án bằng tay.',
    wide: true,
    body,
    footer,
  });
}

function renderProgress() {
  if (!progressHost) return;
  progressHost.replaceChildren();
  if (!queue.length) return;

  const done = queue.filter((i) => i.status === 'ready' || i.status === 'error').length;
  const saved = queue.filter((i) => i.saved).length;
  const pct = Math.round((done / queue.length) * 100);

  progressHost.append(
    el(
      'div',
      { class: 'progress-row' },
      el('div', { class: 'progress-text', text: `${done}/${queue.length} ảnh đã đọc · ${saved} bài đã lưu` }),
      el('div', { class: 'progress-track' }, el('div', { class: 'progress-fill', style: { width: `${pct}%` } }))
    )
  );
}

function renderQueue() {
  if (!queueHost) return;
  const exam = examById(state.activeExamId);
  queueHost.replaceChildren();
  renderProgress();

  if (!queue.length) return;

  const list = el('ul', { class: 'queue-list' });
  queue.forEach((item, index) => {
    const row = el('li', { class: `queue-item status-${item.status}${item.saved ? ' saved' : ''}` });

    const thumb = el('div', { class: 'queue-thumb' });
    if (item.previewUrl) thumb.append(el('img', { src: item.previewUrl, alt: '' }));
    else thumb.append(el('span', { html: icon('edit', 18) }));

    const main = el('div', { class: 'queue-main' });
    const title = el('div', { class: 'queue-title' });
    if (item.status === 'pending') title.append(el('strong', { text: `Ảnh ${index + 1}` }), el('span', { class: 'muted', text: item.file?.name || '' }));
    else if (item.status === 'busy') title.append(el('strong', { text: 'Đang đọc…' }));
    else if (item.status === 'ready') {
      const d = item.decoded || {};
      title.append(el('strong', { text: d.sbd ? `SBD ${d.sbd}` : 'Chưa đọc được SBD' }));
      title.append(el('span', { class: 'muted', text: d.code ? ` · mã ${d.code}` : '' }));
      if (exam && d.code && (exam.central || exam.subjectNames)) {
        const subj = subjectName(exam, d.code);
        if (subj) title.append(el('span', { class: 'muted', text: ` · ${subj}` }));
      }
      if (item.saved) title.append(el('span', { class: 'pill pill-teal', text: item.autoSaved ? 'tự lưu' : 'đã lưu' }));
      else if (item.saveError) title.append(el('span', { class: 'pill pill-amber', text: 'chưa lưu' }));
      else if (item.duplicateOf) title.append(el('span', { class: 'pill pill-amber', text: 'trùng SBD' }));
      else if (d.flags?.length) title.append(el('span', { class: 'pill pill-amber', text: `${d.flags.length} cảnh báo` }));
    } else if (item.status === 'error') {
      title.append(el('strong', { class: 'danger-text', text: 'Không đọc được' }));
      main.append(el('p', { class: 'error-text', text: item.error }));
    }

    main.prepend(title);

    if (item.status === 'ready') {
      const stu = item.decoded?.sbd ? studentBySbd(item.decoded.sbd) : null;
      if (stu && (stu.name || stu.className || stu.room)) {
        const info = [stu.name, stu.className, stu.room ? `Phòng ${stu.room}` : ''].filter(Boolean).join(' · ');
        main.append(el('p', { class: 'muted small', text: info }));
      }
      if (item.saveError) {
        main.append(el('p', { class: 'error-text', text: `Chưa lưu được: ${item.saveError}` }));
      } else if (item.duplicateOf) {
        main.append(el('p', { class: 'muted small', text: `Trùng SBD với ảnh ${item.duplicateOf}. Bấm “Soát” để kiểm tra.` }));
      } else if (!item.saved) {
        main.append(el('p', { class: 'muted small', text: 'Bấm “Soát” để kiểm tra và lưu.' }));
      }
    }

    const actions = el('div', { class: 'queue-actions' });
    if (item.status === 'ready') {
      actions.append(
        el('button', {
          type: 'button',
          class: `btn btn-sm${item.saved ? '' : ' btn-primary'}`,
          text: item.saved ? 'Xem lại' : 'Soát',
          onclick: () => openReview(item),
        })
      );
    }
    if (item.status === 'error') {
      actions.append(
        el('button', {
          type: 'button',
          class: 'btn btn-sm',
          text: 'Thử lại',
          onclick: () => {
            item.status = 'pending';
            item.error = '';
            renderQueue();
            processQueue();
          },
        })
      );
    }
    actions.append(
      el('button', {
        type: 'button',
        class: 'icon-btn icon-btn-danger',
        html: icon('trash', 15),
        'aria-label': 'Xoá ảnh khỏi hàng đợi',
        onclick: () => {
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
          queue = queue.filter((x) => x !== item);
          renderQueue();
        },
      })
    );

    row.append(thumb, main, actions);
    list.append(row);
  });

  queueHost.append(list);
}

async function processQueue() {
  if (busy) return;
  const exam = examById(state.activeExamId);
  if (!exam) return;
  busy = true;
  const snapshot = exam.id;
  let autoSaved = 0;

  for (const item of queue) {
    if (item.status !== 'pending') continue;
    if (state.activeExamId !== snapshot) break;

    item.status = 'busy';
    renderQueue();
    await nextFrame();

    try {
      const res = await decodeFile(item.file, exam);
      Object.assign(item, res);
      item.status = 'ready';
      if (autoSaveToggle?.checked && (await tryAutoSave(exam, item))) autoSaved += 1;
    } catch (err) {
      item.status = 'error';
      item.error = err?.message || String(err);
    }
    renderQueue();
    await nextFrame();
  }

  busy = false;
  renderQueue();

  if (autoSaved > 0) toast(`Đã tự lưu ${autoSaved} bài đọc được`, 'ok');

  const modalOpen = !!document.querySelector('.modal-overlay.show');
  const next = queue.find((i) => i.status === 'ready' && !i.saved);
  if (next && !modalOpen && state.activeExamId === snapshot) openReview(next);
}

async function addFiles(files) {
  const exam = examById(state.activeExamId);
  if (!exam) {
    toast('Chọn kỳ thi trước khi thêm ảnh', 'warn');
    return;
  }
  const list = [...(files || [])].filter(
    (f) => (f.type && f.type.startsWith('image/')) || /\.(jpe?g|png|webp|bmp)$/i.test(f.name || '')
  );
  if (!list.length) {
    toast('Không có ảnh hợp lệ (JPG, PNG, WebP)', 'warn');
    return;
  }
  // Thư mục ảnh: sắp xếp theo tên tệp để thứ tự chấm ổn định.
  list.sort((a, b) => String(a.webkitRelativePath || a.name || '').localeCompare(String(b.webkitRelativePath || b.name || ''), 'vi', { numeric: true }));
  for (const file of list) queue.push({ id: uid('q'), file, status: 'pending', saved: false });
  renderQueue();
  processQueue();
}

export function renderScan(root, ctx) {
  rootRef = root;
  queueHost = null;
  progressHost = null;

  const exam = examById(state.activeExamId);

  const head = el('div', { class: 'page-head' });
  const photosMode = new URLSearchParams(location.hash.split('?')[1]).get('mode') === 'photos';
  const select = el(
    'select',
    { class: 'select' },
    el('option', { value: '', text: '— Chọn kỳ thi —', disabled: true }),
    ...state.exams.map((e) => el('option', { value: e.id, text: e.name }))
  );
  select.value = exam?.id || '';

  const actions = el('div', { class: 'btn-row scan-actions' });
  actions.append(
    el('button', {
      type: 'button', class: 'btn', text: 'Chấm từ QR', disabled: !exam,
      onclick: () => openQrTools({
        title: 'Quét QR bài làm',
        onRead: (decoded) => {
          if (decoded.type !== 'submission') {
            throw new Error(decoded.type === 'keys'
              ? 'Đây là QR đáp án TNMaker. Hãy nhập trong màn Đáp án.'
              : 'Đây là QR đáp án. Hãy nhập trong màn Đáp án.');
          }
          if (state.activeExamId !== exam.id) throw new Error('Bài kiểm tra đã đổi. Hãy mở lại trình quét.');
          const key = exam.keys?.[decoded.code];
          if (!key || !Object.values(key).some((part) => part?.some(Boolean))) {
            throw new Error(`Chưa có đáp án cho mã ${decoded.code}.`);
          }
          const sections = sectionsForCode(exam, decoded.code);
          if (Object.keys(decoded.answers).some((part) => decoded.answers[part].length > sections[part].count)) {
            throw new Error('Số câu trong QR vượt cấu hình của mã đề.');
          }
          openReview({ id: uid('qr'), decoded, source: 'qr' });
        },
      }),
    }),
    el('button', {
      type: 'button',
      class: `btn btn-camera${photosMode ? '' : ' btn-primary'}`,
      disabled: !exam,
      html: icon('camera', 18) + '<span>Chụp phiếu</span>',
      onclick: () => openLiveCamera({
        sheet: buildSheet(exam.sheetKind),
        onCapture: (file) => addFiles([file]),
        onFallback: () => cameraInput.click(),
      }),
    }),
    el('button', {
      type: 'button',
      class: `btn btn-upload${photosMode ? ' btn-primary' : ''}`,
      disabled: !exam,
      html: icon('scan', 18) + '<span>Tải ảnh lên</span>',
      onclick: () => fileInput.click(),
    }),
    el('button', {
      type: 'button',
      class: 'btn',
      disabled: !exam,
      title: 'Chọn cả thư mục ảnh scan (nhiều ảnh) để chấm hàng loạt',
      html: icon('folder', 18) + '<span>Thư mục ảnh</span>',
      onclick: () => folderInput.click(),
    }),
    el('button', {
      type: 'button',
      class: 'btn',
      html: icon('edit', 18) + '<span>Nhập tay</span>',
      disabled: !exam,
      onclick: () => {
        if (!exam) {
          toast('Chọn kỳ thi trước', 'warn');
          return;
        }
        openReview({ id: uid('manual'), decoded: null, previewUrl: null, previewBlob: null });
      },
    })
  );

  head.append(el('div', {}, el('h1', { text: photosMode ? 'Quét ảnh' : 'Chấm bài' }), el('p', {
    class: 'page-sub',
    text: photosMode
      ? 'Tải ảnh phiếu đã chụp lên để đọc và chấm.'
      : 'Dùng mẫu in từ KIM Grade. Chụp đủ bốn góc, kiểm tra thông tin rồi lưu — hoặc chọn cả thư mục ảnh để chấm hàng loạt.',
  })), actions);

  const fileInput = el('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' } });
  const folderInput = el('input', {
    type: 'file',
    accept: 'image/*',
    multiple: true,
    webkitdirectory: true,
    style: { display: 'none' },
  });
  const cameraInput = el('input', { type: 'file', accept: 'image/*', capture: 'environment', style: { display: 'none' } });
  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });
  folderInput.addEventListener('change', () => {
    addFiles(folderInput.files);
    folderInput.value = '';
  });
  cameraInput.addEventListener('change', () => {
    addFiles(cameraInput.files);
    cameraInput.value = '';
  });

  const savedCheck = el('input', { type: 'checkbox', checked: !exam?.sheetKind?.startsWith('tnm-'), 'aria-label': 'Tự lưu ảnh đọc được' });
  autoSaveToggle = savedCheck;
  const autoSaveRow = el(
    'label',
    { class: 'scan-auto' },
    savedCheck,
    el(
      'span',
      {},
      el('strong', { text: 'Tự lưu ảnh đọc được' }),
      el('small', { class: 'muted', text: 'Ảnh đủ SBD và mã đề có đáp án sẽ được lưu ngay, không cần bấm Soát. Ảnh thiếu SBD hoặc chưa có đáp án vẫn chờ soát.' })
    )
  );

  const examCard = el('section', { class: 'card exam-picker' });
  const isCentral = !!exam?.central;
  const keyCodes = Object.keys(exam?.keys || {});
  const subjectCount = new Set(keyCodes.map((c) => subjectOfCode(c)).filter(Boolean)).size;
  examCard.append(
    el('div', { class: 'picker-row' }, el('span', { class: 'field-label', text: 'Kỳ thi đang chấm' }), select),
    exam
      ? el(
          'div',
          { class: 'chips' },
          el('span', { class: 'chip', text: isCentral ? 'Chấm tập trung' : sheetBadge(exam.sheetKind) }),
          el('span', {
            class: 'chip',
            text: isCentral
              ? `${(exam.codes || []).length} mã đề · ${subjectCount} môn`
              : `${exam.sections.part1.count + exam.sections.part2.count + exam.sections.part3.count} câu`,
          }),
          el('span', { class: 'chip', text: `${(exam.codes || []).length} mã đề` }),
          keyCodes.length ? null : el('span', { class: 'chip chip-warn', text: 'chưa có đáp án' })
        )
      : el('p', { class: 'muted', text: 'Chọn kỳ thi để bắt đầu. Chưa có kỳ thi? Vào mục Kỳ thi để tạo.' }),
    autoSaveRow
  );

  select.addEventListener('change', async () => {
    const hasUnsaved = queue.some((i) => !i.saved);
    if (hasUnsaved) {
      const ok = await confirmDialog({
        title: 'Đổi kỳ thi?',
        message: 'Hàng đợi còn ảnh chưa lưu. Đổi kỳ thi sẽ xoá hàng đợi. Tiếp tục?',
        okText: 'Đổi',
        danger: true,
      });
      if (!ok) {
        select.value = state.activeExamId || '';
        return;
      }
    }
    resetQueue();
    await setActiveExam(select.value || null);
    ctx.refresh();
  });

  root.append(head, fileInput, folderInput, cameraInput, examCard);
  if (exam) root.append(el('a', { class: 'btn', href: '#/results', text: 'Xem bảng điểm đã lưu' }));

  if (!state.exams.length) {
    const empty = el('section', { class: 'card' });
    empty.append(
      emptyState({
        title: 'Chưa có kỳ thi để chấm',
        message: 'Tạo kỳ thi và nhập đáp án trước, sau đó quay lại đây quét phiếu.',
        action: el('button', { type: 'button', class: 'btn btn-primary', text: 'Tạo kỳ thi', onclick: () => ctx.openExamEditor?.() }),
      })
    );
    root.append(empty);
    return;
  }

  const dropzone = el('div', { class: 'dropzone' });
  dropzone.append(
    el('div', { class: 'drop-icon', html: icon('scan', 30) }),
    el('strong', { text: 'Kéo ảnh vào đây, hoặc bấm để chọn' }),
    el('span', { class: 'muted', text: 'JPG · PNG · WebP — chụp bằng điện thoại là đủ, hoặc dùng “Thư mục ảnh” để chấm hàng loạt' })
  );
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('over'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('over');
    addFiles(e.dataTransfer?.files);
  });

  const queueCard = el('section', { class: 'card' });
  progressHost = el('div', { class: 'progress' });
  queueHost = el('div', { class: 'queue' });
  const queueHead = el('div', { class: 'card-head' });
  queueHead.append(
    el('h2', { text: 'Hàng đợi' }),
    el('button', {
      type: 'button',
      class: 'link-btn',
      text: 'Xoá hàng đợi',
      onclick: async () => {
        if (!queue.length) return;
        const ok = await confirmDialog({ title: 'Xoá hàng đợi', message: 'Xoá toàn bộ ảnh đang chờ và kết quả chưa lưu?', okText: 'Xoá', danger: true });
        if (!ok) return;
        resetQueue();
        renderQueue();
      },
    })
  );
  queueCard.append(queueHead, progressHost, queueHost);

  root.append(dropzone, queueCard);

  renderQueue();
  if (queue.some((i) => i.status === 'pending')) processQueue();

  if (!queue.length) {
    const tips = el('section', { class: 'card tips' });
    tips.append(
      el('h3', { text: 'Mẹo để đọc chính xác' }),
      el(
        'ul',
        {},
        el('li', { text: 'Đặt phiếu trên mặt bàn phẳng, ánh sáng đều, tránh bóng đổ lên 4 ô đen.' }),
        el('li', { text: 'Chụp từ trên xuống, thấy rõ cả 4 ô đen ở bốn góc — đừng cắt góc.' }),
        el('li', { text: 'Tô kín ô bằng bút chì đậm hoặc bút mực; tẩy sạch nếu đổi đáp án.' }),
        el('li', { text: 'Ảnh nghiêng nhẹ vẫn đọc được; nghiêng quá 20° hoặc cong giấy dễ sai.' }),
        el('li', { text: 'Ảnh scan cả lớp: đặt tên tệp theo SBD để dễ đối chiếu, dùng “Thư mục ảnh” để chấm hàng loạt.' })
      )
    );
    root.append(tips);
  }
}
