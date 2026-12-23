import { normalizeNum } from './grader.js';

const cell = (v) => String(v ?? '').trim();
const heading = (v) => cell(v).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replace(/\s/g, '');
const tf = (v) => cell(v).toUpperCase().replaceAll('D', 'Đ');

/**
 * Chuẩn hoá đáp án Phần I về dạng "A|B" (bỏ trùng, sắp xếp) hoặc "*".
 * "AB", "a|b", "A|B|A" đều về "A|B"; "*" giữ nguyên (sai đề, cho đủ điểm).
 */
export function normalizePart1Key(value) {
  const text = cell(value).toUpperCase();
  if (!text) return '';
  if (text === '*') return '*';
  const letters = [...new Set(text.match(/[A-E]/g) || [])].sort();
  return letters.join('|');
}

/** Đáp án Phần I hợp lệ: chuỗi chữ A–E có thể ngăn bởi "|", hoặc "*". */
export function isValidPart1Key(value) {
  const text = cell(value).toUpperCase();
  return text === '*' || /^[A-E]+(?:\|[A-E]+)*$/.test(text);
}

/** Chuẩn hoá đáp án Phần III: giữ nguyên số, "*" = cho điểm cả câu (sai đề). */
export function normalizePart3Key(value) {
  const text = cell(value);
  return text === '*' ? '*' : text;
}

/** Đáp án Phần III hợp lệ: "*" hoặc các giá trị số ngăn bởi "|" (1,5|1.50). */
export function isValidPart3Key(value) {
  const text = cell(value);
  if (!text) return false;
  if (text === '*') return true;
  return text.split('|').every((x) => Number.isFinite(normalizeNum(x)));
}

/** Cấu trúc câu cố định của bảng đáp án tổng hợp (chấm tập trung Limited). */
export const CENTRAL_PART_RANGES = Object.freeze({
  part1: Object.freeze([1, 40]),
  part2: Object.freeze([41, 48]),
  part3: Object.freeze([49, 56]),
});

export function importAnswerKeys(sheets, sections) {
  const matrix = sheets.find((rows) => ['de\\cau', 'cau\\made'].includes(heading(rows[0]?.[0])));
  if (!matrix) throw new Error('Không tìm thấy bảng đáp án có tiêu đề “Đề\\câu” hoặc “Câu\\Mã đề”.');
  const [header, ...rows] = matrix;
  const { count: n1 } = sections.part1;
  const { count: n2, ideas } = sections.part2;
  const { count: n3 } = sections.part3;
  const keys = Object.create(null);
  const codes = [];

  function add(rawCode, answers) {
    const code = cell(rawCode);
    if (!answers.some(Boolean)) return;
    if (!/^\d{1,6}$/.test(code) || Object.hasOwn(keys, code)) {
      throw new Error(`Mã đề “${code}” không hợp lệ hoặc bị trùng.`);
    }
    if (answers.slice(n1 + n2 + n3).some(Boolean)) throw new Error(`Mã ${code} có câu ngoài loại phiếu đã chọn.`);
    const raw1 = Array.from({ length: n1 }, (_, i) => cell(answers[i]).toUpperCase());
    const part2 = Array.from({ length: n2 }, (_, i) => tf(answers[n1 + i]));
    const raw3 = Array.from({ length: n3 }, (_, i) => cell(answers[n1 + n2 + i]));
    const valid = [
      [raw1, (v) => isValidPart1Key(v)],
      [part2, (v) => v.length === ideas && /^[ĐS*]+$/.test(v)],
      [raw3, (v) => isValidPart3Key(v)],
    ];
    for (const [i, [part, test]] of valid.entries()) {
      const bad = part.findIndex((v) => !test(v));
      if (bad >= 0) {
        const hint = i === 0
          ? ' (Phần I nhận A–E, nhiều đáp án "A|B" hoặc "*" cho câu sai đề)'
          : i === 2
            ? ' (Phần III nhận số, nhiều giá trị "1,5|1.50" hoặc "*" cho điểm cả câu)'
            : '';
        throw new Error(`Mã ${code}, phần ${['I', 'II', 'III'][i]}, câu ${bad + 1}: thiếu hoặc sai đáp án.${hint} Kiểm tra loại phiếu và thang điểm trước khi chấm.`);
      }
    }
    const part1 = raw1.map(normalizePart1Key);
    const part3 = raw3.map(normalizePart3Key);
    codes.push(code);
    keys[code] = { part1, part2, part3 };
  }

  if (heading(header[0]) === 'cau\\made') {
    const byQuestion = new Map();
    for (const row of rows) {
      if (!row.slice(1).some((v) => cell(v))) continue;
      const q = Number(cell(row[0]));
      if (!Number.isInteger(q) || q < 1 || q > n1 + n2 + n3 || byQuestion.has(q)) {
        throw new Error('Bảng dọc có số câu trùng hoặc không khớp loại phiếu.');
      }
      byQuestion.set(q, row);
    }
    for (let col = 1; col < header.length; col += 1) {
      add(header[col], Array.from({ length: n1 + n2 + n3 }, (_, q) => cell(byQuestion.get(q + 1)?.[col])));
    }
  } else {
    const startTF = header.findIndex((v) => heading(v) === '1a');
    const end = header.reduce((last, v, i) => cell(v) ? i + 1 : last, 0);
    const startShort = startTF < 0 ? end : header.findIndex((v, i) => i > startTF && cell(v) === '1');
    const indices = (from, to, label) => {
      const result = new Map();
      for (let i = from; i < to; i += 1) {
        const id = heading(header[i]);
        if (!id || result.has(id)) throw new Error(`Tiêu đề ${label} không hợp lệ.`);
        result.set(id, i);
      }
      return result;
    };
    if (startShort < 0) throw new Error('Không thấy tiêu đề phần trả lời ngắn.');
    const p1 = indices(1, startTF < 0 ? end : startTF, 'phần I');
    const p2 = indices(startTF < 0 ? end : startTF, startShort, 'phần II');
    const p3 = indices(startShort, end, 'phần III');
    const a = Array.from({ length: n1 }, (_, i) => p1.get(String(i + 1)));
    const b = Array.from({ length: n2 }, (_, q) => Array.from({ length: ideas }, (_, i) => p2.get(`${q + 1}${'abcd'[i]}`)));
    const c = Array.from({ length: n3 }, (_, i) => p3.get(String(i + 1)));
    const used = new Set([...a, ...b.flat(), ...c]);
    for (const row of rows) {
      if (!row.slice(1).some((v) => cell(v))) continue;
      if (row.some((v, i) => i && !used.has(i) && cell(v))) throw new Error(`Mã ${cell(row[0])} có câu ngoài loại phiếu đã chọn.`);
      add(row[0], [
        ...a.map((i) => cell(row[i])),
        ...b.map((group) => group.map((i) => tf(row[i]) || '?').join('')),
        ...c.map((i) => cell(row[i])),
      ]);
    }
  }
  if (!codes.length) throw new Error('Không có mã đề nào chứa đáp án.');
  return { codes, keys };
}

/**
 * Nhập bảng đáp án tổng hợp nhiều môn (mẫu TNMaker Limited: cột “Câu\Mã đề”,
 * hàng 1–40 phần I, 41–48 phần II, 49–56 phần III; câu không dùng để trắng).
 * Tự suy ra số câu dùng của từng mã → codeSections[code] = { part1, part2, part3 }.
 * @returns {{ codes: string[], keys: object, codeSections: object }}
 */
export function importCentralKeys(sheets) {
  const matrix = sheets.find((rows) => heading(rows?.[0]?.[0]) === 'cau\\made');
  if (!matrix) {
    throw new Error('Không tìm thấy bảng đáp án có tiêu đề “Câu\\Mã đề”. Hãy dùng đúng file mẫu chấm tập trung (cột mã đề nằm ngang).');
  }
  const [header, ...rows] = matrix;
  const byQuestion = new Map();
  for (const row of rows) {
    if (!row.slice(1).some((v) => cell(v))) continue;
    const q = Number(cell(row[0]));
    if (!Number.isInteger(q) || q < 1 || q > 56 || byQuestion.has(q)) {
      throw new Error(`Số câu “${cell(row[0])}” không hợp lệ, bị trùng hoặc ngoài phạm vi 1–56.`);
    }
    byQuestion.set(q, row);
  }

  const codes = [];
  const keys = Object.create(null);
  const codeSections = Object.create(null);
  const [p1s, p1e] = CENTRAL_PART_RANGES.part1;
  const [p2s, p2e] = CENTRAL_PART_RANGES.part2;
  const [p3s, p3e] = CENTRAL_PART_RANGES.part3;

  for (let col = 1; col < header.length; col += 1) {
    const code = cell(header[col]);
    if (!code) continue;
    if (!/^\d{1,6}$/.test(code)) throw new Error(`Mã đề “${code}” không hợp lệ (chỉ dùng chữ số).`);
    if (Object.hasOwn(keys, code)) throw new Error(`Mã đề “${code}” bị trùng.`);
    const val = (q) => cell(byQuestion.get(q)?.[col]);

    const part1 = [];
    for (let q = p1s; q <= p1e; q += 1) {
      const v = val(q).toUpperCase();
      if (!v) continue;
      if (!/^[A-E](?:\|[A-E])*$/.test(v)) {
        throw new Error(`Mã ${code}, câu ${q}: đáp án “${v}” không hợp lệ (chỉ nhận A–E).`);
      }
      part1[q - 1] = v;
    }
    const part2 = [];
    for (let q = p2s; q <= p2e; q += 1) {
      const v = tf(val(q));
      if (!v) continue;
      if (!/^[ĐS*]{4}$/.test(v)) {
        throw new Error(`Mã ${code}, câu ${q}: đáp án “${val(q)}” không hợp lệ (cần 4 ký tự Đ/S).`);
      }
      part2[q - p2s] = v;
    }
    const part3 = [];
    for (let q = p3s; q <= p3e; q += 1) {
      const v = val(q);
      if (!v) continue;
      if (!isValidPart3Key(v)) {
        throw new Error(`Mã ${code}, câu ${q}: đáp án “${v}” không hợp lệ (nhận số, nhiều giá trị "1,5|1.50" hoặc "*" cho điểm cả câu).`);
      }
      part3[q - p3s] = normalizePart3Key(v);
    }

    const filled = (arr) => arr.reduce((n, v) => (v ? n + 1 : n), 0);
    if (!filled(part1) && !filled(part2) && !filled(part3)) continue;

    const trim = (arr, start) => {
      const out = Array.from({ length: arr.length }, (_, i) => arr[i] || '');
      let last = out.length - 1;
      while (last >= 0 && !out[last]) last -= 1;
      return out.slice(0, last + 1);
    };
    const k1 = trim(part1, p1s);
    const k2 = trim(part2, p2s);
    const k3 = trim(part3, p3s);

    codes.push(code);
    keys[code] = { part1: k1, part2: k2, part3: k3 };
    codeSections[code] = { part1: k1.length, part2: k2.length, part3: k3.length };
  }

  if (!codes.length) throw new Error('Không có mã đề nào chứa đáp án.');
  return { codes, keys, codeSections };
}
