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
  fmtPct,
  fmtDate,
} from './common.js';
import { state, saveStudent, deleteStudent, importStudents } from '../state.js';
import { subjectOfCode, round } from '../grader.js';
import { toCSV, parseCSV, downloadText, downloadBlob, safeName } from '../csv.js';
import { readXlsx, writeXlsx } from '../xlsx.js';
import { parseStudentTable, STUDENT_TEMPLATE_ROWS } from '../student-import.js';
import { buildStudentProfiles } from '../student-progress.js';

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// ------------------------------------------------------------------ hồ sơ học sinh (thuần logic)

const cleanText = (value) => String(value ?? '').trim();
const normSbd = (value) => cleanText(value).replace(/\s+/g, '');
const DEFAULT_SUBJECT = 'Chung';
const SECTION_NAMES = Object.freeze({ I: 'Trắc nghiệm', II: 'Đúng / Sai', III: 'Trả lời ngắn' });

/** Số bài khác nhau tối thiểu để một lỗi được coi là lặp lại. */
export const RECURRING_MIN_EXAMS = 2;
/** Tỉ lệ sai tối thiểu của một phần để ghi nhận phần yếu lặp lại. */
export const RECURRING_MIN_PART_RATE = 0.25;

function parseTime(...values) {
  for (const value of values) {
    if (!value) continue;
    const t = Date.parse(value);
    if (Number.isFinite(t)) return t;
  }
  return 0;
}

/**
 * Tên môn của một bài chấm.
 * - Bài chấm tập trung: lấy theo 2 chữ số đầu của mã đề + exam.subjectNames.
 * - Bài thường: ưu tiên môn ghi trên kỳ thi/bài (nếu có), còn lại là "Chung".
 */
export function subjectForResult(exam, result) {
  const direct = cleanText(result?.subject || result?.subjectName || exam?.subject || exam?.subjectName || exam?.mon);
  const code = result?.code ?? exam?.code ?? '';
  const prefix = subjectOfCode(code);
  const named = prefix && exam?.subjectNames ? cleanText(exam.subjectNames[prefix]) : '';
  if (named) return named;
  if (exam?.central) return prefix ? `Môn ${prefix}` : direct || DEFAULT_SUBJECT;
  return direct || DEFAULT_SUBJECT;
}

function partTotalsFromDetail(record) {
  const d = record?.detail;
  if (!d || typeof d !== 'object') return null;
  const count = (items, okFn) => {
    const active = (Array.isArray(items) ? items : []).filter((item) => item && !item.skipped);
    return { ok: active.filter(okFn).length, total: active.length };
  };
  const p1 = count(d.part1, (item) => !!item.ok);
  const p3 = count(d.part3, (item) => !!item.ok);
  const p2Items = (Array.isArray(d.part2) ? d.part2 : []).filter((item) => item && !item.skipped);
  let p2ok = 0;
  let p2total = 0;
  for (const item of p2Items) {
    const ideas = Array.isArray(item.ideas) ? item.ideas : [];
    p2total += ideas.length || 4;
    p2ok += Number(item.hit) || 0;
  }
  return { I: p1, II: { ok: p2ok, total: p2total }, III: p3 };
}

/**
 * Gom toàn bộ bài đã chấm của một học sinh theo SBD (và studentId nếu có),
 * sắp xếp theo thời gian để dựng diễn tiến qua các kỳ.
 */
export function collectStudentRecords(student, { results = [], exams = [] } = {}) {
  if (!student) return [];
  const sbd = normSbd(student.sbd);
  const examMap = new Map((Array.isArray(exams) ? exams : []).filter(Boolean).map((exam) => [exam.id, exam]));
  const seen = new Set();
  const records = [];

  for (const result of Array.isArray(results) ? results : []) {
    if (!result || typeof result !== 'object') continue;
    if (result.id && seen.has(result.id)) continue;
    const matchSbd = !!sbd && normSbd(result.sbd) === sbd;
    const matchId = !!student.id && result.studentId === student.id;
    if (!matchSbd && !matchId) continue;
    if (result.id) seen.add(result.id);

    const exam = examMap.get(result.examId) || null;
    const rawScore = result.score;
    const rawMax = result.max;
    const hasScore =
      rawScore != null &&
      rawMax != null &&
      Number.isFinite(Number(rawScore)) &&
      Number.isFinite(Number(rawMax)) &&
      Number(rawMax) > 0;
    const score = hasScore ? Number(rawScore) : null;
    const max = hasScore ? Number(rawMax) : null;
    const score10 = hasScore ? round((score * 10) / max, 2) : null;
    const examDate = cleanText(exam?.date || exam?.examDate || exam?.createdAt || result.createdAt);
    const gradedAt = cleanText(result.createdAt || result.updatedAt);
    const subject = subjectForResult(exam, result);

    records.push({
      resultId: cleanText(result.id),
      examId: cleanText(result.examId || exam?.id),
      examName: cleanText(exam?.name) || 'Kỳ thi không còn trong dữ liệu',
      examDate,
      gradedAt,
      time: parseTime(exam?.date, exam?.examDate, exam?.createdAt, result.createdAt, exam?.updatedAt, result.updatedAt),
      subject,
      code: cleanText(result.code),
      score,
      max,
      score10,
      detail: result.detail || null,
      correct: result.correct || null,
      parts: partTotalsFromDetail(result),
    });
  }

  records.sort(
    (a, b) =>
      a.time - b.time ||
      parseTime(a.gradedAt) - parseTime(b.gradedAt) ||
      a.examName.localeCompare(b.examName, 'vi', { numeric: true }) ||
      a.resultId.localeCompare(b.resultId)
  );
  return records;
}

/** Thống kê ngắn gọn cho một tập bài đã chấm (điểm quy về thang 10). */
export function summarizeRecords(label, records = []) {
  const list = [...(records || [])].sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
  const scored = list.filter((record) => record && Number.isFinite(record.score10));
  const scores = scored.map((record) => record.score10);
  const average10 = scores.length ? round(scores.reduce((sum, value) => sum + value, 0) / scores.length, 2) : null;
  const latest10 = scores.length ? scores[scores.length - 1] : null;
  const previous10 = scores.length >= 2 ? scores[scores.length - 2] : null;
  const first10 = scores.length ? scores[0] : null;
  const best10 = scores.length ? Math.max(...scores) : null;
  return {
    label: cleanText(label) || 'Tất cả',
    count: list.length,
    scoredCount: scored.length,
    average10,
    latest10,
    previous10,
    first10,
    best10,
    change10: latest10 != null && previous10 != null ? round(latest10 - previous10, 2) : null,
    overallChange10: latest10 != null && first10 != null ? round(latest10 - first10, 2) : null,
    latestRecord: scored.length ? scored[scored.length - 1] : list[list.length - 1] || null,
  };
}

/** Thống kê theo từng môn, giữ thứ tự chữ cái tiếng Việt. */
export function subjectSummaries(records = []) {
  const groups = new Map();
  for (const record of records || []) {
    if (!record) continue;
    const key = record.subject || DEFAULT_SUBJECT;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  return [...groups.entries()]
    .map(([subject, list]) => ({ subject, ...summarizeRecords(subject, list) }))
    .sort((a, b) => a.subject.localeCompare(b.subject, 'vi'));
}

/** Các câu/ý thực sự được chấm trong một bài (bỏ câu để trắng đáp án, câu sai đề và câu bỏ trống trong bảng đáp án). */
function scoredAttempts(record) {
  const detail = record?.detail;
  if (!detail || typeof detail !== 'object') return [];
  const attempts = [];

  const pushSimple = (section, item) => {
    if (!item || item.skipped) return;
    const expected = cleanText(item.expected);
    if (!expected) return;
    const waiver =
      !!item.waiver ||
      expected === '*' ||
      (section === 'III' && expected.split('|').map((part) => part.trim()).includes('*'));
    if (waiver) return;
    const got = cleanText(item.got);
    const qIndex = Number(item.q) || 0;
    attempts.push({
      section,
      qIndex,
      label: `${section}.${qIndex + 1}`,
      ok: !!item.ok,
      blank: !got,
      got,
      expected,
      points: Number(item.points) || 0,
    });
  };

  for (const item of Array.isArray(detail.part1) ? detail.part1 : []) pushSimple('I', item);
  for (const item of Array.isArray(detail.part2) ? detail.part2 : []) {
    if (!item || item.skipped) continue;
    const expected = cleanText(item.expected);
    if (!expected) continue;
    const ideas = (Array.isArray(item.ideas) ? item.ideas : [])
      .filter((idea) => cleanText(idea?.expected) !== '*')
      .map((idea) => {
        const i = Number(idea.i) || 0;
        const got = cleanText(idea.got);
        return {
          i,
          label: `Ý ${i + 1}`,
          ok: !!idea.ok,
          got,
          expected: cleanText(idea.expected),
          blank: !got,
        };
      });
    const wrongIdeas = ideas.filter((idea) => !idea.ok);
    const got = cleanText(item.got);
    const qIndex = Number(item.q) || 0;
    attempts.push({
      section: 'II',
      qIndex,
      label: `II.${qIndex + 1}`,
      ok: ideas.length ? wrongIdeas.length === 0 : !!item.ok,
      blank: !got || (ideas.length > 0 && ideas.every((idea) => idea.blank)),
      got,
      expected,
      points: Number(item.points) || 0,
      ideas,
      wrongIdeas,
      ideasTotal: ideas.length,
      ideasWrong: wrongIdeas.length,
    });
  }
  for (const item of Array.isArray(detail.part3) ? detail.part3 : []) pushSimple('III', item);
  return attempts;
}

/**
 * Tìm lỗi lặp lại kèm bằng chứng từ chi tiết chấm của từng bài:
 *  - kind 'question': cùng vị trí câu (theo môn + phần + số câu) sai ở >= 2 bài khác nhau.
 *  - kind 'part': một phần (I/II/III) có câu sai ở >= 2 bài và tỉ lệ sai >= 25%.
 * Không suy diễn nguyên nhân; mọi kết luận đều kèm bài, câu, đáp án đã chọn/đáp án đúng.
 */
export function findRecurringErrors(records = []) {
  const list = [...(records || [])].sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
  const questionMap = new Map();
  const partMap = new Map();

  for (const record of list) {
    const attempts = scoredAttempts(record);
    if (!attempts.length) continue;
    const subject = record.subject || DEFAULT_SUBJECT;
    const examKey = record.examId || record.resultId || `${record.examName}|${record.examDate}`;
    const base = {
      resultId: record.resultId,
      examId: record.examId,
      examName: record.examName,
      date: record.examDate || record.gradedAt,
      code: record.code,
    };

    for (const attempt of attempts) {
      const qKey = `${subject}\u0000${attempt.section}\u0000${attempt.qIndex}`;
      if (!questionMap.has(qKey)) {
        questionMap.set(qKey, {
          subject,
          section: attempt.section,
          qIndex: attempt.qIndex,
          label: attempt.label,
          title: `Phần ${attempt.section} · Câu ${attempt.qIndex + 1}`,
          exams: new Set(),
          wrongExams: new Set(),
          appearances: 0,
          errors: [],
        });
      }
      const q = questionMap.get(qKey);
      q.exams.add(examKey);
      q.appearances += 1;
      if (!attempt.ok) {
        q.wrongExams.add(examKey);
        q.errors.push({
          ...base,
          section: attempt.section,
          label: attempt.label,
          got: attempt.got,
          expected: attempt.expected,
          blank: attempt.blank,
          ...(attempt.wrongIdeas
            ? {
                wrongIdeas: attempt.wrongIdeas.map((idea) => ({
                  label: idea.label,
                  got: idea.got,
                  expected: idea.expected,
                  blank: idea.blank,
                })),
              }
            : {}),
        });
      }

      const pKey = `${subject}\u0000${attempt.section}`;
      if (!partMap.has(pKey)) {
        partMap.set(pKey, {
          subject,
          section: attempt.section,
          partName: SECTION_NAMES[attempt.section] || '',
          exams: new Set(),
          wrongExams: new Set(),
          total: 0,
          wrong: 0,
          ideasTotal: 0,
          ideasWrong: 0,
          byExam: new Map(),
        });
      }
      const p = partMap.get(pKey);
      p.exams.add(examKey);
      p.total += 1;
      if (attempt.section === 'II') {
        p.ideasTotal += attempt.ideasTotal || 0;
        p.ideasWrong += attempt.ideasWrong || 0;
      }
      let ev = p.byExam.get(examKey);
      if (!ev) {
        ev = { ...base, total: 0, wrong: 0, wrongLabels: [], ideasWrong: 0, ideasTotal: 0 };
        p.byExam.set(examKey, ev);
      }
      ev.total += 1;
      if (attempt.section === 'II') {
        ev.ideasTotal += attempt.ideasTotal || 0;
        ev.ideasWrong += attempt.ideasWrong || 0;
      }
      if (!attempt.ok) {
        p.wrong += 1;
        p.wrongExams.add(examKey);
        ev.wrong += 1;
        ev.wrongLabels.push(attempt.label);
      }
    }
  }

  const out = [];
  for (const q of questionMap.values()) {
    if (q.wrongExams.size < RECURRING_MIN_EXAMS) continue;
    out.push({
      kind: 'question',
      subject: q.subject,
      section: q.section,
      qIndex: q.qIndex,
      label: q.label,
      title: q.title,
      wrongExams: q.wrongExams.size,
      totalExams: q.exams.size,
      wrongCount: q.errors.length,
      appearances: q.appearances,
      errorRate: q.appearances ? round(q.errors.length / q.appearances, 4) : 0,
      blankOnly: q.errors.length > 0 && q.errors.every((ev) => ev.blank),
      evidence: q.errors,
    });
  }
  for (const p of partMap.values()) {
    if (p.wrongExams.size < RECURRING_MIN_EXAMS || p.wrong < 2) continue;
    const errorRate = p.total ? round(p.wrong / p.total, 4) : 0;
    if (errorRate < RECURRING_MIN_PART_RATE) continue;
    const evidence = [...p.byExam.values()].sort(
      (a, b) => parseTime(a.date) - parseTime(b.date) || a.examName.localeCompare(b.examName, 'vi', { numeric: true })
    );
    out.push({
      kind: 'part',
      subject: p.subject,
      section: p.section,
      partName: p.partName,
      title: `Phần ${p.section} · ${p.partName}`.trim(),
      wrong: p.wrong,
      total: p.total,
      errorRate,
      wrongExams: p.wrongExams.size,
      totalExams: p.exams.size,
      ...(p.section === 'II' ? { ideasWrong: p.ideasWrong, ideasTotal: p.ideasTotal } : {}),
      evidence,
    });
  }

  out.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'question' ? -1 : 1;
    return (
      b.wrongExams - a.wrongExams ||
      b.errorRate - a.errorRate ||
      a.subject.localeCompare(b.subject, 'vi') ||
      a.section.localeCompare(b.section) ||
      (a.qIndex ?? 0) - (b.qIndex ?? 0)
    );
  });
  return out;
}

/** Dựng hồ sơ học tập đầy đủ (hàm thuần, không phụ thuộc DOM). */
export function buildStudentProfile(student, { results = [], exams = [] } = {}) {
  const records = collectStudentRecords(student, { results, exams });
  return {
    student: student || null,
    records,
    summary: summarizeRecords('Tất cả', records),
    subjects: subjectSummaries(records),
    recurring: findRecurringErrors(records),
  };
}

/** Lọc hồ sơ theo môn để hiển thị phần tổng quan, diễn tiến và lỗi lặp lại của môn đó. */
export function profileForSubject(profile, subject = '') {
  const allRecords = profile?.records || [];
  const records = subject ? allRecords.filter((record) => record.subject === subject) : allRecords;
  return {
    ...profile,
    records,
    summary: summarizeRecords(subject || 'Tất cả', records),
    recurring: findRecurringErrors(records),
  };
}

// ------------------------------------------------------------------ giao diện hồ sơ

const fmtDelta = (value) => {
  if (!Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${fmtNum(value, 2)}`;
};
const scoreTone = (value) => (value >= 8 ? 'score-good' : value >= 5 ? 'score-mid' : 'score-low');
const answerLabel = (value) => cleanText(value) || '(bỏ trống)';

function kpiBox(label, value, hint) {
  return el(
    'div',
    { class: 'kpi' },
    el('div', { class: 'kpi-value', text: value }),
    el('div', { class: 'kpi-label', text: label }),
    hint ? el('div', { class: 'kpi-hint', text: hint }) : null
  );
}

function buildSubjectTable(subjects, activeSubject) {
  const table = el('table', { class: 'table' });
  table.append(
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        ['Môn', 'Bài', 'TB /10', 'Gần nhất', 'Thay đổi', 'Cao nhất'].map((heading) => el('th', { text: heading }))
      )
    )
  );
  const tbody = el('tbody');
  for (const subject of subjects) {
    const tr = el('tr', {});
    tr.append(
      el(
        'td',
        {},
        activeSubject === subject.subject
          ? el('span', { class: 'chip chip-strong', text: subject.subject })
          : el('span', { text: subject.subject })
      )
    );
    tr.append(el('td', { class: 'mono', text: String(subject.count) }));
    tr.append(el('td', { class: 'mono', text: subject.average10 != null ? fmtNum(subject.average10, 2) : '—' }));
    tr.append(el('td', { class: 'mono', text: subject.latest10 != null ? fmtNum(subject.latest10, 2) : '—' }));
    tr.append(el('td', { class: 'mono', text: fmtDelta(subject.change10 ?? null) }));
    tr.append(el('td', { class: 'mono', text: subject.best10 != null ? fmtNum(subject.best10, 2) : '—' }));
    tbody.append(tr);
  }
  table.append(tbody);
  return el('div', { class: 'table-wrap' }, table);
}

function buildTimelineTable(records) {
  const table = el('table', { class: 'table' });
  table.append(
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        ['Ngày', 'Kỳ thi', 'Môn', 'Điểm', 'Thang 10', 'Phần I', 'Phần II', 'Phần III', 'Biến động'].map((heading) =>
          el('th', { text: heading })
        )
      )
    )
  );
  const tbody = el('tbody');
  let previousScore = null;
  for (const record of records) {
    const tr = el('tr', {});
    tr.append(el('td', { class: 'mono', text: fmtDate(record.examDate) }));
    const examCell = el('td', {});
    examCell.append(el('strong', { text: record.examName }));
    if (record.code) examCell.append(el('div', { class: 'muted small', text: `Mã đề ${record.code}` }));
    tr.append(examCell);
    tr.append(el('td', { text: record.subject }));
    tr.append(
      el('td', {
        class: 'mono',
        text: record.score10 != null ? `${fmtNum(record.score, 2)}/${fmtNum(record.max, 0)}` : '—',
      })
    );
    const scaledCell = el('td', {});
    if (record.score10 != null) {
      scaledCell.append(
        el('span', { class: `score-chip ${scoreTone(record.score10)}`, text: fmtNum(record.score10, 2) })
      );
    } else {
      scaledCell.append(el('span', { class: 'muted', text: '—' }));
    }
    tr.append(scaledCell);
    for (const part of ['I', 'II', 'III']) {
      const stat = record.parts?.[part];
      tr.append(el('td', { class: 'mono', text: stat && stat.total > 0 ? `${stat.ok}/${stat.total}` : '—' }));
    }
    const delta = record.score10 != null && previousScore != null ? round(record.score10 - previousScore, 2) : null;
    if (record.score10 != null) previousScore = record.score10;
    const deltaCell = el('td', { class: 'mono', text: fmtDelta(delta) });
    if (delta != null && delta < 0) deltaCell.style.color = 'var(--red)';
    else if (delta != null && delta > 0) deltaCell.style.color = 'var(--green)';
    tr.append(deltaCell);
    tbody.append(tr);
  }
  table.append(tbody);
  return el('div', { class: 'table-wrap' }, table);
}

function evidenceLine(primary, secondary) {
  const line = el('div', { style: { paddingTop: '6px', marginTop: '6px', borderTop: '1px solid var(--line)' } });
  line.append(el('div', { class: 'small', text: primary }));
  if (secondary) line.append(el('div', { class: 'small muted', text: secondary }));
  return line;
}

function buildQuestionEvidence(item) {
  const evidence = el('div', { style: { marginTop: '8px' } });
  for (const ev of item.evidence) {
    const primary = `${ev.examName} · ${fmtDate(ev.date)}${ev.code ? ` · mã đề ${ev.code}` : ''}`;
    let secondary = `${ev.blank ? 'Bỏ trống' : `Chọn ${answerLabel(ev.got)}`} · Đáp án ${answerLabel(ev.expected)}`;
    if (ev.wrongIdeas?.length) {
      secondary += ` · Sai ${ev.wrongIdeas
        .map((idea) => `${idea.label} (chọn ${idea.blank ? 'trống' : answerLabel(idea.got)}, đáp án ${answerLabel(idea.expected)})`)
        .join('; ')}`;
    }
    evidence.append(evidenceLine(primary, secondary));
  }
  return evidence;
}

function buildPartEvidence(item) {
  const evidence = el('div', { style: { marginTop: '8px' } });
  for (const ev of item.evidence) {
    const primary = `${ev.examName} · ${fmtDate(ev.date)}${ev.code ? ` · mã đề ${ev.code}` : ''}`;
    let secondary = `Sai ${ev.wrong}/${ev.total} câu`;
    if (ev.wrongLabels?.length) secondary += ` (${ev.wrongLabels.join(', ')})`;
    if (item.section === 'II' && ev.ideasTotal) secondary += ` · Sai ${ev.ideasWrong}/${ev.ideasTotal} ý`;
    evidence.append(evidenceLine(primary, secondary));
  }
  return evidence;
}

function buildRecurringItem(item) {
  const details = el('details', {
    style: {
      border: '1px solid var(--line)',
      borderRadius: '10px',
      padding: '10px 12px',
      background: 'var(--surface-2)',
    },
  });
  const summary = el('summary', { style: { cursor: 'pointer' } });
  summary.append(el('strong', { text: item.title }));
  if (item.subject && item.subject !== DEFAULT_SUBJECT) {
    summary.append(' ', el('span', { class: 'chip chip-strong', text: item.subject }));
  }
  if (item.kind === 'question') {
    summary.append(' ', el('span', { class: 'chip chip-warn', text: `Sai ${item.wrongExams}/${item.totalExams} bài` }));
    if (item.blankOnly) summary.append(' ', el('span', { class: 'chip', text: 'Bỏ trống' }));
  } else {
    summary.append(
      ' ',
      el('span', {
        class: 'chip chip-warn',
        text: `Sai ${item.wrong}/${item.total} câu (${fmtPct(item.errorRate, 0)}) · ${item.wrongExams}/${item.totalExams} bài`,
      })
    );
    if (item.section === 'II' && item.ideasTotal) {
      summary.append(
        ' ',
        el('span', {
          class: 'chip',
          text: `Sai ${item.ideasWrong}/${item.ideasTotal} ý`,
        })
      );
    }
  }
  details.append(summary);
  details.append(item.kind === 'question' ? buildQuestionEvidence(item) : buildPartEvidence(item));
  return details;
}

function openStudentProfile(student, ctx) {
  const profile = buildStudentProfile(student, { results: state.results, exams: state.exams });
  let activeSubject = '';

  const body = el('div', { class: 'detail' });
  const subtitle = [
    student.name || `SBD ${student.sbd || '—'}`,
    `SBD ${student.sbd || '—'}`,
    student.className ? `Lớp ${student.className}` : '',
    student.room ? `Phòng ${student.room}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const head = el('div', { class: 'detail-head' });
  const titleBox = el(
    'div',
    {},
    el('h3', { text: student.name || `SBD ${student.sbd || '—'}` }),
    el(
      'p',
      {
        class: 'muted',
        text: [
          student.sbd ? `SBD ${student.sbd}` : '',
          student.className ? `Lớp ${student.className}` : '',
          student.room ? `Phòng ${student.room}` : '',
          `${fmtNum(profile.records.length, 0)} bài đã chấm`,
        ]
          .filter(Boolean)
          .join(' · '),
      }
    )
  );
  head.append(titleBox);
  if (profile.summary.latest10 != null) {
    head.append(
      el(
        'div',
        { class: `detail-score ${scoreTone(profile.summary.latest10)}` },
        el('strong', { text: fmtNum(profile.summary.latest10, 2) }),
        el('span', { text: '/10 gần nhất' })
      )
    );
  }
  body.append(head);

  const content = el('div', { class: 'detail' });
  const subjectSel = el('select', { class: 'select', 'aria-label': 'Lọc hồ sơ theo môn' });

  if (profile.subjects.length > 1) {
    subjectSel.append(el('option', { value: '', text: `Tất cả môn (${profile.subjects.length})` }));
    for (const subject of profile.subjects) {
      subjectSel.append(el('option', { value: subject.subject, text: `${subject.subject} (${subject.count} bài)` }));
    }
    subjectSel.addEventListener('change', () => {
      activeSubject = subjectSel.value;
      drawProfile();
    });
    body.append(
      el(
        'label',
        { class: 'field', style: { maxWidth: '320px' } },
        el('span', { class: 'field-label', text: 'Môn học' }),
        subjectSel
      )
    );
  }
  body.append(content);

  function drawProfile() {
    content.replaceChildren();
    const view = profileForSubject(profile, activeSubject);
    const summary = view.summary;

    if (!view.records.length) {
      content.append(
        emptyState({
          title: profile.records.length ? 'Môn này chưa có bài' : 'Chưa có bài chấm nào',
          message: profile.records.length
            ? 'Chọn môn khác hoặc “Tất cả môn” để xem các bài đã chấm.'
            : `Hồ sơ được tổng hợp tự động từ các bài đã chấm có SBD trùng với học sinh này${student.sbd ? ` (SBD ${student.sbd})` : ''}. Hãy chấm hoặc nhập bài cho SBD này rồi mở lại hồ sơ.`,
        })
      );
      return;
    }

    const kpis = el('div', { class: 'kpi-grid' });
    kpis.append(
      kpiBox('Bài đã chấm', String(summary.count), summary.scoredCount !== summary.count ? `${summary.scoredCount} bài có điểm` : 'trong hồ sơ'),
      kpiBox('Điểm TB', summary.average10 != null ? fmtNum(summary.average10, 2) : '—', 'thang 10'),
      kpiBox('Gần nhất', summary.latest10 != null ? fmtNum(summary.latest10, 2) : '—', summary.latestRecord?.examName || ''),
      kpiBox('Cao nhất', summary.best10 != null ? fmtNum(summary.best10, 2) : '—', 'thang 10'),
      kpiBox(
        'Thay đổi',
        summary.change10 != null ? fmtDelta(summary.change10) : '—',
        summary.change10 != null ? 'so với bài trước' : 'cần ít nhất 2 bài có điểm'
      )
    );
    content.append(kpis);

    if (profile.subjects.length > 1) {
      const subjectCard = el('div', {});
      subjectCard.append(
        el('div', { class: 'card-head' }, el('h3', { text: 'Theo môn' })),
        buildSubjectTable(profile.subjects, activeSubject)
      );
      content.append(subjectCard);
    }

    const timelineCard = el('div', {});
    timelineCard.append(
      el('div', { class: 'card-head' }, el('h3', { text: `Diễn tiến qua các kỳ (${view.records.length})` })),
      buildTimelineTable(view.records)
    );
    content.append(timelineCard);

    const errorCard = el('div', {});
    const errorHead = el('div', { class: 'card-head' });
    errorHead.append(
      el('h3', { text: 'Lỗi lặp lại có bằng chứng' }),
      view.recurring.length ? el('span', { class: 'chip chip-warn', text: `${view.recurring.length} mục` }) : null
    );
    errorCard.append(errorHead);
    const hasDetail = view.records.some((record) => record.detail && typeof record.detail === 'object');
    if (!hasDetail) {
      errorCard.append(
        el('p', {
          class: 'muted small',
          text: 'Chưa có chi tiết chấm từng câu cho môn này nên chưa thể phân tích lỗi lặp lại.',
        })
      );
    } else if (!view.recurring.length) {
      errorCard.append(
        el('p', {
          class: 'muted small',
          text: 'Chưa phát hiện lỗi lặp lại: không có vị trí câu nào sai ở từ 2 bài trở lên và không có phần nào sai lặp lại đủ ngưỡng. Cần ít nhất 2 bài có chi tiết chấm.',
        })
      );
    } else {
      errorCard.append(
        el('p', {
          class: 'muted small',
          text: 'Chỉ tính câu/ý đã chấm (bỏ câu sai đề, câu không dùng). “Lặp lại” = sai ở ít nhất 2 bài khác nhau; bấm từng mục để xem bài, câu và đáp án làm bằng chứng. Vị trí câu giữa các đề có thể khác nội dung — cần đối chiếu đề gốc.',
        })
      );
      const list = el('div', { style: { display: 'grid', gap: '8px', marginTop: '10px' } });
      for (const item of view.recurring) list.append(buildRecurringItem(item));
      errorCard.append(list);
    }
    content.append(errorCard);
  }

  drawProfile();

  const footer = el('div', { class: 'btn-row' });
  footer.append(
    el('button', { type: 'button', class: 'btn', text: 'Đóng', onclick: () => closeModal() }),
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      html: icon('edit', 16) + '<span>Sửa thông tin</span>',
      onclick: () => {
        closeModal();
        openStudentEditor(student, (saved) => {
          ctx.refresh();
          if (saved) openStudentProfile(saved, ctx);
        });
      },
    })
  );

  openModal({ title: 'Hồ sơ học sinh', subtitle, body, footer, wide: true });
}

// ------------------------------------------------------------------ danh bạ học sinh

function openStudentEditor(student, onSaved) {
  const draft = student ? { ...student } : { name: '', sbd: '', className: '', room: '' };

  const nameInput = el('input', { type: 'text', value: draft.name, placeholder: 'Nguyễn Văn A', autocomplete: 'off' });
  const sbdInput = el('input', { type: 'text', value: draft.sbd, placeholder: 'VD: 01234', inputmode: 'numeric', autocomplete: 'off' });
  const roomInput = el('input', { type: 'text', value: draft.room ?? '', placeholder: 'VD: 11', autocomplete: 'off' });
  const classInput = el('input', { type: 'text', value: draft.className, placeholder: 'VD: 12A1', autocomplete: 'off' });

  const body = el('div', { class: 'form-grid' });
  body.append(field('Họ và tên', nameInput), field('Số báo danh', sbdInput), field('Phòng thi', roomInput), field('Lớp', classInput));

  const footer = el('div', { class: 'btn-row' });
  footer.append(
    el('button', { type: 'button', class: 'btn', text: 'Huỷ', onclick: () => document.querySelector('.modal-overlay')?.dispatchEvent(new MouseEvent('click')) }),
    el('button', {
      type: 'button',
      class: 'btn btn-primary',
      text: student ? 'Lưu thay đổi' : 'Thêm học sinh',
      onclick: async () => {
        const name = nameInput.value.trim();
        const sbd = sbdInput.value.trim();
        if (!name && !sbd) {
          toast('Cần ít nhất họ tên hoặc SBD', 'warn');
          nameInput.focus();
          return;
        }
        const saved = await saveStudent({ ...draft, name, sbd, room: roomInput.value.trim(), className: classInput.value.trim() });
        document.querySelector('.modal-overlay')?.remove();
        toast('Đã lưu học sinh', 'ok');
        onSaved?.(saved);
      },
    })
  );

  openModal({ title: student ? 'Sửa học sinh' : 'Thêm học sinh', body, footer });
}

function downloadStudentTemplate() {
  const bytes = writeXlsx([{ name: 'DSHS', rows: STUDENT_TEMPLATE_ROWS }]);
  downloadBlob('mau-dshs.xlsx', new Blob([bytes], { type: XLSX_MIME }));
  toast('Đã tải file mẫu DSHS (Excel)', 'ok');
}

export function renderStudents(root, ctx) {
  const head = el('div', { class: 'page-head' });
  head.append(
    el('div', {}, el('h1', { text: 'Học sinh' }), el('p', { class: 'page-sub', text: 'Danh bạ dùng để khớp tên, lớp, phòng thi khi chấm theo SBD. Bấm “Hồ sơ” để xem diễn tiến điểm, điểm theo môn và lỗi lặp lại có bằng chứng từ các bài đã chấm.' })),
    el('div', { class: 'btn-row' }, el('button', {
      type: 'button',
      class: 'btn',
      html: icon('upload', 18) + '<span>Nhập DSHS</span>',
      title: 'Nhập CSV hoặc Excel (.xlsx) — cột Họ tên, SBD, Phòng thi, Lớp',
      onclick: () => fileInput.click(),
    }), el('button', {
      type: 'button',
      class: 'btn',
      html: icon('download', 18) + '<span>File mẫu</span>',
      onclick: () => downloadStudentTemplate(),
    }), el('button', {
      type: 'button',
      class: 'btn',
      html: icon('download', 18) + '<span>Xuất Excel</span>',
      onclick: () => exportXlsx(),
    }), el('button', {
      type: 'button',
      class: 'btn btn-primary',
      html: icon('plus', 18) + '<span>Thêm học sinh</span>',
      onclick: () => openStudentEditor(null, () => ctx.refresh()),
    }))
  );

  async function handleRows(rows, sourceName) {
    const { data } = parseStudentTable(rows);
    if (!data.length) throw new Error('Không tìm thấy dòng hợp lệ (cần cột Họ tên hoặc SBD)');
    const res = await importStudents(data);
    const parts = [];
    if (res.added) parts.push(`thêm ${res.added}`);
    if (res.updated) parts.push(`cập nhật ${res.updated}`);
    if (!parts.length) parts.push('không có thay đổi');
    toast(`Đã nhập ${sourceName}: ${parts.join(', ')} (khớp theo SBD, không nhân đôi)`, 'ok');
    ctx.refresh();
  }

  const fileInput = el('input', { type: 'file', accept: '.csv,.xlsx,text/csv,' + XLSX_MIME, style: { display: 'none' } });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      let rows;
      if (/\.xlsx$/i.test(file.name)) {
        if (file.size > 12 * 1024 * 1024) throw new Error('Tệp Excel quá lớn (tối đa 12 MB)');
        const sheets = await readXlsx(await file.arrayBuffer());
        // Chọn sheet đầu tiên có bảng học sinh nhận diện được; nếu không có, dùng sheet đầu.
        let picked = null;
        for (const sh of sheets) {
          if (!sh?.length) continue;
          picked = picked || sh;
          if (parseStudentTable(sh.slice(0, 8)).hasHeader) {
            picked = sh;
            break;
          }
        }
        rows = picked;
        if (!rows) throw new Error('Tệp Excel rỗng');
      } else {
        rows = parseCSV(await file.text());
      }
      await handleRows(rows, /\.xlsx$/i.test(file.name) ? 'Excel' : 'CSV');
    } catch (err) {
      toast(`Nhập DSHS lỗi: ${err.message}`, 'err', 5000);
    } finally {
      fileInput.value = '';
    }
  });

  const search = el('input', { type: 'search', class: 'search', placeholder: 'Tìm theo tên, SBD, lớp, phòng…', autocomplete: 'off' });
  const tableHost = el('div', { class: 'table-wrap' });
  const progressHost = el('div', { class: 'kg-progress', style: 'margin-top:20px' });

  function drawProgress(q) {
    progressHost.replaceChildren();
    const profiles = buildStudentProfiles(state.results, state.exams, state.students)
      .filter((p) => !q || norm(`${p.name} ${p.sbd} ${p.className} ${p.room}`).includes(q));
    progressHost.append(
      el('div', { class: 'card-head' },
        el('h2', { text: 'Tiến độ học tập' }),
        el('span', { class: 'muted small', text: 'Từ các bài đã chấm trên máy này' }))
    );
    if (!profiles.length) {
      progressHost.append(el('p', {
        class: 'muted',
        text: state.results.length
          ? 'Không có học sinh nào khớp để tổng hợp tiến độ.'
          : 'Chưa có bài đã chấm nào. Chấm bài xong, xu hướng theo thời gian và tổng điểm các môn sẽ hiện tại đây.',
      }));
      return;
    }
    const trendLabel = { up: 'Tiến bộ', down: 'Đang đi xuống', flat: 'Đi ngang', insufficient: 'Mới ít lần thi' };
    const table = el('table', { class: 'table' });
    table.append(el('thead', {}, el('tr', {}, ['Học sinh', 'Lần thi', 'Bài gần nhất', 'Xu hướng', 'Tổng các môn gần nhất'].map((h) => el('th', { text: h })))));
    const tbody = el('tbody');
    for (const p of profiles) {
      const last = p.attempts[p.attempts.length - 1];
      const totals = p.latestTotals;
      const trend = p.overall;
      const trendText = (trendLabel[trend.direction] || '—') + (trend.delta == null ? '' : ` (${trend.delta > 0 ? '+' : ''}${fmtNum(trend.delta, 1)}%)`);
      const trendClass = trend.direction === 'up' ? 'chip chip-strong' : trend.direction === 'down' ? 'chip chip-warn' : 'chip';
      const subjectLine = totals.count
        ? Object.entries(totals.bySubject).map(([label, v]) => `${label} ${fmtNum(v.score, 2)}`).join(' · ')
        : '';
      const totalsCell = el('td');
      totalsCell.append(el('span', { text: totals.count ? `${fmtNum(totals.total, 2)}/${fmtNum(totals.totalMax, 2)} (${totals.count} môn)` : '—' }));
      if (subjectLine) totalsCell.append(el('div', { class: 'small muted', text: subjectLine }));
      const nameCell = el('td', {}, el('strong', { text: p.name || '—' }));
      const sub = [p.sbd && `SBD ${p.sbd}`, p.className, p.room && `Phòng ${p.room}`].filter(Boolean).join(' · ');
      if (sub) nameCell.append(el('div', { class: 'small muted', text: sub }));
      const tr = el('tr', {});
      tr.append(
        nameCell,
        el('td', { class: 'mono', text: String(p.attempts.length) }),
        el('td', { text: last ? `${last.examName || last.subjectLabel} · ${fmtNum(last.score, 2)}/${fmtNum(last.max, 2)}` : '—' }),
        el('td', {}, el('span', { class: trendClass, text: trendText })),
        totalsCell
      );
      tbody.append(tr);
    }
    table.append(tbody);
    progressHost.append(el('div', { class: 'table-wrap' }, table));
  }

  function exportXlsx() {
    if (!state.students.length) {
      toast('Danh bạ đang trống', 'warn');
      return;
    }
    const rows = [['STT', 'Họ và tên', 'SBD', 'Phòng thi', 'Lớp']];
    state.students.forEach((s, i) => rows.push([i + 1, s.name || '', s.sbd || '', s.room || '', s.className || '']));
    const bytes = writeXlsx([{ name: 'DSHS', rows }]);
    downloadBlob(`hoc-sinh-${safeName(new Date().toISOString().slice(0, 10))}.xlsx`, new Blob([bytes], { type: XLSX_MIME }));
    toast('Đã xuất danh sách học sinh (Excel)', 'ok');
  }

  function exportCSV() {
    const rows = [['Họ và tên', 'SBD', 'Phòng thi', 'Lớp']];
    for (const s of state.students) rows.push([s.name, s.sbd, s.room || '', s.className]);
    downloadText(`hoc-sinh-${safeName(new Date().toISOString().slice(0, 10))}.csv`, toCSV(rows));
    toast('Đã xuất danh sách học sinh (CSV)', 'ok');
  }

  function draw() {
    const q = norm(search.value);
    const list = state.students.filter((s) => !q || norm(`${s.name} ${s.sbd} ${s.className} ${s.room || ''}`).includes(q));
    tableHost.replaceChildren();

    if (!list.length) {
      tableHost.append(
        emptyState({
          title: q ? 'Không tìm thấy học sinh' : 'Danh bạ đang trống',
          message: q ? 'Thử từ khoá khác.' : 'Thêm tay hoặc nhập file DSHS (Excel/CSV) với các cột: Họ và tên, SBD, Phòng thi, Lớp. Nhập lại theo SBD sẽ cập nhật chứ không nhân đôi.',
          action: q
            ? null
            : el('button', { type: 'button', class: 'btn btn-primary', text: 'Thêm học sinh', onclick: () => openStudentEditor(null, () => ctx.refresh()) }),
        })
      );
      drawProgress(q);
      return;
    }

    const table = el('table', { class: 'table' });
    table.append(
      el('thead', {}, el('tr', {}, ['Họ và tên', 'SBD', 'Phòng thi', 'Lớp', ''].map((h) => el('th', { text: h }))))
    );
    const tbody = el('tbody');
    for (const s of list) {
      const tr = el('tr', {});
      tr.append(el('td', {}, el('strong', { text: s.name || '—' })));
      tr.append(el('td', { class: 'mono', text: s.sbd || '—' }));
      tr.append(el('td', { class: 'mono', text: s.room || '—' }));
      tr.append(el('td', { text: s.className || '—' }));
      const actions = el('td', { class: 'row-actions' });
      actions.append(
        el('button', {
          type: 'button',
          class: 'btn btn-sm',
          html: icon('stats', 15) + '<span>Hồ sơ</span>',
          title: 'Hồ sơ học tập: diễn tiến điểm, theo môn, lỗi lặp lại',
          'aria-label': `Hồ sơ học tập của ${s.name || s.sbd}`,
          onclick: () => openStudentProfile(s, ctx),
        }),
        el('button', { type: 'button', class: 'icon-btn', title: 'Sửa', 'aria-label': `Sửa ${s.name}`, html: icon('edit', 16), onclick: () => openStudentEditor(s, () => ctx.refresh()) }),
        el('button', {
          type: 'button',
          class: 'icon-btn icon-btn-danger',
          title: 'Xoá',
          'aria-label': `Xoá ${s.name}`,
          html: icon('trash', 16),
          onclick: async () => {
            const ok = await confirmDialog({ title: 'Xoá học sinh', message: `Xoá “${s.name || s.sbd}” khỏi danh bạ? Bài đã chấm vẫn giữ nguyên.`, okText: 'Xoá', danger: true });
            if (!ok) return;
            await deleteStudent(s.id);
            toast('Đã xoá', 'ok');
            ctx.refresh();
          },
        })
      );
      tr.append(actions);
      tbody.append(tr);
    }
    table.append(tbody);
    tableHost.append(table);
    tableHost.append(el('p', { class: 'table-foot', text: `${fmtNum(list.length, 0)} / ${fmtNum(state.students.length, 0)} học sinh` }));
    drawProgress(q);
  }

  search.addEventListener('input', draw);

  const card = el('section', { class: 'card' });
  card.append(el('div', { class: 'toolbar' }, search), tableHost, progressHost);

  root.append(head, fileInput, card);
  draw();
}
