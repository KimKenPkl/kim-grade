/**
 * Đọc tệp Excel .xlsx thuần trình duyệt — không thư viện, không gọi mạng.
 *
 * Kỹ thuật dùng:
 *   - ZIP: đọc theo central directory (không quét tuần tự), hỗ trợ store (0) và deflate (8)
 *     qua DecompressionStream('deflate-raw').
 *   - XML: DOMParser khi có (trình duyệt); kèm bộ đọc XML dự phòng nhỏ để chạy được cả
 *     trong Node khi kiểm thử.
 *   - Chuỗi: chia sẻ (sharedStrings.xml) và nội tuyến (inlineStr), gồm cả rich text.
 *   - Sheet: ưu tiên quan hệ trong xl/_rels/workbook.xml.rels, thiếu thì dùng
 *     xl/worksheets/sheet*.xml theo thứ tự.
 *   - Ô trống: dựa vào thuộc tính r="A1" để giữ đúng vị trí cột, không dồn ô.
 *   - Giới hạn an toàn kích thước để tránh tệp độc hại làm treo trình duyệt.
 *
 * Xuất: readXlsx(arrayBuffer) -> mảng các sheet, mỗi sheet là mảng dòng, mỗi dòng là
 * mảng chuỗi (ô rỗng = '').
 */

import { zipStore } from './zip.js';

// ---------------------------------------------------------------- giới hạn an toàn

const MAX_ENTRIES = 4096;
const MAX_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MB cho một mục sau khi giải nén
const MAX_TOTAL_BYTES = 256 * 1024 * 1024; // 256 MB tổng sau khi giải nén
const MAX_SHEETS = 200;
const MAX_ROWS = 200000;
const MAX_COLS = 16384; // giới hạn cột của Excel
const MAX_CELLS = 4000000;

const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const DECODER = new TextDecoder('utf-8');

// ---------------------------------------------------------------- ZIP

function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new Error('readXlsx cần ArrayBuffer, Uint8Array hoặc Blob');
}

/**
 * Quét central directory một lần, trả về Map tên mục -> thông tin mục.
 * @param {Uint8Array} bytes
 * @returns {Map<string, {name:string, method:number, flags:number, compSize:number, uncompSize:number, localOffset:number}>}
 */
function readCentralDirectory(bytes) {
  if (bytes.length < 22) throw new Error('Tệp quá nhỏ để là XLSX hợp lệ');
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error('Đây là tệp .xls (Excel cũ) — hãy mở bằng Excel và lưu lại thành .xlsx');
  }
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('Đây không phải tệp XLSX (thiếu chữ ký ZIP "PK")');
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const min = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= min; i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Tệp XLSX hỏng: không tìm thấy vùng cuối ZIP');

  const total = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);

  if (total === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new Error('Tệp XLSX dùng định dạng ZIP64 — chưa được hỗ trợ');
  }
  if (total === 0) throw new Error('Tệp XLSX rỗng (không có mục nào)');
  if (total > MAX_ENTRIES) throw new Error(`Tệp XLSX có quá nhiều mục (${total})`);
  if (cdOffset + cdSize > bytes.length) throw new Error('Tệp XLSX hỏng: central directory vượt quá kích thước tệp');

  const map = new Map();
  let p = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (p + 46 > bytes.length) throw new Error('Tệp XLSX hỏng: central directory bị cắt');
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Tệp XLSX hỏng: mục central directory sai chữ ký');
    const method = dv.getUint16(p + 10, true);
    const flags = dv.getUint16(p + 8, true);
    const compSize = dv.getUint32(p + 20, true);
    const uncompSize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);

    const nameStart = p + 46;
    if (nameStart + nameLen > bytes.length) throw new Error('Tệp XLSX hỏng: tên mục bị cắt');
    const name = DECODER.decode(bytes.subarray(nameStart, nameStart + nameLen));
    map.set(name, { name, method, flags, compSize, uncompSize, localOffset });

    p = nameStart + nameLen + extraLen + commentLen;
  }
  return map;
}

async function inflateRaw(raw) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Trình duyệt không hỗ trợ giải nén deflate-raw (cần DecompressionStream)');
  }
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Lấy dữ liệu thô của một mục, giải nén nếu cần.
 * @param {Uint8Array} bytes
 * @param {{name:string, method:number, compSize:number, uncompSize:number, localOffset:number}} meta
 * @param {{total:number}} budget
 * @returns {Promise<Uint8Array|null>}
 */
async function readEntry(bytes, meta, budget) {
  if (!meta) return null;
  if (meta.uncompSize > MAX_ENTRY_BYTES) {
    throw new Error(`Mục "${meta.name}" quá lớn (${meta.uncompSize} byte)`);
  }
  budget.total += meta.uncompSize;
  if (budget.total > MAX_TOTAL_BYTES) {
    throw new Error('Tệp XLSX quá lớn sau khi giải nén');
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lo = meta.localOffset;
  if (lo + 30 > bytes.length || dv.getUint32(lo, true) !== 0x04034b50) {
    throw new Error(`Tệp XLSX hỏng: header mục "${meta.name}"`);
  }
  const nameLen = dv.getUint16(lo + 26, true);
  const extraLen = dv.getUint16(lo + 28, true);
  const start = lo + 30 + nameLen + extraLen;
  const end = start + meta.compSize;
  if (end > bytes.length) throw new Error(`Tệp XLSX hỏng: dữ liệu mục "${meta.name}" vượt quá tệp`);

  const raw = bytes.subarray(start, end);
  if (meta.method === 0) return raw;
  if (meta.method === 8) {
    const out = await inflateRaw(raw);
    if (out.length > MAX_ENTRY_BYTES) throw new Error(`Mục "${meta.name}" giải nén quá lớn`);
    return out;
  }
  throw new Error(`Mục "${meta.name}" dùng kiểu nén không hỗ trợ (${meta.method})`);
}

async function readEntryText(bytes, meta, budget) {
  const data = await readEntry(bytes, meta, budget);
  return data ? DECODER.decode(data) : '';
}

// ---------------------------------------------------------------- XML (DOMParser + dự phòng)

function parseXml(text) {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const errs = doc.getElementsByTagName('parsererror');
    if (errs && errs.length) {
      const msg = String(errs[0].textContent || '').trim().split('\n')[0];
      throw new Error('XML trong tệp XLSX không hợp lệ' + (msg ? `: ${msg}` : ''));
    }
    return doc;
  }
  return miniParse(text);
}

function miniElement(local, prefix, attributes) {
  const el = {
    nodeType: 1,
    localName: local,
    prefix,
    nodeName: prefix ? `${prefix}:${local}` : local,
    attributes,
    childNodes: [],
    parentNode: null,
    get textContent() {
      let out = '';
      for (const c of el.childNodes) out += c.nodeType === 3 ? c.text : c.textContent;
      return out;
    },
    getAttribute(name) {
      const a = attributes.find((x) => x.name === name);
      return a ? a.value : null;
    },
    getAttributeNS(_ns, lname) {
      const a = attributes.find((x) => x.local === lname && (x.prefix === 'r' || x.prefix === null));
      return a ? a.value : null;
    },
    getElementsByTagName(name) {
      const out = [];
      const walk = (node) => {
        for (const c of node.childNodes) {
          if (c.nodeType !== 1) continue;
          if (name === '*' || c.localName === name || c.nodeName === name) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  return el;
}

function decodeXmlEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(?:#x([0-9a-fA-F]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/g, (m, hex, dec, name) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (dec) return String.fromCodePoint(parseInt(dec, 10));
    switch (name) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        return m;
    }
  });
}

function parseAttrs(src) {
  const out = [];
  const re = /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(src))) {
    const name = m[1];
    const colon = name.indexOf(':');
    out.push({
      name,
      prefix: colon < 0 ? null : name.slice(0, colon),
      local: colon < 0 ? name : name.slice(colon + 1),
      value: decodeXmlEntities(m[2] !== undefined ? m[2] : m[3]),
    });
  }
  return out;
}

function findTagEnd(src, start) {
  let quote = 0;
  for (let i = start + 1; i < src.length; i += 1) {
    const c = src[i];
    if (quote) {
      if (c === quote) quote = 0;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      continue;
    }
    if (c === '>') return i;
  }
  return -1;
}

function skipDeclaration(src, start) {
  let depth = 0;
  for (let i = start + 2; i < src.length; i += 1) {
    const c = src[i];
    if (c === '[') depth += 1;
    else if (c === ']') depth -= 1;
    else if (c === '>' && depth <= 0) return i + 1;
  }
  return src.length;
}

/** Bộ đọc XML tối giản, chỉ đủ dùng cho XLSX (khi môi trường không có DOMParser). */
function miniParse(src) {
  const root = miniElement('#document', null, []);
  const stack = [root];
  let i = 0;

  const pushText = (text, decode = true) => {
    if (!text) return;
    stack[stack.length - 1].childNodes.push({ nodeType: 3, text: decode ? decodeXmlEntities(text) : text });
  };

  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      pushText(src.slice(i));
      break;
    }
    if (lt > i) pushText(src.slice(i, lt));

    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4);
      i = e < 0 ? src.length : e + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      pushText(src.slice(lt + 9, e < 0 ? src.length : e), false);
      i = e < 0 ? src.length : e + 3;
      continue;
    }
    if (src.startsWith('<?', lt)) {
      const e = src.indexOf('?>', lt + 2);
      i = e < 0 ? src.length : e + 2;
      continue;
    }
    if (src.startsWith('<!', lt)) {
      i = skipDeclaration(src, lt);
      continue;
    }
    if (src.startsWith('</', lt)) {
      const e = src.indexOf('>', lt);
      if (e < 0) break;
      const name = src.slice(lt + 2, e).trim();
      for (let k = stack.length - 1; k > 0; k -= 1) {
        if (stack[k].nodeName === name || stack[k].localName === name) {
          stack.length = k;
          break;
        }
      }
      i = e + 1;
      continue;
    }

    const end = findTagEnd(src, lt);
    if (end < 0) break;
    const inner = src.slice(lt + 1, end);
    const selfClose = inner.endsWith('/');
    const body = selfClose ? inner.slice(0, -1) : inner;
    const sp = body.search(/[\s/]/);
    const rawName = sp < 0 ? body : body.slice(0, sp);
    const colon = rawName.indexOf(':');
    const el = miniElement(
      colon < 0 ? rawName : rawName.slice(colon + 1),
      colon < 0 ? null : rawName.slice(0, colon),
      parseAttrs(sp < 0 ? '' : body.slice(sp))
    );
    const parent = stack[stack.length - 1];
    el.parentNode = parent;
    parent.childNodes.push(el);
    if (!selfClose) stack.push(el);
    i = end + 1;
  }

  return root.childNodes.find((c) => c.nodeType === 1) || root;
}

// ---------------------------------------------------------------- đường dẫn gói

function dirName(p) {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

function baseName(p) {
  const i = p.lastIndexOf('/');
  return i < 0 ? p : p.slice(i + 1);
}

function resolvePath(baseDir, target) {
  const t = String(target || '');
  const combined = t.startsWith('/') ? t.slice(1) : baseDir ? `${baseDir}/${t}` : t;
  const out = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

function relId(el) {
  const v = el.getAttributeNS ? el.getAttributeNS(REL_NS, 'id') : null;
  return v || el.getAttribute('r:id') || '';
}

// ---------------------------------------------------------------- nội dung XLSX

async function findWorkbookPath(bytes, entries, budget) {
  const rootRels = entries.get('_rels/.rels');
  if (rootRels) {
    const doc = parseXml(await readEntryText(bytes, rootRels, budget));
    for (const rel of doc.getElementsByTagName('Relationship')) {
      const type = rel.getAttribute('Type') || '';
      if (!type.endsWith('/officeDocument')) continue;
      const path = resolvePath('', rel.getAttribute('Target'));
      if (entries.has(path)) return path;
    }
  }
  if (entries.has('xl/workbook.xml')) return 'xl/workbook.xml';
  for (const name of entries.keys()) {
    if (/^xl\/workbook\.xml$/i.test(name)) return name;
  }
  throw new Error('Không tìm thấy workbook.xml trong tệp XLSX');
}

function worksheetPaths(entries) {
  const out = [];
  for (const name of entries.keys()) {
    if (name.includes('/_rels/')) continue;
    if (/^xl\/worksheets\/[^/]+\.xml$/i.test(name)) out.push(name);
  }
  const num = (s) => Number((s.match(/(\d+)\.xml$/i) || [])[1] || 0);
  out.sort((a, b) => num(a) - num(b) || (a < b ? -1 : a > b ? 1 : 0));
  return out;
}

async function planSheets(bytes, entries, budget) {
  const wbPath = await findWorkbookPath(bytes, entries, budget);
  const wb = parseXml(await readEntryText(bytes, entries.get(wbPath), budget));

  const dir = dirName(wbPath);
  const relPath = dir ? `${dir}/_rels/${baseName(wbPath)}.rels` : `_rels/${baseName(wbPath)}.rels`;
  const relMap = new Map();
  const relMeta = entries.get(relPath);
  if (relMeta) {
    const rels = parseXml(await readEntryText(bytes, relMeta, budget));
    for (const rel of rels.getElementsByTagName('Relationship')) {
      const id = rel.getAttribute('Id') || '';
      const type = rel.getAttribute('Type') || '';
      const target = rel.getAttribute('Target') || '';
      const mode = rel.getAttribute('TargetMode') || '';
      if (!id || !target || mode === 'External') continue;
      if (type && !/worksheet$/i.test(type)) continue; // bỏ chartsheet/dialogsheet
      relMap.set(id, resolvePath(dir, target));
    }
  }

  const planned = [];
  for (const sheet of wb.getElementsByTagName('sheet')) {
    const rid = relId(sheet);
    const path = rid ? relMap.get(rid) : null;
    if (path && entries.has(path)) {
      planned.push({ name: sheet.getAttribute('name') || `Sheet${planned.length + 1}`, path });
    }
  }

  if (!planned.length) {
    for (const path of worksheetPaths(entries)) planned.push({ name: baseName(path).replace(/\.xml$/i, ''), path });
  }
  return planned;
}

async function loadSharedStrings(bytes, entries, budget) {
  const meta = entries.get('xl/sharedStrings.xml');
  if (!meta) return [];
  const doc = parseXml(await readEntryText(bytes, meta, budget));
  const out = [];
  for (const si of doc.getElementsByTagName('si')) out.push(runsText(si));
  return out;
}

/** Nối các đoạn text của một ô/chuỗi, bỏ qua chú giải phiên âm (<rPh>). */
function runsText(container) {
  const ts = container.getElementsByTagName('t');
  let out = '';
  for (let i = 0; i < ts.length; i += 1) {
    const t = ts[i];
    if (insidePhonetic(t, container)) continue;
    out += t.textContent || '';
  }
  return out;
}

function insidePhonetic(node, stop) {
  let p = node.parentNode;
  while (p && p !== stop) {
    const nm = p.localName || p.nodeName || '';
    if (nm === 'rPh' || nm.endsWith(':rPh')) return true;
    p = p.parentNode;
  }
  return false;
}

function firstByTag(node, tag) {
  const list = node.getElementsByTagName(tag);
  return list && list.length ? list[0] : null;
}

function colRowFromRef(ref) {
  let col = 0;
  let i = 0;
  for (; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i);
    let d = -1;
    if (code >= 65 && code <= 90) d = code - 64;
    else if (code >= 97 && code <= 122) d = code - 96;
    else break;
    col = col * 26 + d;
  }
  const row = parseInt(ref.slice(i), 10);
  if (!col || !Number.isFinite(row)) return { col: -1, row: -1 };
  return { col: col - 1, row: row - 1 };
}

function cellText(cell, shared) {
  const t = cell.getAttribute('t') || '';

  if (t === 's') {
    const v = firstByTag(cell, 'v');
    if (!v) return '';
    const idx = parseInt(v.textContent, 10);
    return Number.isFinite(idx) && shared[idx] !== undefined ? shared[idx] : '';
  }
  if (t === 'inlineStr') {
    const is = firstByTag(cell, 'is');
    return is ? runsText(is) : '';
  }

  const v = firstByTag(cell, 'v');
  const text = v ? v.textContent : null;
  if (t === 'b') return text === '1' ? 'TRUE' : text === '0' ? 'FALSE' : text || '';
  if (t === 'e' || t === 'str' || t === 'd' || t === 'n') return text == null ? '' : text;
  return text == null ? '' : text; // mặc định: số
}

function colLettersToIndex(letters) {
  let col = 0;
  for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64);
  return col - 1;
}

/** Đọc các vùng ô hợp nhất (<mergeCell ref="B1:E1"/>); Excel chỉ lưu giá trị ở ô trên-trái. */
function parseMergeRanges(doc) {
  const ranges = [];
  const cells = doc.getElementsByTagName('mergeCell');
  for (let i = 0; i < cells.length; i += 1) {
    const ref = String(cells[i].getAttribute('ref') || '').trim().toUpperCase();
    const m = ref.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/);
    if (!m) continue;
    const r0 = Number(m[2]) - 1;
    const c0 = colLettersToIndex(m[1]);
    const r1 = m[4] ? Number(m[4]) - 1 : r0;
    const c1 = m[3] ? colLettersToIndex(m[3]) : c0;
    if (r0 < 0 || c0 < 0 || r1 < r0 || c1 < c0) continue;
    if (r1 >= MAX_ROWS || c1 >= MAX_COLS) throw new Error('Vùng ô hợp nhất vượt quá giới hạn đọc Excel.');
    ranges.push({ r0, c0, r1, c1 });
  }
  return ranges;
}

/**
 * Chuyển một sheet XML thành mảng dòng × cột, giữ đúng vị trí ô trống.
 * @param {string} xml
 * @param {Array<string>} shared
 * @returns {Array<Array<string>>}
 */
function sheetRows(xml, shared) {
  const doc = parseXml(xml);
  const rows = [];
  let maxCol = -1;
  let autoRow = -1;

  for (const rowEl of doc.getElementsByTagName('row')) {
    const rAttr = rowEl.getAttribute('r');
    let rIdx = rAttr ? parseInt(rAttr, 10) - 1 : autoRow + 1;
    if (!Number.isFinite(rIdx) || rIdx < 0) rIdx = autoRow + 1;
    if (rIdx >= MAX_ROWS) throw new Error(`Sheet vượt quá ${MAX_ROWS} dòng`);
    autoRow = rIdx;

    const cells = [];
    let autoCol = -1;
    for (const cell of rowEl.getElementsByTagName('c')) {
      const ref = cell.getAttribute('r');
      let cIdx = -1;
      if (ref) {
        const rc = colRowFromRef(ref);
        if (rc.col >= 0) cIdx = rc.col;
      }
      if (cIdx < 0) cIdx = autoCol + 1;
      if (cIdx >= MAX_COLS) throw new Error(`Sheet vượt quá ${MAX_COLS} cột`);
      while (cells.length < cIdx) cells.push(''); // giữ ô trống giữa hai ô có dữ liệu
      cells.push(cellText(cell, shared));
      autoCol = cIdx;
      if (cIdx > maxCol) maxCol = cIdx;
    }

    while (rows.length < rIdx) rows.push(null);
    rows[rIdx] = cells;
    if (rows.length > MAX_ROWS) throw new Error(`Sheet vượt quá ${MAX_ROWS} dòng`);
  }

  if (maxCol < 0) return []; // sheet trống
  const width = maxCol + 1;
  if (rows.length * width > MAX_CELLS) {
    throw new Error(`Sheet quá lớn (${rows.length} × ${width} ô)`);
  }

  const grid = [];
  for (let r = 0; r < rows.length; r += 1) {
    const src = rows[r] || [];
    const line = new Array(width);
    for (let c = 0; c < width; c += 1) line[c] = src[c] !== undefined ? src[c] : '';
    grid.push(line);
  }

  // Ô hợp nhất: chép giá trị ô trên-trái xuống toàn bộ vùng (kể cả phần vượt maxCol hiện có).
  const merges = parseMergeRanges(doc);
  if (merges.length) {
    let needRows = grid.length;
    let needCols = width;
    for (const rg of merges) {
      needRows = Math.max(needRows, rg.r1 + 1);
      needCols = Math.max(needCols, rg.c1 + 1);
    }
    while (grid.length < needRows) grid.push(new Array(needCols).fill(''));
    for (const line of grid) {
      if (line.length < needCols) line.length = needCols;
      for (let c = 0; c < needCols; c += 1) if (line[c] === undefined) line[c] = '';
    }
    for (const rg of merges) {
      const value = grid[rg.r0][rg.c0];
      if (!value) continue;
      for (let r = rg.r0; r <= rg.r1; r += 1) {
        for (let c = rg.c0; c <= rg.c1; c += 1) grid[r][c] = value;
      }
    }
  }

  // Bỏ dòng trống ở cuối (nhưng vẫn giữ ô trống bên trong).
  while (grid.length && grid[grid.length - 1].every((v) => v === '')) grid.pop();

  // Bỏ cột trống ở cuối.
  let w = width;
  while (w > 0 && grid.every((line) => line[w - 1] === '')) w -= 1;
  if (w < width) for (const line of grid) line.length = w;

  return grid;
}

/**
 * Đọc tệp Excel .xlsx.
 * @param {ArrayBuffer|Uint8Array|Blob} arrayBuffer
 * @returns {Promise<Array<Array<Array<string>>>>} mảng sheet, mỗi sheet là mảng dòng chuỗi
 */
export async function readXlsx(arrayBuffer) {
  let bytes;
  if (arrayBuffer && typeof arrayBuffer.arrayBuffer === 'function') {
    bytes = new Uint8Array(await arrayBuffer.arrayBuffer());
  } else {
    bytes = toBytes(arrayBuffer);
  }

  const entries = readCentralDirectory(bytes);
  const budget = { total: 0 };

  const planned = await planSheets(bytes, entries, budget);
  if (planned.length > MAX_SHEETS) throw new Error(`Tệp có quá nhiều sheet (${planned.length})`);

  const shared = await loadSharedStrings(bytes, entries, budget);

  const sheets = [];
  for (const item of planned) {
    const meta = entries.get(item.path);
    if (!meta) continue;
    const xml = DECODER.decode(await readEntry(bytes, meta, budget));
    sheets.push(sheetRows(xml, shared));
  }
  return sheets;
}

// ---------------------------------------------------------------- ghi XLSX

const ENCODER = new TextEncoder();

function xmlText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetters(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sheetName(raw, i) {
  const clean = String(raw || '')
    .replace(/[\\/?*[\]:]/g, ' ')
    .trim()
    .slice(0, 31);
  return clean || `Sheet${i + 1}`;
}

function cellXml(value, ref) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    return `<c r="${ref}"><v>${value}</v></c>`;
  }
  if (typeof value === 'boolean') return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
  const text = String(value);
  if (text === '') return '';
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlText(text)}</t></is></c>`;
}

function worksheetXml(rows) {
  let out = '';
  for (let r = 0; r < rows.length; r += 1) {
    const row = rows[r] || [];
    let cells = '';
    for (let c = 0; c < row.length; c += 1) {
      cells += cellXml(row[c], `${colLetters(c)}${r + 1}`);
    }
    if (cells) out += `<row r="${r + 1}">${cells}</row>`;
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${out}</sheetData></worksheet>`;
}

/**
 * Tạo tệp Excel .xlsx thuần trình duyệt (inline string + số), không thư viện ngoài.
 * @param {Array<{name?:string, rows:Array<Array<string|number|null>>}>|Array<Array<Array<string|number|null>>>} sheets
 * @returns {Uint8Array}
 */
export function writeXlsx(sheets) {
  const list = (Array.isArray(sheets) ? sheets : [sheets]).map((s, i) => {
    const bare = Array.isArray(s);
    const name = sheetName(bare ? `Sheet${i + 1}` : s?.name, i);
    return { name, rows: bare ? s : s?.rows || [] };
  });
  if (!list.length) list.push({ name: 'Sheet1', rows: [] });

  const usedNames = new Set();
  for (const s of list) {
    let name = s.name;
    let n = 2;
    while (usedNames.has(name.toLowerCase())) name = `${s.name.slice(0, 28)} (${n++})`;
    usedNames.add(name.toLowerCase());
    s.name = name;
  }

  const files = [];
  const add = (name, text) => files.push({ name, data: ENCODER.encode(text) });

  add(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      list.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '</Types>'
  );
  add(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>'
  );
  add(
    'xl/workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' +
      list.map((s, i) => `<sheet name="${xmlText(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
      '</sheets></workbook>'
  );
  add(
    'xl/_rels/workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      list.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      '</Relationships>'
  );
  list.forEach((s, i) => add(`xl/worksheets/sheet${i + 1}.xml`, worksheetXml(s.rows)));

  return zipStore(files);
}

/** Tên tệp .xlsx an toàn cho Windows (không đổi đuôi). */
export function xlsxFileName(base) {
  return `${String(base ?? '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'bang-tinh'}.xlsx`;
}
