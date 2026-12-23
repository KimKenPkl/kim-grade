/**
 * Tiến độ học tập theo thời gian — thuần JS, không DOM, không IndexedDB.
 *
 * Gom các bài đã chấm (state.results) theo từng học sinh (SBD chuẩn hoá bỏ
 * số 0 ở đầu, hoặc họ tên khi không có SBD), xếp các lần thi theo thời gian,
 * tính xu hướng theo % điểm và tổng điểm của các môn gần nhất. Mọi con số
 * đều suy ra trực tiếp từ dữ liệu đã chấm trên máy — không gọi AI, không mạng.
 *
 * Quy tắc xu hướng (cố định, kiểm chứng bằng unit test):
 *  - Dưới 2 lần thi: 'insufficient' (chưa đủ cơ sở kết luận).
 *  - Đúng 2 lần: delta >= +5% -> 'up', <= -5% -> 'down', còn lại 'flat'.
 *  - Từ 3 lần: theo độ dốc hồi quy tuyến tính (%/lần) kèm dấu delta:
 *    slope >= 1 và delta > 0 -> 'up'; slope <= -1 và delta < 0 -> 'down'; còn lại 'flat'.
 */

import { subjectOfCode } from './grader.js';

const stripDiacritics = (v) =>
  String(v ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .trim()
    .replace(/\s+/g, ' ');

/** Chuẩn hoá SBD để so khớp: chỉ giữ chữ số, bỏ các số 0 ở đầu ('00123' -> '123'). */
export function normalizeSbdKey(sbd) {
  const digits = String(sbd ?? '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.replace(/^0+(?=\d)/, '');
}

/** Khoá gom học sinh từ một bản ghi kết quả; null nếu không có SBD lẫn họ tên. */
export function studentKeyOf(result) {
  const sbdKey = normalizeSbdKey(result?.sbd);
  if (sbdKey) return `sbd:${sbdKey}`;
  const name = stripDiacritics(result?.name || result?.studentName || '');
  return name ? `name:${name}` : null;
}

/**
 * Tóm tắt xu hướng từ chuỗi % điểm theo thời gian.
 * @param {number[]} percents đã sắp xếp tăng dần theo thời gian
 */
export function summarizeTrend(percents) {
  const ys = (percents || []).map(Number).filter(Number.isFinite);
  const count = ys.length;
  const out = {
    count,
    latest: null,
    previous: null,
    delta: null,
    best: null,
    worst: null,
    average: null,
    slope: 0,
    direction: 'insufficient',
    downStreak: 0,
  };
  if (!count) return out;
  out.latest = ys[count - 1];
  out.best = Math.max(...ys);
  out.worst = Math.min(...ys);
  out.average = ys.reduce((a, b) => a + b, 0) / count;
  if (count < 2) return out;

  out.previous = ys[count - 2];
  out.delta = out.latest - out.previous;

  const mx = (count - 1) / 2;
  let num = 0;
  let den = 0;
  for (let i = 0; i < count; i += 1) {
    const dx = i - mx;
    num += dx * (ys[i] - out.average);
    den += dx * dx;
  }
  out.slope = den ? num / den : 0;

  let streak = 0;
  for (let i = count - 1; i > 0; i -= 1) {
    if (ys[i] < ys[i - 1]) streak += 1;
    else break;
  }
  out.downStreak = streak;

  if (count >= 3) {
    if (out.slope >= 1 && out.delta > 0) out.direction = 'up';
    else if (out.slope <= -1 && out.delta < 0) out.direction = 'down';
    else out.direction = 'flat';
  } else if (out.delta >= 5) out.direction = 'up';
  else if (out.delta <= -5) out.direction = 'down';
  else out.direction = 'flat';
  return out;
}

function examMapOf(exams) {
  const map = new Map();
  if (exams instanceof Map) {
    for (const [k, v] of exams) if (v) map.set(String(v.id || k), v);
    return map;
  }
  if (Array.isArray(exams)) {
    for (const e of exams) if (e?.id) map.set(String(e.id), e);
    return map;
  }
  if (exams && typeof exams === 'object') {
    for (const [k, v] of Object.entries(exams)) if (v) map.set(String(v.id || k), v);
  }
  return map;
}

function subjectOf(result, exam) {
  if (exam?.central) {
    const prefix = subjectOfCode(result?.code) || '';
    return {
      key: prefix ? `m-${prefix}` : 'central',
      label: (prefix && exam.subjectNames?.[prefix]) || (prefix ? `Môn ${prefix}` : 'Chấm tập trung'),
    };
  }
  return {
    key: String(result?.examId || 'unknown'),
    label: exam?.name || result?.examName || 'Chưa đặt tên bài',
  };
}

/**
 * Tổng điểm các môn gần nhất của một học sinh: mỗi môn lấy lần thi gần nhất,
 * cộng lại với nhau (để xem tổng kiểu 3 môn khi đã có đủ các môn).
 */
export function latestSubjectTotals(profile) {
  const bySubject = {};
  let total = 0;
  let totalMax = 0;
  for (const subject of Object.values(profile?.subjects || {})) {
    const attempts = subject?.attempts || [];
    if (!attempts.length) continue;
    const last = attempts[attempts.length - 1];
    bySubject[subject.label] = {
      score: last.score,
      max: last.max,
      percent: last.percent,
      examName: last.examName,
      code: last.code,
      date: last.date,
      subjectKey: subject.key,
    };
    total += last.score;
    totalMax += last.max;
  }
  const count = Object.keys(bySubject).length;
  return { bySubject, total, totalMax, count, complete: count >= 3 };
}

/**
 * Dựng hồ sơ tiến độ cho mọi học sinh từ danh sách kết quả.
 * @param {Array} results bản ghi kết quả (state.results)
 * @param {Array|Map|Object} exams danh sách/Map bài kiểm tra
 * @param {Array} students danh bạ học sinh (để lấy họ tên/lớp/phòng theo SBD)
 * @returns {Array<{key,sbd,name,className,room,attempts,subjects,overall,latestTotals}>}
 */
export function buildStudentProfiles(results = [], exams = [], students = []) {
  const examMap = examMapOf(exams);
  const directory = new Map();
  for (const s of students || []) {
    const k = normalizeSbdKey(s?.sbd);
    if (k && !directory.has(k)) directory.set(k, s);
  }

  const groups = new Map();
  for (const r of results || []) {
    const key = studentKeyOf(r);
    if (!key) continue;
    const exam = examMap.get(String(r?.examId || '')) || null;
    const subject = subjectOf(r, exam);
    const score = Number(r.score) || 0;
    const max = Number(r.max) || 0;
    const attempt = {
      examId: String(r.examId || ''),
      examName: exam?.name || r.examName || '',
      subjectKey: subject.key,
      subjectLabel: subject.label,
      code: String(r.code ?? ''),
      sbd: String(r.sbd ?? ''),
      name: String(r.name || r.studentName || ''),
      score,
      max,
      percent: max > 0 ? (score / max) * 100 : 0,
      date: String(r.createdAt || r.updatedAt || ''),
    };
    if (!groups.has(key)) groups.set(key, { key, attempts: [], sbdKey: normalizeSbdKey(r.sbd) });
    groups.get(key).attempts.push(attempt);
  }

  const profiles = [];
  for (const group of groups.values()) {
    group.attempts.sort(
      (a, b) => a.date.localeCompare(b.date) || a.examId.localeCompare(b.examId) || a.code.localeCompare(b.code)
    );
    const dir = group.sbdKey ? directory.get(group.sbdKey) || null : null;

    const subjects = {};
    for (const a of group.attempts) {
      if (!subjects[a.subjectKey]) {
        subjects[a.subjectKey] = { key: a.subjectKey, label: a.subjectLabel, attempts: [] };
      }
      subjects[a.subjectKey].attempts.push(a);
    }
    for (const s of Object.values(subjects)) {
      s.summary = summarizeTrend(s.attempts.map((a) => a.percent));
    }

    const firstSbd = group.attempts.find((a) => a.sbd)?.sbd || '';
    const firstName = group.attempts.find((a) => a.name)?.name || '';
    const profile = {
      key: group.key,
      sbd: dir?.sbd || firstSbd,
      name: dir?.name || firstName || firstSbd || group.key,
      className: dir?.className || '',
      room: dir?.room || '',
      attempts: group.attempts,
      subjects,
      overall: summarizeTrend(group.attempts.map((a) => a.percent)),
    };
    profile.latestTotals = latestSubjectTotals(profile);
    profiles.push(profile);
  }

  profiles.sort((a, b) => String(a.name).localeCompare(String(b.name), 'vi'));
  return profiles;
}
