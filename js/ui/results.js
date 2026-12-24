import {
  el,
  icon,
  openModal,
  closeModal,
  confirmDialog,
  toast,
  emptyState,
  field,
  fmtNum,
  fmtDate,
  fmtDateTime,
  photoWithFlags,
} from './common.js';
import {
  state,
  examById,
  resultsFor,
  setActiveExam,
  deleteResult,
  upsertResult,
  regradeExam,
  studentBySbd,
} from '../state.js';
import { gradeResult, totalMax, round, sectionsForCode, sectionOffsets, subjectOfCode } from '../grader.js';
import { choicesOf } from '../layout.js';
import { toCSV, downloadText, downloadBlob, safeName } from '../csv.js';
import { writeXlsx } from '../xlsx.js';
import { downloadExamArchive } from '../backup.js';
import { uploadExamVault, resolveResultPhoto, refreshDriveToken, getSyncStatus } from '../sync.js';
import { createAnswerForm } from './answer-form.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

let photoUrls = [];

function revokePhotos() {
  for (const url of photoUrls) URL.revokeObjectURL(url);
  photoUrls = [];
}

/** Tên môn suy từ tiền tố mã đề (chấm tập trung); rỗng nếu không có. */
function subjectLabel(exam, code) {
  const prefix = subjectOfCode(code);
  if (!prefix) return '';
  return exam?.subjectNames?.[prefix] || `Môn ${prefix}`;
}

/** Tên / lớp / phòng: ưu tiên danh bạ hiện tại, không có thì lấy bản chụp lúc chấm. */
function studentInfo(r) {
  const stu = r.sbd ? studentBySbd(r.sbd) : null;
  return {
    name: stu?.name || r.name || '',
    className: stu?.className || r.className || '',
    room: stu?.room || r.room || '',
  };
}

function flagLabel(exam, f, code = '') {
  const [sec, q] = String(f.key).split('|');
  const n = Number(q);
  const off = sectionOffsets(exam, code);
  let label;
  if (sec === 'part1') label = `Câu ${n + 1}`;
  else if (sec === 'part2') label = `Câu ${off.part2 + n + 1}`;
  else if (sec === 'part3') label = `Câu ${off.part3 + n + 1}`;
  else if (sec === 'sbd') label = `SBD cột ${n + 1}`;
  else if (sec === 'code') label = `Mã đề cột ${n + 1}`;
  else label = sec;
  if (f.type === 'double') return `${label}: tô 2 ô (${f.chosen}/${f.other})`;
  if (f.type === 'faint') return `${label}: ô tô mờ`;
  if (f.type === 'glare') return `${label}: nghi bị chói${f.chosen ? ` (${f.chosen}?)` : ''}`;
  return `${label}: cần soát`;
}

function scoreTone(score, max) {
  if (!Number(max)) return '';
  const r = Number(score) / Number(max);
  return r >= 0.8 ? 'score-good' : r >= 0.5 ? 'score-mid' : 'score-low';
}

/** Số câu / ý thực sự được chấm của từng phần (bỏ câu để trắng trong đáp án). */
function partTotals(result, s) {
  const used = (arr, fallback) => {
    if (!Array.isArray(arr)) return fallback;
    return arr.filter((x) => x && !x.skipped).length;
  };
  return {
    p1: used(result.detail?.part1, s.part1.count),
    p2: used(result.detail?.part2, s.part2.count) * (s.part2.ideas || 4),
    p3: used(result.detail?.part3, s.part3.count),
  };
}

function renderBreakdown(exam, result) {
  const d = result.detail;
  const s = sectionsForCode(exam, result.code);
  const off = sectionOffsets(exam, result.code);
  const wrap = el('div', { class: 'breakdown' });
  if (!d) {
    wrap.append(el('p', { class: 'muted', text: 'Bài này không có dữ liệu chấm chi tiết (có thể do chưa có đáp án lúc lưu).' }));
    return wrap;
  }

  const p1 = (d.part1 || []).filter((item) => !item.skipped);
  if (p1.length) {
    wrap.append(el('h4', { class: 'bd-title', text: 'Phần I — Trắc nghiệm' }));
    const grid = el('div', { class: 'bd-grid' });
    for (const item of p1) {
      const cell = el('div', { class: `bd-cell ${item.ok ? 'ok' : item.got ? 'bad' : 'blank'}` });
      cell.append(el('span', { class: 'bd-q', text: String(item.q + 1) }));
      const picked = [...String(item.got || '')].join(' + ') || '–';
      const expected = String(item.expected || '?').split('|').join(' / ');
      cell.append(el('span', { class: 'bd-got', text: picked }));
      if (item.waiver) cell.append(el('span', { class: 'bd-exp', text: `Sai đề · +${fmtNum(item.points, 4)}đ` }));
      else if (!item.ok || expected.includes(' / ')) cell.append(el('span', { class: 'bd-exp', text: expected }));
      cell.title = item.waiver ? `Câu ${item.q + 1}: sai đề, cho đủ điểm` : `Câu ${item.q + 1}: chọn ${picked} · đáp án ${expected}`;
      grid.append(cell);
    }
    wrap.append(grid);
  }

  const p2 = (d.part2 || []).filter((item) => !item.skipped);
  if (p2.length) {
    wrap.append(el('h4', { class: 'bd-title', text: 'Phần II — Đúng / Sai' }));
    for (const item of p2) {
      const row = el('div', { class: `bd-row ${item.hit === s.part2.ideas ? 'ok' : item.hit ? 'part' : 'bad'}` });
      row.append(el('span', { class: 'bd-q', text: String(off.part2 + item.q + 1) }));
      const ideas = el('div', { class: 'bd-ideas' });
      for (const idea of item.ideas || []) {
        ideas.append(
          el('span', {
            class: `bd-idea ${idea.ok ? 'ok' : idea.got ? 'bad' : 'blank'}`,
            text: `${String.fromCharCode(97 + idea.i)}) ${idea.got || '–'}`,
            title: `Đáp án: ${idea.expected || '–'}`,
          })
        );
      }
      row.append(ideas);
      row.append(el('span', { class: 'bd-pts', text: `${item.hit}/${s.part2.ideas} · ${fmtNum(item.points, 2)} đ` }));
      wrap.append(row);
    }
  }

  const p3 = (d.part3 || []).filter((item) => !item.skipped);
  if (p3.length) {
    wrap.append(el('h4', { class: 'bd-title', text: 'Phần III — Trả lời ngắn' }));
    for (const item of p3) {
      const row = el('div', { class: `bd-row ${item.ok ? 'ok' : 'bad'}` });
      row.append(el('span', { class: 'bd-q', text: String(off.part3 + item.q + 1) }));
      row.append(el('span', { class: 'bd-got wide', text: item.got || '–' }));
      if (item.waiver) row.append(el('span', { class: 'bd-exp', text: `Sai đề · +${fmtNum(item.points, 2)}đ` }));
      else row.append(el('span', { class: 'bd-exp', text: item.ok ? '✓' : `đáp án: ${item.expected || '–'}` }));
      row.append(el('span', { class: 'bd-pts', text: `${fmtNum(item.points, 2)} đ` }));
      row.title = item.waiver
        ? `Câu ${off.part3 + item.q + 1}: sai đề, cho điểm cả câu`
        : `Câu ${off.part3 + item.q + 1}: trả lời ${item.got || '–'} · đáp án ${item.expected || '–'}`;
      wrap.append(row);
    }
  }

  return wrap;
}

function openDetail(exam, result, ctx) {
  revokePhotos();
  const body = el('div', { class: 'detail' });
  const stu = studentInfo(result);
  const subj = subjectLabel(exam, result.code);

  const head = el('div', { class: 'detail-head' });
  head.append(
    el(
      'div',
      {},
      el('h3', { text: stu.name || `SBD ${result.sbd}` }),
      el('p', {
        class: 'muted',
        text: [
          stu.name ? `SBD ${result.sbd}` : '',
          stu.className ? `Lớp ${stu.className}` : '',
          stu.room ? `Phòng ${stu.room}` : '',
          subj,
          result.code ? `mã đề ${result.code}` : '',
          fmtDateTime(result.createdAt),
        ].filter(Boolean).join(' · '),
      })
    ),
    el(
      'div',
      { class: `detail-score ${scoreTone(result.score, result.max)}` },
      el('strong', { text: fmtNum(result.score, 2) }),
      el('span', { text: `/ ${fmtNum(result.max, 0)}` })
    )
  );
  body.append(head);

  if (result.note) body.append(el('p', { class: 'hint-box warn-box', text: result.note }));

  if (result.flags?.length) {
    const flags = el('div', { class: 'flag-list' });
    result.flags.forEach((f, i) => {
      flags.append(el('span', { class: 'flag-chip static', text: `${i + 1}. ${flagLabel(exam, f, result.code)}` }));
    });
    body.append(el('h4', { class: 'bd-title', text: `Cảnh báo khi đọc (${result.flags.length})` }), flags);
  }

  const layout = el('div', { class: 'detail-grid' });
  layout.append(renderBreakdown(exam, result));

  const photoBox = el('div', { class: 'detail-photo' });
  if (result.photoId) {
    photoBox.append(el('p', { class: 'muted small', text: 'Đang tải ảnh phiếu…' }));
    resolveResultPhoto(exam, result)
      .then((p) => {
        if (!p?.blob) {
          photoBox.replaceChildren(el('p', { class: 'muted small', text: 'Ảnh phiếu không còn trong máy.' }));
          return;
        }
        const url = URL.createObjectURL(p.blob);
        photoUrls.push(url);
        photoBox.replaceChildren(
          photoWithFlags(el('img', { src: url, alt: `Ảnh phiếu SBD ${result.sbd}` }), result.flags)
        );
      })
      .catch((err) => photoBox.replaceChildren(el('p', { class: 'muted small', text: err?.message || 'Không đọc được ảnh phiếu.' })));
  } else {
    photoBox.append(el('p', { class: 'muted small', text: 'Bài nhập tay — không có ảnh.' }));
  }
  layout.append(photoBox);
  body.append(layout);

  const footer = el('div', { class: 'btn-row spread' });
  footer.append(
    el('button', {
      type: 'button',
      class: 'btn btn-danger-ghost',
      html: icon('trash', 16) + '<span>Xoá bài</span>',
      onclick: async () => {
        const ok = await confirmDialog({
          title: 'Xoá bài chấm',
          message: `Xoá bài của SBD ${result.sbd}? Không hoàn tác được.`,
          okText: 'Xoá',
          danger: true,
        });
        if (!ok) return;
        await deleteResult(result.id);
        closeModal();
        toast('Đã xoá bài', 'ok');
        ctx.refresh();
      },
    }),
    el(
      'div',
      { class: 'btn-row' },
      el('button', { type: 'button', class: 'btn', text: 'Đóng', onclick: () => closeModal() }),
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        html: icon('edit', 16) + '<span>Sửa bài</span>',
        onclick: () => {
          closeModal();
          openEditResult(exam, result, () => ctx.refresh());
        },
      })
    )
  );

  openModal({ title: 'Chi tiết bài chấm', wide: true, body, footer, onClose: revokePhotos });
}

function openEditResult(exam, result, onSaved) {
  const sbdInput = el('input', { type: 'text', class: 'input', value: result.sbd || '', maxlength: 12, inputmode: 'numeric' });
  const codeInput = el('input', { type: 'text', class: 'input', value: result.code || '', maxlength: 8 });
  const codeHint = el('p', { class: 'muted small', hidden: true });
  const studentNote = el('p', { class: 'muted small' });
  const scoreBox = el('div', { class: 'score-preview' });
  const formHost = el('div', {});

  let builtCode = null;
  let form = null;

  function buildForm(code) {
    const sections = sectionsForCode(exam, code);
    const answers = form ? form.getAnswers() : result.answers || {};
    form = createAnswerForm({
      sections,
      answers,
      key: exam.keys?.[code] || null,
      flags: result.flags || [],
      onChange: () => update(),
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
    const subj = subjectLabel(exam, code);
    codeHint.textContent = exam.keys?.[code]
      ? `${subj || `Mã ${code}`} · dùng ${s.part1.count}/${s.part2.count}/${s.part3.count} câu`
      : `${subj || `Mã ${code}`} · chưa có đáp án cho mã này`;
  }

  function update() {
    const code = codeInput.value.trim();
    const key = exam.keys?.[code];
    if (!key) {
      scoreBox.classList.add('warn');
      scoreBox.replaceChildren(
        el('div', { class: 'score-main muted', text: '—' }),
        el('div', { class: 'score-label', text: code ? `Chưa có đáp án cho mã ${code}` : 'Chưa nhập mã đề' })
      );
      return;
    }
    const g = gradeResult(exam, code, form.getAnswers());
    scoreBox.classList.remove('warn');
    scoreBox.replaceChildren(
      el('div', { class: 'score-main', text: fmtNum(g.score, 2) }),
      el('div', { class: 'score-label', text: `điểm / ${fmtNum(g.max, 0)} · I ${g.correct.part1} · II ${g.correct.part2} ý · III ${g.correct.part3}` })
    );
  }

  function onCodeChanged() {
    const code = codeInput.value.trim();
    if (code !== builtCode) buildForm(code);
    refreshCodeHint();
    update();
  }

  sbdInput.addEventListener('input', refreshStudent);
  codeInput.addEventListener('input', onCodeChanged);
  codeInput.addEventListener('change', onCodeChanged);

  const meta = el('div', { class: 'form-grid cols-2' });
  meta.append(field('Số báo danh', sbdInput), field('Mã đề', codeInput));

  const body = el('div', { class: 'edit-result' });
  body.append(meta, codeHint, studentNote, scoreBox, formHost);

  const footer = el('div', { class: 'btn-row' });
  footer.append(
    el('button', { type: 'button', class: 'btn', text: 'Huỷ', onclick: () => closeModal() }),
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      html: icon('check', 17) + '<span>Lưu bài</span>',
      onclick: async () => {
        const sbd = sbdInput.value.trim();
        if (!sbd) {
          toast('SBD không được trống', 'warn');
          sbdInput.focus();
          return;
        }
        const code = codeInput.value.trim();
        const answers = form.getAnswers();
        const key = exam.keys?.[code];
        const graded = key ? gradeResult(exam, code, answers) : null;
        const student = studentBySbd(sbd);

        await upsertResult({
          ...result,
          sbd,
          name: student?.name || result.name || '',
          className: student?.className || result.className || '',
          room: student?.room || result.room || '',
          code,
          answers,
          score: graded ? graded.score : 0,
          max: graded ? graded.max : totalMax(exam, code),
          detail: graded ? graded.detail : null,
          correct: graded ? graded.correct : null,
          note: key ? '' : 'Chưa có đáp án cho mã đề này',
        });
        closeModal();
        toast('Đã lưu bài', 'ok');
        onSaved();
      },
    })
  );

  buildForm(codeInput.value.trim());
  refreshCodeHint();
  refreshStudent();
  update();
  openModal({ title: `Sửa bài SBD ${result.sbd}`, subtitle: 'Đáp án hiển thị bên phải mỗi câu khi bật “Hiện đáp án”.', wide: true, body, footer });
}

function bySbd(a, b) {
  return String(a.sbd || '').localeCompare(String(b.sbd || ''), 'vi', { numeric: true });
}

function groupBy(list, keyFn) {
  const map = new Map();
  for (const item of list) {
    const k = String(keyFn(item) ?? '').trim();
    if (!k) continue;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(item);
  }
  return map;
}

function resultHeader(showSubject) {
  return [
    'SBD', 'Họ và tên', 'Lớp', 'Phòng thi',
    ...(showSubject ? ['Môn'] : []),
    'Mã đề', 'Điểm', 'Điểm tối đa', 'Phần I đúng', 'Phần II ý đúng', 'Phần III đúng', 'Cảnh báo', 'Nguồn', 'Thời gian',
  ];
}

function resultRow(r, exam, showSubject) {
  const stu = studentInfo(r);
  return [
    r.sbd,
    stu.name,
    stu.className,
    stu.room,
    ...(showSubject ? [subjectLabel(exam, r.code)] : []),
    r.code,
    round(r.score ?? 0, 2),
    round(r.max ?? 0, 2),
    r.correct?.part1 ?? '',
    r.correct?.part2 ?? '',
    r.correct?.part3 ?? '',
    r.flags?.length || 0,
    r.source === 'manual' ? 'nhập tay' : r.source === 'qr' ? 'QR' : 'OMR',
    fmtDateTime(r.createdAt),
  ];
}

export function renderResults(root, ctx) {
  revokePhotos();

  if (!state.exams.length) {
    const card = el('section', { class: 'card' });
    card.append(
      emptyState({
        title: 'Chưa có kỳ thi',
        message: 'Tạo kỳ thi và nhập đáp án trước khi xem kết quả.',
        action: el('button', { type: 'button', class: 'btn btn-primary', text: 'Tạo kỳ thi', onclick: () => ctx.openExamEditor?.() }),
      })
    );
    root.append(card);
    return;
  }

  const exam = examById(state.activeExamId) || state.exams[0];
  let currentExam = exam;
  let search = '';
  let filterSubject = '';
  let filterClass = '';
  let filterRoom = '';

  const head = el('div', { class: 'page-head' });
  const select = el('select', { class: 'select' }, ...state.exams.map((e) => el('option', { value: e.id, text: e.name })));
  select.value = exam.id;
  const searchInput = el('input', { type: 'search', class: 'search', placeholder: 'Tìm SBD, tên, lớp, phòng, mã đề…', autocomplete: 'off' });

  const actions = el('div', { class: 'btn-row' });
  const vaultStatus = el('p', { class: 'muted small', role: 'status' });
  const vaultButton = el('button', {
    type: 'button', class: 'btn', text: 'Lưu vào KIM Vault',
    onclick: async () => {
      const target = currentExam;
      vaultButton.disabled = true;
      vaultStatus.textContent = `Đang tạo gói cho “${target.name}”…`;
      try {
        const rows = resultsFor(target.id).slice().sort(bySbd);
        if (!rows.length) throw new Error('Kỳ thi này chưa có bài đã chấm.');
        const workbook = makeResultWorkbook(target, rows).bytes;
        const sync = getSyncStatus();
        if (sync.connected) {
          vaultStatus.textContent = `Đang đóng gói KIM Vault và tải lên Google Drive cho “${target.name}”…`;
          let uploaded = null;
          try {
            if (!sync.live) await refreshDriveToken();
            uploaded = await uploadExamVault(target, rows, workbook);
          } catch (error) {
            if (error?.code === 'AUTH') {
              vaultStatus.textContent = 'Phiên Google hết hạn — đăng nhập lại rồi tải lên…';
              await refreshDriveToken();
              uploaded = await uploadExamVault(target, rows, workbook);
            } else {
              throw error;
            }
          }
          vaultStatus.textContent = `Đã tải lên Google Drive và đọc lại xác minh SHA-256: ${uploaded.manifest.counts.results} bài, ${uploaded.manifest.counts.photos} ảnh${uploaded.removed ? `, đã thay ${uploaded.removed} bản cũ` : ''}.`;
          toast('Đã lưu gói KIM Vault lên Google Drive', 'ok');
        } else {
          const { manifest } = await downloadExamArchive(target, rows, workbook);
          vaultStatus.textContent = `Gói đã tạo: ${manifest.counts.results} bài, ${manifest.counts.photos} ảnh. Hãy lưu tệp ZIP; chưa sao lưu online.`;
        }
      } catch (error) {
        vaultStatus.textContent = error.message || 'Không tạo được gói lưu trữ.';
      } finally {
        vaultButton.disabled = false;
      }
    },
  });
  actions.append(
    el('button', {
      type: 'button',
      class: 'btn',
      html: icon('scan', 17) + '<span>Chấm thêm</span>',
      onclick: () => ctx.go('scan'),
    }),
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      html: icon('download', 17) + '<span>Xuất Excel</span>',
      title: 'Xuất Excel, tự phân loại theo môn, lớp và phòng thi',
      onclick: () => exportExcel(currentExam),
    }),
    vaultButton,
    el('button', { type: 'button', class: 'btn', text: 'CSV', title: 'Tải bảng điểm CSV', onclick: () => exportResults(currentExam) }),
    el('button', { type: 'button', class: 'btn', text: 'Tổng hợp điểm', onclick: () => ctx.go('stats') }),
    el('button', {
      type: 'button',
      class: 'btn',
      html: icon('check', 17) + '<span>Chấm lại</span>',
      title: 'Tính lại điểm toàn bộ bài theo đáp án hiện tại',
      onclick: async () => {
        const ok = await confirmDialog({
          title: 'Chấm lại toàn bộ',
          message: `Tính lại điểm ${resultsFor(currentExam.id).length} bài của “${currentExam.name}” theo đáp án hiện tại?`,
          okText: 'Chấm lại',
        });
        if (!ok) return;
        const changed = await regradeExam(currentExam.id);
        toast(`Đã chấm lại · ${changed} bài thay đổi điểm`, 'ok');
        ctx.refresh();
      },
    })
  );

  head.append(
    el('div', {}, el('h1', { text: 'Bảng điểm' }), el('p', { class: 'page-sub', text: 'Chọn kỳ thi, tải điểm về mở bằng Excel hoặc xem tổng hợp.' })),
    actions
  );

  const subjectSel = el('select', { class: 'select', 'aria-label': 'Lọc theo môn' });
  const classSel = el('select', { class: 'select', 'aria-label': 'Lọc theo lớp' });
  const roomSel = el('select', { class: 'select', 'aria-label': 'Lọc theo phòng thi' });
  const subjectField = el('label', { class: 'filter-field' }, el('span', { class: 'field-label', text: 'Môn' }), subjectSel);
  const classField = el('label', { class: 'filter-field' }, el('span', { class: 'field-label', text: 'Lớp' }), classSel);
  const roomField = el('label', { class: 'filter-field' }, el('span', { class: 'field-label', text: 'Phòng' }), roomSel);
  const filterRow = el('div', { class: 'results-filters' }, subjectField, classField, roomField);

  const picker = el('div', { class: 'card toolbar' });
  picker.append(el('span', { class: 'field-label', text: 'Kỳ thi' }), select, searchInput, filterRow, vaultStatus);

  const summaryHost = el('div', { class: 'chips' });
  const tableHost = el('div', { class: 'table-wrap' });
  const card = el('section', { class: 'card' });
  card.append(summaryHost, tableHost);

  function fillOptions(sel, allLabel, values) {
    const cur = sel.value;
    sel.replaceChildren(
      el('option', { value: '', text: allLabel }),
      ...values.map((v) => el('option', { value: v, text: v }))
    );
    sel.value = values.includes(cur) ? cur : '';
    return sel.value;
  }

  function draw() {
    const all = resultsFor(currentExam.id);
    const showSubject = !!currentExam.central;

    const withInfo = all.map((r) => ({ r, info: studentInfo(r), subject: subjectLabel(currentExam, r.code) }));
    const sortVi = (a, b) => a.localeCompare(b, 'vi', { numeric: true });
    const subjectOptions = [...new Set(withInfo.map((x) => x.subject).filter(Boolean))].sort(sortVi);
    const classOptions = [...new Set(withInfo.map((x) => x.info.className).filter(Boolean))].sort(sortVi);
    const roomOptions = [...new Set(withInfo.map((x) => x.info.room).filter(Boolean))].sort(sortVi);

    filterSubject = fillOptions(subjectSel, 'Tất cả môn', subjectOptions);
    filterClass = fillOptions(classSel, 'Tất cả lớp', classOptions);
    filterRoom = fillOptions(roomSel, 'Tất cả phòng', roomOptions);
    subjectField.hidden = !showSubject || !subjectOptions.length;
    classField.hidden = !classOptions.length;
    roomField.hidden = !roomOptions.length;
    filterRow.hidden = subjectField.hidden && classField.hidden && roomField.hidden;

    const list = withInfo
      .filter(({ r, info, subject }) => {
        if (filterSubject && subject !== filterSubject) return false;
        if (filterClass && info.className !== filterClass) return false;
        if (filterRoom && info.room !== filterRoom) return false;
        if (!search) return true;
        const q = search.toLowerCase();
        return `${r.sbd} ${r.name} ${info.name} ${r.code} ${info.className} ${info.room} ${subject}`.toLowerCase().includes(q);
      })
      .map((x) => x.r)
      .sort(bySbd);

    const scored = all.filter((r) => Number(r.max) > 0);
    const mean = scored.length ? scored.reduce((a, r) => a + Number(r.score), 0) / scored.length : NaN;
    const maxes = [...new Set(scored.map((r) => Number(r.max)))].sort((a, b) => a - b);
    const maxText = maxes.length
      ? maxes.length === 1
        ? `tối đa ${fmtNum(maxes[0], 0)} điểm`
        : `tối đa ${fmtNum(maxes[0], 0)}–${fmtNum(maxes[maxes.length - 1], 0)} điểm`
      : null;

    const chips = [el('span', { class: 'chip', text: `${all.length} bài` })];
    if (list.length !== all.length) chips.push(el('span', { class: 'chip', text: `đang xem ${list.length}` }));
    if (Number.isFinite(mean)) chips.push(el('span', { class: 'chip chip-strong', text: `TB ${fmtNum(mean, 2)}` }));
    if (showSubject) {
      const subjCount = new Set(all.map((r) => subjectOfCode(r.code)).filter(Boolean)).size;
      chips.push(el('span', { class: 'chip', text: `${subjCount} môn · ${(currentExam.codes || []).length} mã đề` }));
    } else {
      chips.push(el('span', { class: 'chip', text: `${(currentExam.codes || []).length} mã đề` }));
    }
    if (maxText) chips.push(el('span', { class: 'chip', text: maxText }));
    summaryHost.replaceChildren(...chips);

    tableHost.replaceChildren();
    if (!all.length) {
      tableHost.append(
        emptyState({
          title: 'Chưa có bài nào',
          message: 'Quét phiếu hoặc nhập tay để bắt đầu. Bài đã lưu sẽ hiện ở đây.',
          action: el('button', { type: 'button', class: 'btn btn-primary', text: 'Đi quét phiếu', onclick: () => ctx.go('scan') }),
        })
      );
      return;
    }
    if (!list.length) {
      tableHost.append(emptyState({ title: 'Không tìm thấy', message: 'Thử từ khoá hoặc bộ lọc khác.' }));
      return;
    }

    const headers = [
      'SBD', 'Họ và tên', 'Lớp', 'Phòng',
      ...(showSubject ? ['Môn'] : []),
      'Mã đề', 'Điểm', 'I', 'II', 'III', 'Cảnh báo', 'Thời gian', '',
    ];
    const table = el('table', { class: 'table results-table' });
    table.append(el('thead', {}, el('tr', {}, headers.map((h) => el('th', { text: h })))));

    const tbody = el('tbody');
    for (const r of list) {
      const stu = studentInfo(r);
      const s = sectionsForCode(currentExam, r.code);
      const totals = partTotals(r, s);
      const tr = el('tr', { class: 'clickable' });
      tr.addEventListener('click', () => openDetail(currentExam, r, ctx));
      tr.append(el('td', { class: 'mono', text: r.sbd || '—' }));
      tr.append(el('td', {}, el('strong', { text: stu.name || '—' })));
      tr.append(el('td', { text: stu.className || '—' }));
      tr.append(el('td', { text: stu.room || '—' }));
      if (showSubject) tr.append(el('td', { text: subjectLabel(currentExam, r.code) || '—' }));
      tr.append(el('td', { class: 'mono', text: r.code || '—' }));

      const scoreCell = el('td', {});
      scoreCell.append(el('span', { class: `score-chip ${scoreTone(r.score, r.max)}`, text: fmtNum(r.score, 2) }));
      tr.append(scoreCell);

      tr.append(el('td', { class: 'mono', text: r.correct ? `${r.correct.part1}/${totals.p1}` : '—' }));
      tr.append(el('td', { class: 'mono', text: r.correct ? `${r.correct.part2}/${totals.p2}` : '—' }));
      tr.append(el('td', { class: 'mono', text: r.correct ? `${r.correct.part3}/${totals.p3}` : '—' }));
      tr.append(
        el(
          'td',
          {},
          r.flags?.length ? el('span', { class: 'pill pill-amber', text: String(r.flags.length) }) : el('span', { class: 'muted', text: '—' })
        )
      );
      tr.append(el('td', { class: 'muted small', text: fmtDate(r.createdAt) }));

      const actionsCell = el('td', { class: 'row-actions' });
      actionsCell.append(
        el('button', {
          type: 'button',
          class: 'icon-btn',
          title: 'Sửa bài',
          'aria-label': 'Sửa bài',
          html: icon('edit', 15),
          onclick: (e) => {
            e.stopPropagation();
            openEditResult(currentExam, r, () => ctx.refresh());
          },
        }),
        el('button', {
          type: 'button',
          class: 'icon-btn icon-btn-danger',
          title: 'Xoá bài',
          'aria-label': 'Xoá bài',
          html: icon('trash', 15),
          onclick: async (e) => {
            e.stopPropagation();
            const ok = await confirmDialog({
              title: 'Xoá bài chấm',
              message: `Xoá bài của SBD ${r.sbd}?`,
              okText: 'Xoá',
              danger: true,
            });
            if (!ok) return;
            await deleteResult(r.id);
            toast('Đã xoá bài', 'ok');
            ctx.refresh();
          },
        })
      );
      tr.append(actionsCell);
      tbody.append(tr);
    }
    table.append(tbody);
    tableHost.append(table);
    tableHost.append(el('p', { class: 'table-foot', text: `Hiển thị ${list.length}/${all.length} bài · bấm một dòng để xem chi tiết` }));
  }

  function exportResults(ex) {
    const list = resultsFor(ex.id).slice().sort(bySbd);
    if (!list.length) {
      toast('Chưa có bài để xuất', 'warn');
      return;
    }
    const showSubject = !!ex.central;
    const rows = [resultHeader(showSubject), ...list.map((r) => resultRow(r, ex, showSubject))];
    downloadText(`ket-qua-${safeName(ex.name)}.csv`, toCSV(rows));
    toast(`Đã xuất ${list.length} bài ra CSV (mở bằng Excel)`, 'ok');
  }

  function exportExcel(ex) {
    const all = resultsFor(ex.id).slice().sort(bySbd);
    if (!all.length) {
      toast('Chưa có bài để xuất', 'warn');
      return;
    }
    const { bytes, sheetCount } = makeResultWorkbook(ex, all);
    downloadBlob(`bang-diem-${safeName(ex.name)}.xlsx`, new Blob([bytes], { type: XLSX_MIME }));
    toast(`Đã xuất Excel: ${all.length} bài · ${sheetCount} sheet (phân loại theo môn, lớp, phòng)`, 'ok');
  }

  function makeResultWorkbook(ex, all) {
    const showSubject = !!ex.central;
    const sheets = [{ name: 'Bảng điểm', rows: [resultHeader(showSubject), ...all.map((r) => resultRow(r, ex, showSubject))] }];
    const addGroup = (prefix, keyFn, withSubjectCol) => {
      for (const [key, list] of groupBy(all, keyFn)) {
        sheets.push({
          name: `${prefix}${key}`,
          rows: [resultHeader(withSubjectCol), ...list.map((r) => resultRow(r, ex, withSubjectCol))],
        });
      }
    };
    if (showSubject) addGroup('', (r) => subjectLabel(ex, r.code), false);
    addGroup('Lớp ', (r) => studentInfo(r).className, showSubject);
    addGroup('Phòng ', (r) => studentInfo(r).room, showSubject);

    return { bytes: writeXlsx(sheets), sheetCount: sheets.length };
  }

  select.addEventListener('change', async () => {
    currentExam = examById(select.value) || exam;
    filterSubject = '';
    filterClass = '';
    filterRoom = '';
    await setActiveExam(currentExam.id);
    draw();
  });
  searchInput.addEventListener('input', () => {
    search = searchInput.value.trim();
    draw();
  });
  subjectSel.addEventListener('change', () => {
    filterSubject = subjectSel.value;
    draw();
  });
  classSel.addEventListener('change', () => {
    filterClass = classSel.value;
    draw();
  });
  roomSel.addEventListener('change', () => {
    filterRoom = roomSel.value;
    draw();
  });

  root.append(head, picker, card);
  draw();
}
