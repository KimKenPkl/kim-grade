/**
 * Chấm điểm thuần logic — không phụ thuộc DOM, test được bằng Node.
 *
 * Quy ước đáp án:
 *  - Phần I : "A" | "A|C" | "*" — đáp án của học sinh được hiểu là MỘT TẬP chữ
 *             cái. Tập đó phải khác rỗng và nằm trong tập phương án chấp nhận:
 *             "A|B" nhận A, B, AB (và BA) nhưng loại AC; "AB" cũng được hiểu
 *             là tập {A, B}. "*" = sai đề, cho đủ điểm kể cả bài bỏ trống.
 *  - Phần II: "ĐSĐĐ" hoặc "Đ*SĐ" ("*" = chấp nhận cả Đúng và Sai)
 *  - Phần III: "1,5" | "1.5|1,50" (nhiều giá trị chấp nhận) | "*" (sai đề,
 *             cho điểm cả câu kể cả bài bỏ trống)
 */

import { sheetMeta } from './layout.js';

export const DEFAULT_SECTIONS = Object.freeze({
  'bgd-2025': Object.freeze({
    part1: Object.freeze({ count: 18, pointsEach: 0.25 }),
    part2: Object.freeze({ count: 4, ideas: 4, points: Object.freeze([0.1, 0.25, 0.5, 1]) }),
    part3: Object.freeze({ count: 6, pointsEach: 0.25, digits: 4 }),
  }),
  '3part': Object.freeze({
    part1: Object.freeze({ count: 18, pointsEach: 0.25 }),
    part2: Object.freeze({ count: 4, ideas: 4, points: Object.freeze([0.1, 0.25, 0.5, 1]) }),
    part3: Object.freeze({ count: 6, pointsEach: 0.25, digits: 4 }),
  }),
  // Phiếu 3 phần, mã đề 3 chữ số — cấu trúc câu giống '3part'.
  '3part-3code': Object.freeze({
    part1: Object.freeze({ count: 18, pointsEach: 0.25 }),
    part2: Object.freeze({ count: 4, ideas: 4, points: Object.freeze([0.1, 0.25, 0.5, 1]) }),
    part3: Object.freeze({ count: 6, pointsEach: 0.25, digits: 4 }),
  }),
  '120q': Object.freeze({
    part1: Object.freeze({ count: 120, pointsEach: 10 / 120 }),
    part2: Object.freeze({ count: 0, ideas: 0, points: Object.freeze([]) }),
    part3: Object.freeze({ count: 0, pointsEach: 0, digits: 0 }),
  }),
  '12-4-6': Object.freeze({
    part1: Object.freeze({ count: 12, pointsEach: 0.25 }),
    part2: Object.freeze({ count: 4, ideas: 4, points: Object.freeze([0.1, 0.25, 0.5, 1]) }),
    part3: Object.freeze({ count: 6, pointsEach: 0.5, digits: 4 }),
  }),
  // ---------- Mẫu TNMaker ----------
  'mc-20-5': Object.freeze({
    part1: Object.freeze({ count: 20, pointsEach: 0.5 }),
    part2: Object.freeze({ count: 0, ideas: 0, points: Object.freeze([]) }),
    part3: Object.freeze({ count: 0, pointsEach: 0, digits: 0 }),
  }),
  'mc-40-5': Object.freeze({
    part1: Object.freeze({ count: 40, pointsEach: 0.25 }),
    part2: Object.freeze({ count: 0, ideas: 0, points: Object.freeze([]) }),
    part3: Object.freeze({ count: 0, pointsEach: 0, digits: 0 }),
  }),
  'mc-60-5': Object.freeze({
    part1: Object.freeze({ count: 60, pointsEach: 10 / 60 }),
    part2: Object.freeze({ count: 0, ideas: 0, points: Object.freeze([]) }),
    part3: Object.freeze({ count: 0, pointsEach: 0, digits: 0 }),
  }),
  'mc-100-5': Object.freeze({
    part1: Object.freeze({ count: 100, pointsEach: 0.1 }),
    part2: Object.freeze({ count: 0, ideas: 0, points: Object.freeze([]) }),
    part3: Object.freeze({ count: 0, pointsEach: 0, digits: 0 }),
  }),
  'qm-2025': Object.freeze({
    part1: Object.freeze({ count: 40, pointsEach: 0.125 }),
    part2: Object.freeze({ count: 8, ideas: 4, points: Object.freeze([0.05, 0.1, 0.15, 0.25]) }),
    part3: Object.freeze({ count: 6, pointsEach: 0.5, digits: 4 }),
  }),
  'qm-40-16-12': Object.freeze({
    part1: Object.freeze({ count: 40, pointsEach: 0.075 }),
    part2: Object.freeze({ count: 16, ideas: 4, points: Object.freeze([0.05, 0.1, 0.15, 0.25]) }),
    part3: Object.freeze({ count: 12, pointsEach: 0.25, digits: 4 }),
  }),
  'unt-2025': Object.freeze({
    part1: Object.freeze({ count: 40, pointsEach: 0.125 }),
    part2: Object.freeze({ count: 8, ideas: 4, points: Object.freeze([0.05, 0.1, 0.15, 0.25]) }),
    part3: Object.freeze({ count: 6, pointsEach: 0.5, digits: 4 }),
  }),
  'unt-30-8-10': Object.freeze({
    part1: Object.freeze({ count: 30, pointsEach: 0.1 }),
    part2: Object.freeze({ count: 8, ideas: 4, points: Object.freeze([0.05, 0.1, 0.15, 0.25]) }),
    part3: Object.freeze({ count: 10, pointsEach: 0.5, digits: 4 }),
  }),
});

/**
 * Thang điểm 10 mặc định cho phiếu tuỳ chỉnh, giữ tỉ lệ đề Bộ (0,25 · 1 · 0,25).
 * Giáo viên vẫn sửa được điểm từng phần khi tạo bài.
 */
function customSections({ part1, part2, part3 }) {
  const step = (n, by) => Math.floor(n / by + 1e-9) * by;
  const weight = part1 * 0.25 + part2 + part3 * 0.25;
  const each2 = part2
    ? part1 + part3 ? Math.max(0.05, step(10 / weight, 0.05)) : 10 / part2
    : 0;
  const rest = 10 - part2 * each2;
  let total3 = part3 ? rest : 0;
  if (part1 && part3) {
    const proportional = (rest * part3) / (part1 + part3);
    total3 = rest < 0.5 ? proportional : Math.min(rest - 0.25, Math.max(0.25, step(proportional, 0.25)));
  }
  return {
    part1: { count: part1, pointsEach: part1 ? (rest - total3) / part1 : 0 },
    part2: part2
      ? { count: part2, ideas: 4, points: [0.1, 0.25, 0.5, 1].map((p) => (p === 1 && !(part1 + part3) ? each2 : round(p * each2, 6))) }
      : { count: 0, ideas: 0, points: [] },
    part3: { count: part3, pointsEach: part3 ? total3 / part3 : 0, digits: part3 ? 4 : 0 },
  };
}

export function cloneSections(kind) {
  const meta = sheetMeta(kind);
  if (meta?.layout === 'custom') return customSections(meta.parts);
  const base = DEFAULT_SECTIONS[meta?.baseKind ?? kind];
  if (!base) throw new Error('Loại phiếu không hợp lệ: ' + kind);
  return JSON.parse(JSON.stringify(base));
}

export function round(n, digits = 4) {
  const f = 10 ** digits;
  return Math.round((Number(n) + Number.EPSILON) * f) / f;
}

const NUM_RE = /^[-+]?(\d+(\.\d*)?|\.\d+)$/;

/** Chuẩn hoá số: "1,50" → 1.5 ; " 07 " → 7 ; "abc" → NaN */
export function normalizeNum(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (value == null) return NaN;
  let s = String(value).trim().replace(/\s+/g, '').replace(/\u00a0/g, '');
  if (!s) return NaN;
  s = s.replace(/[−–—]/g, '-').replace(/,/g, '.');
  if (!NUM_RE.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

export function splitAccepted(expected) {
  return String(expected ?? '')
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Tập chữ cái của một đáp án Phần I: "a|B" → "AB", "AB" → "AB", "" → "".
 * Giữ A–E (phiếu 5 lựa chọn dùng tới E), sắp xếp và bỏ trùng để so tập hợp
 * không phụ thuộc thứ tự.
 */
export function parseChoices(value) {
  const letters = String(value ?? '').toUpperCase().match(/[A-E]/g) || [];
  return [...new Set(letters)].sort().join('');
}

/**
 * So khớp Phần I theo tập hợp.
 *  - "*" (sai đề) luôn đúng, kể cả bài bỏ trống.
 *  - Tập học sinh chọn phải khác rỗng và là tập con của tập chấp nhận.
 *    "A|B" nhận A, B, AB; "AB" cũng là tập {A, B}; "A|B" loại AC vì C ngoài tập.
 */
export function choiceMatches(expected, given) {
  if (String(expected ?? '').trim() === '*') return true;
  const allowed = parseChoices(expected);
  if (!allowed) return false;
  const picked = parseChoices(given);
  if (!picked) return false;
  for (const ch of picked) if (!allowed.includes(ch)) return false;
  return true;
}

/**
 * So khớp một đáp án với danh sách chấp nhận.
 * tolerance: sai số tuyệt đối cho giá trị số (0 = khớp tuyệt đối sau chuẩn hoá).
 */
export function answerMatches(expected, given, tolerance = 0) {
  const list = splitAccepted(expected);
  if (!list.length) return false;
  // "*" = sai đề: đúng với mọi bài, kể cả bài bỏ trống.
  if (list.includes('*')) return true;
  const g = String(given ?? '').trim();
  if (!g) return false;

  for (const item of list) {
    if (item === '*') return true;
    const ne = normalizeNum(item);
    const ng = normalizeNum(g);
    if (Number.isFinite(ne) && Number.isFinite(ng)) {
      const tol = Math.max(0, Number(tolerance) || 0);
      if (Math.abs(ne - ng) <= tol + 1e-9 * Math.max(1, Math.abs(ne))) return true;
    } else if (item.toLocaleLowerCase('vi') === g.toLocaleLowerCase('vi')) {
      return true;
    }
  }
  return false;
}

/**
 * Bộ cấu trúc phần của một mã đề. Chế độ chấm tập trung (Limited) cho mỗi mã
 * một số câu khác nhau — lưu ở exam.codeSections[code] = { part1, part2, part3 }
 * (số câu dùng của từng phần, tính từ câu 1). Không có thì dùng exam.sections.
 */
export function sectionsForCode(exam, code) {
  const base = exam?.sections;
  if (!base) return base;
  const cs = code != null ? exam.codeSections?.[String(code)] : null;
  if (!cs) return base;
  const countOf = (part) => {
    const raw = typeof cs[part] === 'object' && cs[part] !== null ? cs[part].count : cs[part];
    const num = Number(raw);
    if (!Number.isFinite(num)) return base[part].count;
    return Math.max(0, Math.min(base[part].count, Math.floor(num)));
  };
  return {
    ...base,
    part1: { ...base.part1, count: countOf('part1') },
    part2: { ...base.part2, count: countOf('part2'), ideas: base.part2.ideas || 4 },
    part3: { ...base.part3, count: countOf('part3') },
  };
}

/**
 * Độ lệch số thứ tự câu (0-based) để hiển thị đúng số câu trên phiếu.
 * Chấm tập trung dùng phiếu gốc BGDĐT 2025 với số câu cố định: Phần II bắt
 * đầu từ câu 41, Phần III từ câu 49 dù mã đề dùng ít câu hơn.
 */
export function sectionOffsets(exam, code = '') {
  const s = sectionsForCode(exam, code);
  if (exam?.central) {
    return {
      part1: 0,
      part2: exam.sections.part1.count,
      part3: exam.sections.part1.count + exam.sections.part2.count,
    };
  }
  return { part1: 0, part2: s.part1.count, part3: s.part1.count + s.part2.count };
}

/**
 * Môn suy ra từ tiền tố mã đề (chấm tập trung): mã 4+ chữ số → 2 chữ số đầu
 * (VD 0111 → "01"); mã ngắn hơn → chữ số đầu. Rỗng nếu mã không phải số.
 */
export function subjectOfCode(code) {
  const s = String(code ?? '').trim();
  if (!/^\d+$/.test(s)) return '';
  if (s.length >= 4) return s.slice(0, 2);
  if (s.length === 3) return s.slice(0, 1);
  return '';
}

/** Điểm tối đa; truyền code để tính theo số câu dùng của mã đó (chấm tập trung). */
export function totalMax(exam, code = null) {
  const s = code != null ? sectionsForCode(exam, code) : exam.sections;
  let max = 0;
  max += s.part1.count * s.part1.pointsEach;
  if (s.part2.count) max += s.part2.count * (s.part2.points?.[s.part2.ideas - 1] ?? 0);
  max += s.part3.count * s.part3.pointsEach;
  return round(max, 4);
}

/**
 * Chấm một bài.
 * Câu để trống đáp án trong bảng đáp án (không dùng) không tính vào điểm tối đa.
 * @param {object} exam  { sections, codeSections?, keys: { [code]: {part1:[], part2:[], part3:[]} }, tolerance }
 * @param {string} code
 * @param {{part1?:string[], part2?:string[][], part3?:string[]}} answers
 */
export function gradeResult(exam, code, answers) {
  const s = sectionsForCode(exam, code);
  const key = exam.keys?.[code] ?? {};
  const tolerance = Number(exam.tolerance) || 0;
  const detail = { part1: [], part2: [], part3: [] };
  let total = 0;
  let max = 0;

  // ----- Phần I -----
  const k1 = Array.isArray(key.part1) ? key.part1 : [];
  for (let q = 0; q < s.part1.count; q += 1) {
    const expected = String(k1[q] ?? '').trim().toUpperCase();
    const got = String(answers.part1?.[q] ?? '').trim().toUpperCase();
    if (!expected) {
      detail.part1.push({ q, expected, got, ok: false, points: 0, skipped: true });
      continue;
    }
    // Phần I chấm theo tập: "*" luôn đủ điểm (kể cả bỏ trống); ngược lại tập ô
    // học sinh tô phải khác rỗng và nằm trong tập phương án chấp nhận.
    const ok = choiceMatches(expected, got);
    const points = ok ? s.part1.pointsEach : 0;
    total += points;
    max += s.part1.pointsEach;
    detail.part1.push({
      q,
      expected,
      got,
      ok,
      points: round(points),
      ...(expected === '*' ? { waiver: true } : null),
    });
  }

  // ----- Phần II -----
  const k2 = Array.isArray(key.part2) ? key.part2 : [];
  for (let q = 0; q < s.part2.count; q += 1) {
    const expected = String(k2[q] ?? '');
    const got = (answers.part2?.[q] ?? []).map((x) => String(x ?? '').trim());
    if (!expected.trim()) {
      detail.part2.push({ q, expected: '', got: got.join(''), hit: 0, points: 0, ideas: [], skipped: true });
      continue;
    }
    let hit = 0;
    const ideas = [];
    for (let i = 0; i < s.part2.ideas; i += 1) {
      const e = expected[i] ?? '';
      const g = got[i] ?? '';
      const ok = e === '*' ? !!g : !!e && e === g;
      if (ok) hit += 1;
      ideas.push({ i, expected: e, got: g, ok });
    }
    const points = hit > 0 ? (s.part2.points?.[hit - 1] ?? 0) : 0;
    total += points;
    max += s.part2.points?.[s.part2.ideas - 1] ?? 0;
    detail.part2.push({ q, expected, got: got.join(''), hit, points: round(points), ideas });
  }

  // ----- Phần III -----
  const k3 = Array.isArray(key.part3) ? key.part3 : [];
  for (let q = 0; q < s.part3.count; q += 1) {
    const expected = String(k3[q] ?? '').trim();
    const got = String(answers.part3?.[q] ?? '').trim();
    if (!expected) {
      detail.part3.push({ q, expected, got, ok: false, points: 0, skipped: true });
      continue;
    }
    const waiver = splitAccepted(expected).includes('*');
    const points = waiver || answerMatches(expected, got, tolerance) ? s.part3.pointsEach : 0;
    total += points;
    max += s.part3.pointsEach;
    detail.part3.push({
      q,
      expected,
      got,
      ok: points > 0,
      points: round(points),
      ...(waiver ? { waiver: true } : null),
    });
  }

  return {
    score: round(total, 4),
    max: round(max, 4),
    detail,
    correct: {
      part1: detail.part1.filter((x) => x.ok).length,
      part2: detail.part2.reduce((a, x) => a + x.hit, 0),
      part3: detail.part3.filter((x) => x.ok).length,
    },
  };
}

/** Thống kê lớp: phổ điểm, trung bình, trung vị, độ lệch chuẩn, tỉ lệ đúng từng câu. */
export function summarize(exam, results) {
  const list = results.filter((r) => r.examId === exam.id);
  const scores = list.map((r) => Number(r.score) || 0).sort((a, b) => a - b);
  const n = scores.length;
  const mean = n ? scores.reduce((a, b) => a + b, 0) / n : 0;
  const median = n
    ? n % 2
      ? scores[(n - 1) / 2]
      : (scores[n / 2 - 1] + scores[n / 2]) / 2
    : 0;
  const sd =
    n > 1 ? Math.sqrt(scores.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;

  const buckets = Array.from({ length: 10 }, (_, i) => ({
    label: `${i}–${i + 1}`,
    count: 0,
  }));
  for (const s of scores) {
    const i = Math.min(9, Math.max(0, Math.floor(s)));
    buckets[i].count += 1;
  }

  // Số câu tối đa của từng phần trên toàn bộ mã đề có bài.
  const sectionsOf = list.map((r) => sectionsForCode(exam, r.code));
  const maxCount = (part) =>
    sectionsOf.reduce((m, s) => Math.max(m, s[part]?.count || 0), exam.sections[part].count);

  const perQuestion = [];
  for (let q = 0; q < maxCount('part1'); q += 1) {
    let ok = 0;
    let total = 0;
    for (const r of list) {
      const d = r.detail?.part1?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      if (d.ok) ok += 1;
    }
    perQuestion.push({ section: 'I', q: q + 1, ok, total, rate: total ? ok / total : 0 });
  }
  for (let q = 0; q < maxCount('part2'); q += 1) {
    let ok = 0;
    let total = 0;
    for (const r of list) {
      const d = r.detail?.part2?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      const ideas = sectionsForCode(exam, r.code).part2.ideas || 4;
      if (d.hit === ideas) ok += 1;
    }
    perQuestion.push({ section: 'II', q: q + 1, ok, total, rate: total ? ok / total : 0 });
  }
  for (let q = 0; q < maxCount('part3'); q += 1) {
    let ok = 0;
    let total = 0;
    for (const r of list) {
      const d = r.detail?.part3?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      if (d.ok) ok += 1;
    }
    perQuestion.push({ section: 'III', q: q + 1, ok, total, rate: total ? ok / total : 0 });
  }

  return {
    n,
    mean: round(mean),
    median: round(median),
    sd: round(sd),
    min: n ? scores[0] : 0,
    max: n ? scores[n - 1] : 0,
    buckets,
    perQuestion,
    scores,
  };
}
