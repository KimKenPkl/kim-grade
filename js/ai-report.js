/**
 * KIM Grade — phân tích kết quả kiểm tra và dựng lời nhắc đánh giá cho Muse AI.
 * Hàm thuần, không phụ thuộc DOM: chạy được trong Node để kiểm thử.
 */

import { round, sectionsForCode, subjectOfCode } from './grader.js';

const pct = (rate) => round((Number(rate) || 0) * 100, 1);
const text = (value) => String(value ?? '').trim();

function sdOf(values, mean) {
  if (values.length < 2) return 0;
  return Math.sqrt(values.reduce((acc, value) => acc + (value - mean) ** 2, 0) / (values.length - 1));
}

function medianOf(sorted) {
  const n = sorted.length;
  if (!n) return 0;
  return n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

/**
 * Tổng hợp kết quả một kỳ thi (hoặc phần đã lọc) thành dữ liệu gọn để đưa cho AI.
 *
 * Trả về:
 *  - payload   : dữ liệu đã ẩn danh (trừ khi includeNames = true) để gửi cho AI.
 *  - directory : bảng đối chiếu mã HS ↔ họ tên/SBD — CHỈ giữ trên máy, không gửi đi.
 *  - warnings  : cảnh báo về cỡ mẫu/dữ liệu để giáo viên thấy trong giao diện.
 *  - n         : số bài có điểm.
 */
export function buildLearningAnalysis({
  exam,
  results = [],
  students = [],
  scopeLabel = '',
  includeNames = false,
  generatedAt = new Date().toISOString(),
} = {}) {
  if (!exam || typeof exam !== 'object') throw new Error('Chưa chọn kỳ thi để đánh giá.');
  if (!exam.sections) throw new Error('Kỳ thi thiếu cấu hình phần (sections).');

  const scored = results.filter((r) => Number(r.max) > 0);
  if (!scored.length) throw new Error('Chưa có bài nào được chấm điểm để đánh giá.');

  const studentBySbd = new Map();
  for (const s of students || []) {
    if (s && s.sbd != null && text(s.sbd) !== '') studentBySbd.set(String(s.sbd), s);
  }
  const infoOf = (r) => {
    const stu = r?.sbd != null && text(r.sbd) !== '' ? studentBySbd.get(String(r.sbd)) : null;
    return {
      name: text(stu?.name),
      sbd: text(r?.sbd ?? stu?.sbd),
      className: text(stu?.className || r?.className),
      room: text(stu?.room || r?.room),
    };
  };

  const scaledSorted = scored
    .map((r) => (Number(r.score) * 10) / Number(r.max))
    .sort((a, b) => a - b);
  const n = scaledSorted.length;
  const mean = scaledSorted.reduce((acc, value) => acc + value, 0) / n;
  const median = medianOf(scaledSorted);
  const sd = sdOf(scaledSorted, mean);
  const buckets = Array.from({ length: 10 }, (_, i) => ({
    label: i === 9 ? '9–10' : `${i}–<${i + 1}`,
    count: 0,
  }));
  for (const value of scaledSorted) {
    buckets[Math.min(9, Math.max(0, Math.floor(value)))].count += 1;
  }
  const maxScores = [...new Set(scored.map((r) => round(Number(r.max), 2)))];

  const sectionsOf = new Map(scored.map((r) => [r, sectionsForCode(exam, r.code)]));
  const maxCount = (part) =>
    scored.reduce((max, r) => Math.max(max, sectionsOf.get(r)?.[part]?.count || 0), exam.sections?.[part]?.count || 0);

  const questions = [];
  for (let q = 0; q < maxCount('part1'); q += 1) {
    let ok = 0;
    let total = 0;
    for (const r of scored) {
      const d = r.detail?.part1?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      if (d.ok) ok += 1;
    }
    questions.push({ section: 'I', no: q + 1, ok, total, rate: total ? ok / total : 0 });
  }
  for (let q = 0; q < maxCount('part2'); q += 1) {
    let ok = 0;
    let total = 0;
    let ideaHit = 0;
    let ideaTotal = 0;
    for (const r of scored) {
      const d = r.detail?.part2?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      const ideas = sectionsOf.get(r)?.part2?.ideas || exam.sections?.part2?.ideas || 4;
      ideaHit += Number(d.hit) || 0;
      ideaTotal += ideas;
      if (d.hit === ideas) ok += 1;
    }
    questions.push({
      section: 'II',
      no: q + 1,
      ok,
      total,
      rate: total ? ok / total : 0,
      partial: ideaTotal ? ideaHit / ideaTotal : 0,
    });
  }
  for (let q = 0; q < maxCount('part3'); q += 1) {
    let ok = 0;
    let total = 0;
    for (const r of scored) {
      const d = r.detail?.part3?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      if (d.ok) ok += 1;
    }
    questions.push({ section: 'III', no: q + 1, ok, total, rate: total ? ok / total : 0 });
  }
  const activeQuestions = questions.filter((q) => q.total > 0);
  const questionRow = (q) => ({
    ma: `${q.section}.${q.no}`,
    luotBai: q.total,
    soDung: q.ok,
    tiLeDung: pct(q.rate),
    ...(q.section === 'II' ? { tiLeY: pct(q.partial || 0) } : {}),
  });
  const byRate = activeQuestions
    .slice()
    .sort((a, b) => a.rate - b.rate || a.section.localeCompare(b.section) || a.no - b.no);
  const hardest = byRate.slice(0, 8).map(questionRow);
  const strongest = byRate.slice(-5).reverse().map(questionRow);

  const sectionSummary = {};
  for (const sec of ['I', 'II', 'III']) {
    const list = activeQuestions.filter((q) => q.section === sec);
    if (!list.length) continue;
    const total = list.reduce((acc, q) => acc + q.total, 0);
    const ok = list.reduce((acc, q) => acc + q.ok, 0);
    if (sec === 'II') {
      const partial = list.reduce((acc, q) => acc + (q.partial || 0), 0) / list.length;
      sectionSummary[sec] = {
        soCau: list.length,
        luotBai: total,
        dungCaCau: ok,
        tiLeDungCaCau: pct(total ? ok / total : 0),
        tiLeYTrungBinh: pct(partial),
      };
    } else {
      sectionSummary[sec] = {
        soCau: list.length,
        luotBai: total,
        soDung: ok,
        tiLeDung: pct(total ? ok / total : 0),
      };
    }
  }

  const ordered = scored
    .slice()
    .sort((a, b) => String(a.sbd ?? '').localeCompare(String(b.sbd ?? ''), 'vi', { numeric: true }));
  const directory = [];
  const studentRows = ordered.map((r, index) => {
    const info = infoOf(r);
    const ma = `HS${String(index + 1).padStart(2, '0')}`;
    const diem10 = round((Number(r.score) * 10) / Number(r.max), 2);
    const sec = sectionsOf.get(r);
    const detail = r.detail || {};
    let p1ok = 0;
    let p1total = 0;
    for (const item of detail.part1 || []) {
      if (!item || item.skipped) continue;
      p1total += 1;
      if (item.ok) p1ok += 1;
    }
    let p2hit = 0;
    let p2total = 0;
    const ideas = sec?.part2?.ideas || exam.sections?.part2?.ideas || 4;
    for (const item of detail.part2 || []) {
      if (!item || item.skipped) continue;
      p2total += ideas;
      p2hit += Number(item.hit) || 0;
    }
    let p3ok = 0;
    let p3total = 0;
    for (const item of detail.part3 || []) {
      if (!item || item.skipped) continue;
      p3total += 1;
      if (item.ok) p3ok += 1;
    }
    const row = {
      ma,
      lop: info.className,
      phong: info.room,
      diem10,
      phanI: p1total ? `${p1ok}/${p1total}` : '',
      phanII: p2total ? `${p2hit}/${p2total}` : '',
      phanIII: p3total ? `${p3ok}/${p3total}` : '',
    };
    if (includeNames) {
      if (info.name) row.hoTen = info.name;
      if (info.sbd) row.sbd = info.sbd;
    }
    directory.push({
      ma,
      hoTen: info.name,
      sbd: info.sbd,
      lop: info.className,
      phong: info.room,
      diem10,
    });
    return row;
  });

  const bands = { canHoTro: [], trungBinh: [], kha: [], gioi: [] };
  for (const row of studentRows) {
    if (row.diem10 < 5) bands.canHoTro.push(row.ma);
    else if (row.diem10 < 6.5) bands.trungBinh.push(row.ma);
    else if (row.diem10 < 8) bands.kha.push(row.ma);
    else bands.gioi.push(row.ma);
  }

  const groupStats = (keyOf) => {
    const map = new Map();
    for (const r of scored) {
      const key = keyOf(r);
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push((Number(r.score) * 10) / Number(r.max));
    }
    return [...map.entries()]
      .map(([ten, values]) => {
        const m = values.reduce((acc, value) => acc + value, 0) / values.length;
        return {
          ten,
          soBai: values.length,
          diemTrungBinh: round(m, 2),
          doLechChuan: round(sdOf(values, m), 2),
        };
      })
      .sort((a, b) => a.ten.localeCompare(b.ten, 'vi', { numeric: true }));
  };
  const classes = groupStats((r) => infoOf(r).className);
  const rooms = groupStats((r) => infoOf(r).room);

  const subjects = exam.central
    ? [
        ...new Set(
          scored
            .map((r) => {
              const prefix = subjectOfCode(r.code);
              return prefix ? exam.subjectNames?.[prefix] || `Môn ${prefix}` : '';
            })
            .filter(Boolean)
        ),
      ].sort((a, b) => a.localeCompare(b, 'vi'))
    : [];

  const warnings = [];
  if (n < 5) warnings.push(`Cỡ mẫu nhỏ (${n} bài) — kết luận chỉ nên mang tính tham khảo.`);
  if (classes.length > 1) warnings.push(`Phân tích gộp ${classes.length} lớp (${classes.map((c) => c.ten).join(', ')}).`);

  const payload = {
    thongTin: {
      kyThi: text(exam.name) || 'Không tên',
      mon: subjects,
      phamVi: text(scopeLabel) || 'Toàn bộ bài đã chấm',
      soBaiCoDiem: n,
      thangDiem: 10,
      diemToiDaCacMa: maxScores,
      thoiDiemPhanTich: generatedAt,
      cheDoHocSinh: includeNames ? 'coHoTenVaSBD' : 'anDanhMaHS',
      canhBao: warnings,
    },
    tongQuan: {
      diemTrungBinh: round(mean, 2),
      trungVi: round(median, 2),
      doLechChuan: round(sd, 2),
      thapNhat: round(scaledSorted[0], 2),
      caoNhat: round(scaledSorted[n - 1], 2),
      tiLeTu5TroLen: pct(scaledSorted.filter((value) => value >= 5).length / n),
      tiLeTu8TroLen: pct(scaledSorted.filter((value) => value >= 8).length / n),
      phoDiem: Object.fromEntries(buckets.map((bucket) => [bucket.label, bucket.count])),
    },
    theoPhan: sectionSummary,
    cauHoi: activeQuestions.map(questionRow),
    cauKhoNhat: hardest,
    cauDeNhat: strongest,
    theoNhom: { theoLop: classes, theoPhong: rooms },
    nhomHocSinh: bands,
    hocSinh: studentRows,
  };

  return { payload, directory, warnings, n, includeNames: !!includeNames };
}

export const MUSE_SYSTEM_PROMPT = [
  'Bạn là chuyên gia đánh giá giáo dục phổ thông Việt Nam, am hiểu Chương trình GDPT 2018 và cấu trúc đề kiểm tra/thi tốt nghiệp THPT (Phần I trắc nghiệm nhiều lựa chọn, Phần II đúng/sai, Phần III trả lời ngắn).',
  'Bạn nhận số liệu kết quả một bài kiểm tra đã được chấm tự động và viết báo cáo đánh giá tình hình học tập của học sinh để giáo viên dùng ngay khi chữa bài và dạy bù.',
  '',
  'Nguyên tắc bắt buộc:',
  '- Chỉ dùng số liệu có trong JSON được cung cấp; không bịa thêm số liệu, điểm số, tên học sinh hay thông tin cá nhân.',
  '- Phân biệt rõ dữ kiện với suy đoán: nhận định về nguyên nhân/dạng lỗi phải ghi là giả định nếu dữ liệu chưa có bài làm chi tiết.',
  '- Nếu cỡ mẫu nhỏ, dữ liệu thiếu hoặc có cảnh báo bất thường, nêu rõ giới hạn thay vì kết luận quá mạnh.',
  '- Viết bằng tiếng Việt chuẩn, giọng chuyên môn, gọn, ưu tiên gạch đầu dòng và bảng; không chào hỏi, không sáo rỗng, không kể lể.',
  '- Trả lời hoàn toàn bằng Markdown; không bọc toàn bộ câu trả lời trong khối mã.',
].join('\n');

function paperNote(includeNames, payload) {
  const hasNames = includeNames && payload.hocSinh.some((row) => row.hoTen);
  return hasNames
    ? '- Dữ liệu có kèm họ tên và SBD học sinh: khi nêu học sinh cần chú ý, dùng đúng họ tên (kèm mã HS nếu tiện) và điểm/số liệu có trong JSON.'
    : '- Dữ liệu học sinh đã được ẩn danh bằng mã HS01, HS02…: chỉ gọi học sinh bằng mã và nhắc giáo viên đối chiếu bảng mã lưu cục bộ trên máy.';
}

/** Dựng messages (system + user) để gửi cho Muse AI. */
export function buildMuseMessages({
  exam,
  results = [],
  students = [],
  scopeLabel = '',
  includeNames = false,
  generatedAt = new Date().toISOString(),
} = {}) {
  const analysis = buildLearningAnalysis({ exam, results, students, scopeLabel, includeNames, generatedAt });
  const { payload } = analysis;
  const examName = payload.thongTin.kyThi;

  const user = [
    `Hãy đánh giá tình hình học tập của học sinh qua bài kiểm tra "${examName}" dựa trên số liệu bên dưới.`,
    '',
    'Yêu cầu về nội dung báo cáo:',
    '1. Chỉ dùng đúng số liệu trong khối JSON; không bịa thêm số, tên học sinh hay thông tin ngoài dữ liệu. Khi thiếu dữ liệu để kết luận, ghi rõ là chưa đủ dữ liệu.',
    `2. ${paperNote(includeNames, payload)}`,
    '3. Quy ước mã câu: "I.x" là Phần I câu x, "II.x" là Phần II câu x, "III.x" là Phần III câu x. Điểm theo thang 10.',
    '4. Với Phần II, "tiLeDungCaCau" là tỉ lệ làm đúng cả câu (đủ 4 ý), còn "tiLeY" là tỉ lệ ý đúng trung bình — dùng đúng ý nghĩa của từng chỉ số.',
    '5. Văn phong ngắn gọn, thực tế, dùng gạch đầu dòng; bảng (nếu có) không quá 5 cột và phải khớp số liệu.',
    '',
    'Cấu trúc bắt buộc — giữ đúng thứ tự và tiêu đề Markdown sau:',
    '## 1. Tổng quan',
    '- Nhận định phổ điểm, mức độ đồng đều, tỉ lệ từ 5 điểm và từ 8 điểm trở lên, quy mô mẫu; dẫn số liệu cụ thể.',
    '## 2. Điểm mạnh',
    '- Các phần/câu có tỉ lệ đúng cao, nhóm học sinh nổi bật (kèm số liệu hoặc mã HS).',
    '## 3. Điểm yếu và câu hỏi cần chữa',
    '- Nêu các câu yếu nhất theo mã (I.x/II.x/III.x), tỉ lệ đúng; với Phần II nêu cả tỉ lệ đúng cả câu và tỉ lệ ý đúng; ghi rõ đâu là giả định về dạng lỗi.',
    '## 4. Học sinh cần quan tâm',
    '- Phân nhóm theo số liệu: cần hỗ trợ (<5), trung bình (5–<6,5), khá (6,5–<8), giỏi (≥8); nêu mã HS (hoặc họ tên nếu có trong dữ liệu) kèm điểm; không bịa học sinh ngoài danh sách.',
    '## 5. Đề xuất dạy học và chữa bài',
    '- Việc cụ thể cho 1–2 tiết chữa bài, bài tập phân hóa cho từng nhóm, câu hỏi kiểm tra nhanh; ưu tiên các câu/ý có tỉ lệ đúng thấp.',
    '## 6. Giới hạn và lưu ý',
    '- Cỡ mẫu, cảnh báo dữ liệu (nếu có), những điều giáo viên cần kiểm tra thêm trên bài làm thực tế.',
    '',
    'Dữ liệu JSON:',
    JSON.stringify(payload),
  ].join('\n');

  return {
    messages: [
      { role: 'system', content: MUSE_SYSTEM_PROMPT },
      { role: 'user', content: user },
    ],
    analysis,
  };
}

/** Gộp system + user thành một lời nhắc để giáo viên chép/dán thủ công. */
export function messagesToManualPrompt(messages) {
  if (!Array.isArray(messages) || !messages.length) return '';
  const system = messages.filter((m) => m?.role === 'system').map((m) => m.content).join('\n\n');
  const rest = messages.filter((m) => m?.role !== 'system').map((m) => m.content).join('\n\n');
  return [system, rest].filter(Boolean).join('\n\n---\n\n');
}

/**
 * Đọc phản hồi OpenAI-compatible của Muse Gateway / Meta API.
 * Muse Gateway có thể nối thêm "Thread: https://muse.ai/thread/..." — tách ra để hiển thị riêng.
 */
export function parseMuseResponse(data) {
  if (!data || typeof data !== 'object') throw new Error('Phản hồi từ Muse không hợp lệ.');
  const choice = Array.isArray(data.choices) ? data.choices[0] : null;
  let content = choice?.message?.content;
  if (Array.isArray(content)) {
    content = content
      .map((part) => (typeof part === 'string' ? part : part?.text || part?.content || ''))
      .join('');
  }
  if (typeof content !== 'string' || !content.trim()) {
    throw new Error('Muse không trả về nội dung đánh giá.');
  }
  let threadUrl = '';
  const match = /\s*Thread:\s*(https?:\/\/muse\.ai\/\S+)\s*$/i.exec(content);
  if (match) {
    threadUrl = match[1];
    content = content.slice(0, match.index);
  }
  content = content.trim();
  if (!content) throw new Error('Muse không trả về nội dung đánh giá.');
  return {
    content,
    threadUrl,
    model: typeof data.model === 'string' ? data.model : '',
    usage: data.usage && typeof data.usage === 'object' ? data.usage : null,
  };
}

// ------------------------------------------------------------------ Markdown an toàn

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

/** Chuyển Markdown đơn giản của câu trả lời AI thành HTML an toàn (escape trước khi dựng thẻ). */
export function renderMarkdown(markdown) {
  const source = String(markdown ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .slice(0, 200000);
  const lines = source.split('\n');
  const html = [];
  let paragraph = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${paragraph.map((line) => renderInline(line)).join('<br>')}</p>`);
    paragraph = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (/^\s*```/.test(line)) {
      flushParagraph();
      const code = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      html.push(`<pre class="muse-code"><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }

    if (/^\s*$/.test(line)) {
      flushParagraph();
      i += 1;
      continue;
    }

    const heading = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushParagraph();
      const level = Math.min(heading[1].length, 4);
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      i += 1;
      continue;
    }

    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flushParagraph();
      html.push('<hr>');
      i += 1;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushParagraph();
      const head = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() && !/^\s*```/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const ths = head.map((cell) => `<th>${renderInline(cell)}</th>`).join('');
      const trs = rows
        .map(
          (row) =>
            `<tr>${head.map((_, index) => `<td>${renderInline(row[index] ?? '')}</td>`).join('')}</tr>`
        )
        .join('');
      html.push(
        `<div class="muse-table-wrap"><table class="muse-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`
      );
      continue;
    }

    if (/^\s{0,3}>\s?/.test(line)) {
      flushParagraph();
      const quote = [];
      while (i < lines.length && /^\s{0,3}>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^\s{0,3}>\s?/, ''));
        i += 1;
      }
      html.push(`<blockquote>${quote.filter((l) => l.trim()).map((l) => renderInline(l)).join('<br>')}</blockquote>`);
      continue;
    }

    if (listMarker(line)) {
      flushParagraph();
      const block = renderListBlock(lines, i);
      html.push(block.html);
      i = block.next;
      continue;
    }

    paragraph.push(line.trim());
    i += 1;
  }
  flushParagraph();
  return html.join('\n');
}

function isTableSeparator(line) {
  return /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let value = line.trim();
  if (value.startsWith('|')) value = value.slice(1);
  if (value.endsWith('|')) value = value.slice(0, -1);
  return value.split('|').map((cell) => cell.trim());
}

function listMarker(line) {
  const match = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(line);
  if (!match) return null;
  return {
    indent: match[1].replace(/\t/g, '  ').length,
    ordered: /^\d/.test(match[2]),
    text: match[3],
  };
}

function renderListBlock(lines, start) {
  const roots = [];
  const stack = [];
  let i = start;
  while (i < lines.length) {
    const marker = listMarker(lines[i]);
    if (!marker) break;
    while (i + 1 < lines.length) {
      const next = lines[i + 1];
      if (!next.trim() || listMarker(next)) break;
      if (/^\s{2,}\S/.test(next)) {
        marker.text += ` ${next.trim()}`;
        i += 1;
      } else break;
    }
    const node = { ordered: marker.ordered, indent: marker.indent, text: marker.text, children: [] };
    while (stack.length && marker.indent <= stack[stack.length - 1].indent) stack.pop();
    if (stack.length) stack[stack.length - 1].children.push(node);
    else roots.push(node);
    stack.push(node);
    i += 1;
  }
  return { html: renderListGroups(roots), next: i };
}

function renderListGroups(nodes) {
  let out = '';
  let i = 0;
  while (i < nodes.length) {
    const ordered = nodes[i].ordered;
    const group = [];
    while (i < nodes.length && nodes[i].ordered === ordered) group.push(nodes[i++]);
    const tag = ordered ? 'ol' : 'ul';
    out += `<${tag}>${group
      .map((node) => `<li>${renderInline(node.text)}${node.children.length ? renderListGroups(node.children) : ''}</li>`)
      .join('')}</${tag}>`;
  }
  return out;
}

function renderInline(raw) {
  const codes = [];
  let value = String(raw ?? '').replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0001${codes.length - 1}\u0001`;
  });
  value = escapeHtml(value);
  value = value.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  value = value.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  value = value.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  value = value.replace(/\u0001(\d+)\u0001/g, (_, index) => `<code>${escapeHtml(codes[Number(index)] ?? '')}</code>`);
  return value;
}
