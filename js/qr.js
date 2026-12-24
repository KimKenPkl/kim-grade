import qrcode from './vendor/qrcode.js';
import jsQR from './vendor/jsQR.js';
import { normalizeNum } from './grader.js';

const PREFIX = 'KG1:';
const PARTS = ['part1', 'part2', 'part3'];
const LIMITS = [120, 16, 12];
export const ANSWER_TEXT_PREFIX = 'KGKEY1:';
export const MAX_ANSWER_TEXT = 65536;
qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];

const UNSUPPORTED_QR = 'Đây không phải mã QR KIM Grade hoặc TNMaker được hỗ trợ.';

function trimBlankTail(list) {
  let end = list.length;
  while (end > 0 && !list[end - 1]) end -= 1;
  return list.slice(0, end);
}

function parseKg1Qr(text) {
  if (text.length > 2300) throw new Error(UNSUPPORTED_QR);
  let p;
  try { p = JSON.parse(text.slice(PREFIX.length)); }
  catch { throw new Error('Dữ liệu trong mã QR bị lỗi.'); }
  return validatePayload(p);
}

function validatePayload(p) {
  if (!p || !['key', 'submission'].includes(p.type) ||
      typeof p.code !== 'string' || !/^\d{1,4}$/.test(p.code) ||
      (p.type === 'submission' && (typeof p.sbd !== 'string' || !/^\d{1,8}$/.test(p.sbd)))) {
    throw new Error('Mã QR thiếu loại dữ liệu, mã đề hoặc số báo danh hợp lệ.');
  }
  const answers = {};
  for (const [i, part] of PARTS.entries()) {
    const rows = p.answers?.[part];
    if (!Array.isArray(rows) || rows.length > LIMITS[i]) throw new Error('Số câu trong mã QR không hợp lệ.');
    answers[part] = rows.map((value) => {
      if (i === 1 && p.type === 'submission') {
        if (Array.isArray(value) && value.length <= 4 && value.every((x) => ['', 'Đ', 'S'].includes(x))) return value;
      } else if (typeof value === 'string' && value.length <= (i === 0 ? 240 : 32)) {
        if (!value) return value;
        if (i === 0 && (p.type === 'key' ? /^(?:\*|[A-E](?:\|[A-E]){0,4})$/ : /^[A-E]{1,5}$/).test(value)) return value;
        if (i === 1 && /^[ĐS*-]{1,4}$/.test(value)) return value;
        if (i === 2 && (p.type === 'key' ? value === '*' || value.split('|').every((x) => Number.isFinite(normalizeNum(x))) : Number.isFinite(normalizeNum(value)))) return value;
      }
      throw new Error('Có đáp án không hợp lệ trong mã QR.');
    });
  }
  if (p.type === 'key' && !PARTS.some((part) => answers[part].some(Boolean))) throw new Error('Mã QR đáp án đang trống.');
  return { type: p.type, code: p.code, ...(p.type === 'submission' ? { sbd: p.sbd } : {}), answers };
}

/** Plain-text sharing format, separate from QR size limits. */
export function encodeAnswerText(entries) {
  const rows = entries.map(({ code, answers }) => [code, ...PARTS.map((part) => {
    const values = Array.from(answers[part] || [], (value) => String(value ?? '').trim());
    return trimBlankTail(values);
  })]);
  const text = ANSWER_TEXT_PREFIX + JSON.stringify(rows);
  parseAnswerText(text);
  return text;
}

export function parseAnswerText(text) {
  if (typeof text !== 'string' || text.length > MAX_ANSWER_TEXT) throw new Error('Chuỗi đáp án quá dài.');
  const value = text.trim();
  if (!value.startsWith(ANSWER_TEXT_PREFIX)) throw new Error('Hãy dán đầy đủ chuỗi bắt đầu bằng KGKEY1:.');
  let rows;
  try { rows = JSON.parse(value.slice(ANSWER_TEXT_PREFIX.length)); }
  catch { throw new Error('Chuỗi đáp án bị lỗi hoặc chưa được chép đầy đủ.'); }
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) throw new Error('Mỗi chuỗi cần có từ 1 đến 200 mã đề.');
  const seen = new Set();
  return rows.map((row) => {
    if (!Array.isArray(row) || row.length !== 4) throw new Error('Cấu trúc chuỗi đáp án không hợp lệ.');
    const [code, part1, part2, part3] = row;
    let clean;
    try { clean = validatePayload({ type: 'key', code, answers: { part1, part2, part3 } }); }
    catch { throw new Error('Chuỗi có mã đề, số câu hoặc đáp án không hợp lệ.'); }
    if (seen.has(code)) throw new Error(`Mã đề ${code} bị lặp trong chuỗi.`);
    seen.add(code);
    return { code, answers: clean.answers };
  });
}

/** Đọc chuỗi đáp án ba phần của YoungMix 2025 (6) hoặc TNMaker 2025 (7). */
function parseTnmakerCode(raw, code, type) {
  if (typeof raw !== 'string' || raw.length > 900) {
    throw new Error(`Chuỗi đáp án của mã ${code} trong QR TNMaker không hợp lệ.`);
  }
  const chunks = raw.split('#');
  if (chunks.length > 3) throw new Error(`Chuỗi đáp án của mã ${code} trong QR TNMaker có quá nhiều phần.`);
  let p2Raw = null;
  let p3Raw = null;
  if (chunks.length === 3) {
    [, p2Raw, p3Raw] = chunks;
  } else if (chunks.length === 2) {
    const seg = chunks[1];
    const upper = seg.toUpperCase().replaceAll('Đ', 'D');
    const isTrueFalse = type === 7
      ? /^[DS?]{4}(?:_[DS?]{4})*$/.test(upper.trim())
      : /^[DS_\s]+$/.test(upper) && /[DS]/.test(upper);
    if (isTrueFalse) p2Raw = seg;
    else p3Raw = seg;
  }
  // Phần I: mỗi ký tự A–E là một câu, "?" là câu bỏ trống.
  const part1 = trimBlankTail([...chunks[0].trim()].map((ch) => {
    if (ch === '?') return '';
    const upper = ch.toUpperCase();
    if (upper >= 'A' && upper <= 'E') return upper;
    throw new Error(`Mã ${code}: Phần I trong QR TNMaker có ký tự không hợp lệ.`);
  }));
  // Phần II: mỗi câu tối đa 4 ý Đ/S, các câu cách nhau bằng "_".
  // TNMaker ghi "Đ" (U+0110); KIM Grade cũng lưu "Đ" nên chuẩn hoá về đúng ký tự này.
  const part2 = [];
  if (p2Raw !== null) {
    for (const group of p2Raw.split('_')) {
      const token = group.trim().toUpperCase().replaceAll('Đ', 'D');
      if (!token && type !== 7) continue;
      if (type === 7 && /^[DS?]{4}$/.test(token)) {
        part2.push(token.replaceAll('D', 'Đ').replaceAll('?', '-').replace(/-+$/, ''));
        continue;
      }
      if (type === 7) throw new Error(`Mã ${code}: Phần II cần đúng 4 vị trí Đ/S hoặc ? mỗi câu.`);
      if (!/^[DS]{1,4}$/.test(token)) {
        throw new Error(`Mã ${code}: Phần II trong QR TNMaker phải gồm Đ/S, tối đa 4 ý mỗi câu.`);
      }
      part2.push(token.replaceAll('D', 'Đ'));
    }
  }
  // Phần III: các đáp số cách nhau bằng "_", dấu chấm thập phân của TNMaker đổi thành phẩy.
  const part3 = [];
  if (p3Raw !== null) {
    for (const group of p3Raw.split('_')) {
      const token = group.trim().replace(/^["'\s]+|["'\s]+$/g, '').replace(/\?+$/g, '').replace(/\s+/g, '');
      if (!token) { part3.push(''); continue; }
      if (!Number.isFinite(normalizeNum(token))) {
        throw new Error(`Mã ${code}: Phần III trong QR TNMaker có đáp án không phải số.`);
      }
      part3.push(token.replace('.', ','));
    }
  }
  return { part1, part2: trimBlankTail(part2), part3: trimBlankTail(part3) };
}

/**
 * QR đáp án từ qr-code.tnmaker.net (YoungMix 2025 type 6, TNMaker 2025 type 7):
 * {"success":true,"type":6,"101":"BCAD?C#ĐĐSĐ_SĐĐĐ#485_1.02", ...}
 * Mỗi QR chứa tối đa 9 mã đề; trả về { type: 'keys', source: 'tnmaker', keys }.
 */
export function parseTnmakerQr(text) {
  if (text.length > 6000) throw new Error(UNSUPPORTED_QR);
  let p;
  try { p = JSON.parse(text); }
  catch { throw new Error(UNSUPPORTED_QR); }
  if (!p || typeof p !== 'object' || Array.isArray(p) || p.success !== true || ![6, 7].includes(p.type)) {
    throw new Error(UNSUPPORTED_QR);
  }
  const keys = {};
  let filled = 0;
  for (const [code, raw] of Object.entries(p)) {
    if (code === 'success' || code === 'type') continue;
    if (!/^\d{1,4}$/.test(code)) {
      throw new Error(`Mã đề "${code}" trong QR TNMaker không hợp lệ (chỉ nhận 1–4 chữ số).`);
    }
    const answers = parseTnmakerCode(raw, code, p.type);
    if (!PARTS.some((part) => answers[part].some(Boolean))) continue;
    keys[code] = answers;
    filled += 1;
  }
  if (!filled) throw new Error('Mã QR đáp án TNMaker đang trống.');
  return { type: 'keys', source: 'tnmaker', keys };
}

export function parseQr(text) {
  if (typeof text !== 'string' || !text) throw new Error(UNSUPPORTED_QR);
  return text.startsWith(PREFIX) ? parseKg1Qr(text) : parseTnmakerQr(text);
}

export function qrMatrix(payload) {
  const text = PREFIX + JSON.stringify(payload);
  const clean = parseQr(text);
  const qr = qrcode(0, 'M');
  qr.addData(PREFIX + JSON.stringify(clean), 'Byte');
  try { qr.make(); } catch { throw new Error('Dữ liệu quá dài để tạo một mã QR.'); }
  return qr;
}

export function qrImage(payload) {
  const qr = qrMatrix(payload);
  const size = (qr.getModuleCount() + 8) * 6;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000';
  for (let y = 0; y < qr.getModuleCount(); y++) {
    for (let x = 0; x < qr.getModuleCount(); x++) {
      if (qr.isDark(y, x)) ctx.fillRect((x + 4) * 6, (y + 4) * 6, 6, 6);
    }
  }
  return canvas.toDataURL('image/png');
}

export function readQrPixels({ data, width, height }) {
  const hit = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
  return hit ? parseQr(hit.data) : null;
}

let frameCanvas = null;
let frameCtx = null;

/**
 * Đọc QR từ một khung hình/video/ảnh.
 * @param {CanvasImageSource & {videoWidth?:number, naturalWidth?:number, width?:number}} source
 * @param {{maxSide?:number}} [opts] cạnh dài tối đa đưa vào jsQR (mặc định 1600).
 */
export function readQrFrame(source, opts = {}) {
  const w = source.videoWidth || source.naturalWidth || source.width;
  const h = source.videoHeight || source.naturalHeight || source.height;
  if (!w || !h) return null;
  const maxSide = opts.maxSide ?? 1600;
  const scale = Math.min(1, maxSide / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  if (!frameCanvas) {
    frameCanvas = document.createElement('canvas');
    frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (frameCanvas.width !== cw || frameCanvas.height !== ch) {
    frameCanvas.width = cw;
    frameCanvas.height = ch;
  }
  const ctx = frameCtx;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(source, 0, 0, cw, ch);
  return readQrPixels(ctx.getImageData(0, 0, cw, ch));
}
