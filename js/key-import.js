import { normalizeNum } from './grader.js';

const cell = (v) => String(v ?? '').trim();
const heading = (v) => cell(v).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd').replace(/\s/g, '');
const stripDiacritics = (v) => cell(v).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
const alnumKey = (v) => stripDiacritics(v).replace(/[^a-z0-9]/g, '');

/** Ký hiệu “câu sai đề” quen thuộc trong Excel/UI nhập tay -> "*" nội bộ. */
const WAIVER_SIGNS = new Set(['✓', '✔', '√']);
export function normalizeWaiverCell(value) {
  const text = cell(value).normalize('NFC').replace(/️/g, '');
  return WAIVER_SIGNS.has(text) ? '*' : cell(value);
}

/** Dọn đáp án Phần I trước khi kiểm tra: bỏ khoảng trắng/dấu phẩy/chấm phẩy ngăn giữa các chữ. */
export function cleanPart1Key(value) {
  const waived = normalizeWaiverCell(value);
  if (waived === '*') return '*';
  return waived.toUpperCase().replace(/[\s,;]+/g, '');
}

/**
 * Chuẩn hoá đáp án Phần I về dạng "A|B" (bỏ trùng, sắp xếp) hoặc "*".
 * "AB", "a|b", "A|B|A", "A, B" đều về "A|B"; "✓" thành "*" (sai đề, cho đủ điểm).
 */
export function normalizePart1Key(value) {
  const text = cleanPart1Key(value);
  if (!text) return '';
  if (text === '*') return '*';
  const letters = [...new Set(text.match(/[A-E]/g) || [])].sort();
  return letters.join('|');
}

/** Đáp án Phần I hợp lệ: chuỗi chữ A–E có thể ngăn bởi "|", hoặc "*". */
export function isValidPart1Key(value) {
  const text = cleanPart1Key(value);
  return text === '*' || /^[A-E]+(?:\|[A-E]+)*$/.test(text);
}

/**
 * Chuẩn hoá đáp án Phần II (Đúng/Sai): nhận "ĐSĐS", "Đ S Đ S", "Đúng/Sai",
 * "True/False", "1/0" và "D" viết thường kiểu cũ; "✓" từng ô thành "*".
 * Ký tự lạ vẫn được giữ lại để bước kiểm tra báo lỗi rõ ràng thay vì âm thầm sửa.
 */
export function normalizePart2Key(value) {
  let text = normalizeWaiverCell(value);
  if (text === '*') return '*';
  text = text
    .replace(/đúng|dung|true/gi, 'Đ')
    .replace(/sai|false/gi, 'S')
    .replace(/[✓✔√]/g, '*')
    .toUpperCase()
    .replaceAll('D', 'Đ')
    .replace(/[\s,;|/]+/g, '')
    .replaceAll('1', 'Đ')
    .replaceAll('0', 'S');
  return text;
}

/** Chuẩn hoá đáp án Phần III: giữ nguyên số, "*" hoặc "✓" = cho điểm cả câu (sai đề). */
export function normalizePart3Key(value) {
  const text = normalizeWaiverCell(value);
  return text === '*' ? '*' : text;
}

/** Đáp án Phần III hợp lệ: "*" hoặc các giá trị số ngăn bởi "|" (1,5|1.50). */
export function isValidPart3Key(value) {
  const text = normalizeWaiverCell(value);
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

/**
 * Chuẩn hoá một ô tiêu đề câu về "1", "1a", ... (kể cả "Câu 1", "1.", "1a.", "1.1").
 * Trả null nếu ô không giống tiêu đề câu (cột phụ, ô trống...).
 */
export function questionId(value) {
  let s = stripDiacritics(value).trim();
  const dec = s.match(/^(\d+)\.(\d+)$/);
  if (dec) {
    const sub = Number(dec[2]);
    if (sub < 1 || sub > 5) return null;
    return `${Number(dec[1])}${'abcde'[sub - 1]}`;
  }
  s = s.replace(/^cau\s*/, '').replace(/\s+/g, '').replace(/\.$/, '');
  const m = s.match(/^(\d+)([a-e])?$/);
  if (!m) return null;
  return `${Number(m[1])}${m[2] || ''}`;
}

function questionNumber(value) {
  const id = questionId(value);
  if (id && !/[a-e]$/.test(id)) return Number(id);
  return Number(cell(value));
}

/** Nhận diện ô góc của bảng đáp án: "Đề\\câu"-kiểu ngang -> 'h', "Câu\\Mã đề"-kiểu dọc -> 'v'. */
export function canonicalCornerKind(value) {
  const key = alnumKey(value);
  if (key === 'decau' || key === 'caude') return 'h';
  if (key === 'caumade' || key === 'madecau') return 'v';
  const legacy = heading(value);
  if (legacy === 'de\\cau' || legacy === 'cau\\de') return 'h';
  if (legacy === 'cau\\made' || legacy === 'ma\\de\\cau') return 'v';
  return null;
}

const AUX_HEADERS = new Set(['stt', 'ghichu', 'mon', 'lop', 'diem', 'ten', 'tenbang', 'phongthi', 'khoi', 'lophoc', 'monhoc', 'lopthi']);
function isAuxHeader(value) {
  const key = alnumKey(value);
  return AUX_HEADERS.has(key) || key.startsWith('ghichu');
}

/** Thêm số 0 ở đầu mã đề khi Excel lưu mã dạng số (vd 111 -> 0111 nếu cần 4 chữ số). */
export function padExamCode(value, digits) {
  const code = cell(value);
  if (digits && /^\d+$/.test(code) && code.length < digits) return code.padStart(digits, '0');
  return code;
}

/**
 * Tìm mọi bảng đáp án trong các sheet: quét tối đa 8 hàng đầu, vài cột đầu,
 * chịu được hàng tiêu đề phía trên và cột STT ở trước bảng. Mỗi sheet lấy
 * bảng đầu tiên khớp; ma trận trả về đã cắt từ ô góc nên logic cũ dùng tiếp được.
 */
export function findKeyMatrices(sheets, wantKind = null) {
  const out = [];
  if (!Array.isArray(sheets)) return out;
  for (const rows of sheets) {
    if (!Array.isArray(rows)) continue;
    let found = null;
    const maxRow = Math.min(rows.length, 8);
    for (let r = 0; r < maxRow && !found; r += 1) {
      const row = Array.isArray(rows[r]) ? rows[r] : [];
      const maxCol = Math.min(row.length, 8);
      for (let c = 0; c < maxCol; c += 1) {
        const kind = canonicalCornerKind(row[c]);
        if (kind && (!wantKind || kind === wantKind)) {
          found = {
            kind,
            headerRow: r,
            cornerCol: c,
            rows: rows.slice(r).map((line) => (Array.isArray(line) ? line.slice(c) : [])),
          };
          break;
        }
      }
    }
    if (found) out.push(found);
  }
  return out;
}

/** File có chứa bảng dọc “Câu\Mã đề” (Limited) ở bất kỳ sheet/hàng đầu nào không? */
export function isCentralKeySheet(sheets) {
  return findKeyMatrices(sheets, 'v').length > 0;
}

export function importAnswerKeys(sheets, sections, opts = {}) {
  const matrices = findKeyMatrices(sheets);
  if (!matrices.length) throw new Error('Không tìm thấy bảng đáp án có tiêu đề “Đề\\câu” hoặc “Câu\\Mã đề”.');
  const { count: n1 } = sections.part1;
  const { count: n2, ideas } = sections.part2;
  const { count: n3 } = sections.part3;
  const keys = Object.create(null);
  const codes = [];
  const sameKey = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function add(rawCode, answers) {
    if (!answers.some((v) => cell(v))) return;
    const code = padExamCode(rawCode, opts.codeDigits);
    if (!/^\d{1,6}$/.test(code)) {
      throw new Error(`Mã đề “${code}” không hợp lệ hoặc bị trùng.`);
    }
    if (answers.slice(n1 + n2 + n3).some((v) => cell(v))) throw new Error(`Mã ${code} có câu ngoài loại phiếu đã chọn.`);
    const raw1 = Array.from({ length: n1 }, (_, i) => cleanPart1Key(answers[i]));
    const part2 = Array.from({ length: n2 }, (_, i) => normalizePart2Key(answers[n1 + i]));
    const raw3 = Array.from({ length: n3 }, (_, i) => normalizePart3Key(answers[n1 + n2 + i]));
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
    const candidate = {
      part1: raw1.map(normalizePart1Key),
      part2,
      part3: raw3.map(normalizePart3Key),
    };
    if (Object.hasOwn(keys, code)) {
      if (sameKey(keys[code], candidate)) return;
      throw new Error(`Mã đề “${code}” không hợp lệ hoặc bị trùng.`);
    }
    codes.push(code);
    keys[code] = candidate;
  }

  for (const matrix of matrices) {
    const [header, ...rows] = matrix.rows;
    if (!header) continue;
    if (matrix.kind === 'v') {
      const byQuestion = new Map();
      for (const row of rows) {
        if (!row.slice(1).some((v) => cell(v))) continue;
        const q = questionNumber(row[0]);
        if (!Number.isInteger(q) || q < 1 || q > n1 + n2 + n3 || byQuestion.has(q)) {
          throw new Error('Bảng dọc có số câu trùng hoặc không khớp loại phiếu.');
        }
        byQuestion.set(q, row);
      }
      for (let col = 1; col < header.length; col += 1) {
        if (isAuxHeader(header[col])) continue;
        add(header[col], Array.from({ length: n1 + n2 + n3 }, (_, q) => cell(byQuestion.get(q + 1)?.[col])));
      }
    } else {
      const startTF = header.findIndex((v) => questionId(v) === '1a');
      const end = header.reduce((last, v, i) => cell(v) ? i + 1 : last, 0);
      const startShort = startTF < 0 ? end : header.findIndex((v, i) => i > startTF && questionId(v) === '1');
      const indices = (from, to, label) => {
        const result = new Map();
        for (let i = from; i < to; i += 1) {
          const id = questionId(header[i]);
          if (!id) continue; // cột phụ/trống giữa bảng: bỏ qua, không lệch chỉ mục câu
          if (result.has(id)) throw new Error(`Tiêu đề ${label} không hợp lệ.`);
          result.set(id, i);
        }
        return result;
      };
      if (startShort < 0) throw new Error('Không thấy tiêu đề phần trả lời ngắn.');
      const p1 = indices(1, startTF < 0 ? end : startTF, 'phần I');
      const p2 = indices(startTF < 0 ? end : startTF, startShort, 'phần II');
      const p3 = indices(startShort, end, 'phần III');
      const a = Array.from({ length: n1 }, (_, i) => p1.get(String(i + 1)));
      const b = Array.from({ length: n2 }, (_, q) => Array.from({ length: ideas }, (_, i) => p2.get(`${q + 1}${'abcde'[i] || ''}`)));
      const c = Array.from({ length: n3 }, (_, i) => p3.get(String(i + 1)));
      const used = new Set([...a, ...b.flat(), ...c].filter((i) => i !== undefined));
      for (const row of rows) {
        if (!row.slice(1).some((v) => cell(v))) continue;
        // Chỉ chặn khi cột thừa thật sự là một câu nữa; cột phụ có chữ (Ghi chú...) thì bỏ qua.
        if (row.some((v, i) => i && !used.has(i) && cell(v) && questionId(header[i]))) {
          throw new Error(`Mã ${cell(row[0])} có câu ngoài loại phiếu đã chọn.`);
        }
        add(row[0], [
          ...a.map((i) => cell(row[i])),
          ...b.map((group) => group.map((i) => normalizePart2Key(row[i]) || '?').join('')),
          ...c.map((i) => cell(row[i])),
        ]);
      }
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
export function importCentralKeys(sheets, opts = {}) {
  const matrices = findKeyMatrices(sheets, 'v');
  if (!matrices.length) {
    throw new Error('Không tìm thấy bảng đáp án có tiêu đề “Câu\\Mã đề”. Hãy dùng đúng file mẫu chấm tập trung (cột mã đề nằm ngang).');
  }
  const codes = [];
  const keys = Object.create(null);
  const codeSections = Object.create(null);
  const [p1s, p1e] = CENTRAL_PART_RANGES.part1;
  const [p2s, p2e] = CENTRAL_PART_RANGES.part2;
  const [p3s, p3e] = CENTRAL_PART_RANGES.part3;

  for (const matrix of matrices) {
    const [header, ...rows] = matrix.rows;
    if (!header) continue;
    const byQuestion = new Map();
    for (const row of rows) {
      if (!row.slice(1).some((v) => cell(v))) continue;
      const q = questionNumber(row[0]);
      if (!Number.isInteger(q) || q < 1 || q > 56 || byQuestion.has(q)) {
        throw new Error(`Số câu “${cell(row[0])}” không hợp lệ, bị trùng hoặc ngoài phạm vi 1–56.`);
      }
      byQuestion.set(q, row);
    }

    for (let col = 1; col < header.length; col += 1) {
      if (isAuxHeader(header[col])) continue;
      const rawCode = cell(header[col]);
      if (!rawCode) continue;
      const code = padExamCode(rawCode, opts.codeDigits);
      if (!/^\d{1,6}$/.test(code)) throw new Error(`Mã đề “${code}” không hợp lệ (chỉ dùng chữ số).`);
      const val = (q) => cell(byQuestion.get(q)?.[col]);

      const part1 = [];
      for (let q = p1s; q <= p1e; q += 1) {
        const v = cleanPart1Key(val(q));
        if (!v) continue;
        if (!isValidPart1Key(v)) {
          throw new Error(`Mã ${code}, câu ${q}: đáp án “${val(q)}” không hợp lệ (chỉ nhận A–E).`);
        }
        part1[q - 1] = normalizePart1Key(v);
      }
      const part2 = [];
      for (let q = p2s; q <= p2e; q += 1) {
        const v = normalizePart2Key(val(q));
        if (!v) continue;
        if (!/^[ĐS*]{4}$/.test(v)) {
          throw new Error(`Mã ${code}, câu ${q}: đáp án “${val(q)}” không hợp lệ (cần 4 ký tự Đ/S).`);
        }
        part2[q - p2s] = v;
      }
      const part3 = [];
      for (let q = p3s; q <= p3e; q += 1) {
        const v = normalizePart3Key(val(q));
        if (!v) continue;
        if (!isValidPart3Key(v)) {
          throw new Error(`Mã ${code}, câu ${q}: đáp án “${val(q)}” không hợp lệ (nhận số, nhiều giá trị "1,5|1.50" hoặc "*" cho điểm cả câu).`);
        }
        part3[q - p3s] = v;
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
      const candidate = { part1: k1, part2: k2, part3: k3 };
      const candidateSections = { part1: k1.length, part2: k2.length, part3: k3.length };

      if (Object.hasOwn(keys, code)) {
        if (JSON.stringify(keys[code]) === JSON.stringify(candidate)
          && JSON.stringify(codeSections[code]) === JSON.stringify(candidateSections)) continue;
        throw new Error(`Mã đề “${code}” bị trùng.`);
      }
      codes.push(code);
      keys[code] = candidate;
      codeSections[code] = candidateSections;
    }
  }

  if (!codes.length) throw new Error('Không có mã đề nào chứa đáp án.');
  return { codes, keys, codeSections };
}
