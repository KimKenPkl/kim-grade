import { el, icon, fmtNum, fmtPct, emptyState, toast } from './common.js';
import { openMusePanel } from './muse-panel.js';
import { state, examById, resultsFor, setActiveExam, studentBySbd } from '../state.js';
import { totalMax, round, sectionsForCode, subjectOfCode } from '../grader.js';
import { downloadBlob, safeName } from '../csv.js';
import { writeXlsx } from '../xlsx.js';
import { analyzeItems, ITEM_FLAG_LABELS } from '../item-analysis.js';

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function subjectLabel(exam, code) {
  const prefix = subjectOfCode(code);
  if (!prefix) return '';
  return exam?.subjectNames?.[prefix] || `Môn ${prefix}`;
}

function studentInfo(r) {
  const stu = r.sbd ? studentBySbd(r.sbd) : null;
  return {
    className: stu?.className || r.className || '',
    room: stu?.room || r.room || '',
  };
}

function statsFor(exam, results) {
  const scored = results.filter((r) => Number(r.max) > 0);
  const scaled = scored
    .map((r) => (Number(r.score) * 10) / (Number(r.max) || 10))
    .sort((a, b) => a - b);
  const n = scaled.length;
  const mean = n ? scaled.reduce((a, b) => a + b, 0) / n : 0;
  const median = n ? (n % 2 ? scaled[(n - 1) / 2] : (scaled[n / 2 - 1] + scaled[n / 2]) / 2) : 0;
  const sd = n > 1 ? Math.sqrt(scaled.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const buckets = Array.from({ length: 10 }, (_, i) => ({ label: `${i}–${i + 1}`, count: 0 }));
  for (const s of scaled) buckets[Math.min(9, Math.max(0, Math.floor(s)))].count += 1;

  // Số câu tối đa từng phần trên các mã đề có bài (chấm tập trung mỗi mã một cỡ).
  const sectionsOf = new Map(results.map((r) => [r, sectionsForCode(exam, r.code)]));
  const maxCount = (part) =>
    [...sectionsOf.values()].reduce((m, s) => Math.max(m, s[part]?.count || 0), exam.sections[part].count);
  const perQuestion = [];

  for (let q = 0; q < maxCount('part1'); q += 1) {
    let ok = 0;
    let total = 0;
    for (const r of results) {
      const d = r.detail?.part1?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      if (d.ok) ok += 1;
    }
    perQuestion.push({ section: 'I', no: q + 1, ok, total, rate: total ? ok / total : 0 });
  }

  for (let q = 0; q < maxCount('part2'); q += 1) {
    let ok = 0;
    let total = 0;
    let hitSum = 0;
    let ideaSum = 0;
    for (const r of results) {
      const d = r.detail?.part2?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      hitSum += d.hit || 0;
      const ideas = sectionsOf.get(r)?.part2.ideas || 4;
      ideaSum += ideas;
      if (d.hit === ideas) ok += 1;
    }
    perQuestion.push({
      section: 'II',
      no: q + 1,
      ok,
      total,
      rate: total ? ok / total : 0,
      partial: ideaSum ? hitSum / ideaSum : 0,
    });
  }

  for (let q = 0; q < maxCount('part3'); q += 1) {
    let ok = 0;
    let total = 0;
    for (const r of results) {
      const d = r.detail?.part3?.[q];
      if (!d || d.skipped) continue;
      total += 1;
      if (d.ok) ok += 1;
    }
    perQuestion.push({ section: 'III', no: q + 1, ok, total, rate: total ? ok / total : 0 });
  }

  const classes = new Map();
  const rooms = new Map();
  for (const r of results) {
    const info = studentInfo(r);
    if (info.className) {
      if (!classes.has(info.className)) classes.set(info.className, []);
      classes.get(info.className).push(r);
    }
    if (info.room) {
      if (!rooms.has(info.room)) rooms.set(info.room, []);
      rooms.get(info.room).push(r);
    }
  }

  return { n, mean, median, sd, min: n ? scaled[0] : 0, max: n ? scaled[n - 1] : 0, buckets, perQuestion, scaled, classes, rooms };
}

export function renderStats(root, ctx) {
  if (!state.exams.length) {
    const card = el('section', { class: 'card' });
    card.append(
      emptyState({
        title: 'Chưa có dữ liệu',
        message: 'Tạo kỳ thi, chấm bài rồi quay lại đây để xem phổ điểm và phân tích từng câu.',
        action: el('button', { type: 'button', class: 'btn btn-primary', text: 'Tạo kỳ thi', onclick: () => ctx.openExamEditor?.() }),
      })
    );
    root.append(card);
    return;
  }

  let exam = examById(state.activeExamId) || state.exams[0];
  let section = 'I';
  let filterClass = '';
  let filterRoom = '';
  let filterSubject = '';

  const head = el('div', { class: 'page-head' });
  const select = el('select', { class: 'select' }, ...state.exams.map((e) => el('option', { value: e.id, text: e.name })));
  select.value = exam.id;

  head.append(
    el('div', {}, el('h1', { text: 'Thống kê' }), el('p', { class: 'page-sub', text: 'Phổ điểm, độ lệch chuẩn và tỉ lệ đúng từng câu — đủ để biết lớp hổng chỗ nào trước khi chữa bài.' })),
    el('div', { class: 'btn-row' },
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        html: icon('spark', 17) + '<span>Đánh giá bằng Muse AI</span>',
        onclick: () => {
          const results = filteredResults();
          if (!results.some((r) => Number(r.max) > 0)) {
            toast('Chưa có bài nào được chấm điểm để đánh giá.', 'warn');
            return;
          }
          openMusePanel({ exam, results, students: state.students, scopeLabel: scopeLabelNow() });
        },
      }),
      el('button', {
        type: 'button',
        class: 'btn',
        html: icon('download', 17) + '<span>Xuất Excel</span>',
        onclick: () => exportStats(exam),
      })
    )
  );

  const subjectSel = el('select', { class: 'select', 'aria-label': 'Lọc theo môn' });
  const classSel = el('select', { class: 'select', 'aria-label': 'Lọc theo lớp' });
  const roomSel = el('select', { class: 'select', 'aria-label': 'Lọc theo phòng thi' });
  const subjectField = el('label', { class: 'filter-field' }, el('span', { class: 'field-label', text: 'Môn' }), subjectSel);
  const classField = el('label', { class: 'filter-field' }, el('span', { class: 'field-label', text: 'Lớp' }), classSel);
  const roomField = el('label', { class: 'filter-field' }, el('span', { class: 'field-label', text: 'Phòng' }), roomSel);
  const filterRow = el('div', { class: 'results-filters' }, subjectField, classField, roomField);

  const picker = el('div', { class: 'card toolbar' });
  picker.append(el('span', { class: 'field-label', text: 'Kỳ thi' }), select, filterRow);

  const kpiHost = el('div', { class: 'kpi-grid' });
  const body = el('div', { class: 'grid-2' });
  const histCard = el('section', { class: 'card' });
  const hardCard = el('section', { class: 'card' });
  const qCard = el('section', { class: 'card wide-card' });
  const itemCard = el('section', { class: 'card wide-card' });
  const classCard = el('section', { class: 'card' });
  const roomCard = el('section', { class: 'card' });
  let classCardRef = classCard;
  let roomCardRef = roomCard;

  body.append(histCard, hardCard);

  function kpi(label, value, hint) {
    return el('div', { class: 'kpi' }, el('div', { class: 'kpi-value', text: value }), el('div', { class: 'kpi-label', text: label }), hint ? el('div', { class: 'kpi-hint', text: hint }) : null);
  }

  function fillOptions(sel, allLabel, values) {
    const cur = sel.value;
    sel.replaceChildren(
      el('option', { value: '', text: allLabel }),
      ...values.map((v) => el('option', { value: v, text: v }))
    );
    sel.value = values.includes(cur) ? cur : '';
    return sel.value;
  }

  function filteredResults() {
    return resultsFor(exam.id).filter((r) => {
      const info = studentInfo(r);
      if (filterClass && info.className !== filterClass) return false;
      if (filterRoom && info.room !== filterRoom) return false;
      if (filterSubject && subjectLabel(exam, r.code) !== filterSubject) return false;
      return true;
    });
  }

  function scopeLabelNow() {
    const parts = [
      filterSubject && `Môn: ${filterSubject}`,
      filterClass && `Lớp: ${filterClass}`,
      filterRoom && `Phòng: ${filterRoom}`,
    ].filter(Boolean);
    return parts.length ? `Đang lọc (${parts.join(' · ')})` : 'Toàn bộ bài đã chấm';
  }

  function compareTable(title, firstHeader, map) {
    const card = el('section', { class: 'card' });
    card.hidden = map.size <= 1;
    if (map.size <= 1) return card;
    card.append(el('div', { class: 'card-head' }, el('h2', { text: title })));
    const rows = [...map.entries()]
      .map(([key, list]) => {
        const cst = statsFor(exam, list);
        return { key, n: cst.n, mean: cst.mean, sd: cst.sd };
      })
      .sort((a, b) => a.key.localeCompare(b.key, 'vi', { numeric: true }));
    const table = el('table', { class: 'table' });
    table.append(el('thead', {}, el('tr', {}, [firstHeader, 'Số bài', 'Trung bình', 'Độ lệch chuẩn'].map((h) => el('th', { text: h })))));
    const tb = el('tbody');
    for (const r of rows) {
      tb.append(el('tr', {}, el('td', { text: r.key }), el('td', { class: 'mono', text: String(r.n) }), el('td', { class: 'mono', text: fmtNum(r.mean, 2) }), el('td', { class: 'mono', text: fmtNum(r.sd, 2) })));
    }
    table.append(tb);
    card.append(el('div', { class: 'table-wrap' }, table));
    return card;
  }

  function draw() {
    const all = resultsFor(exam.id);
    const sortVi = (a, b) => a.localeCompare(b, 'vi', { numeric: true });
    const showSubject = !!exam.central;
    const subjectOptions = [...new Set(all.map((r) => subjectLabel(exam, r.code)).filter(Boolean))].sort(sortVi);
    const classOptions = [...new Set(all.map((r) => studentInfo(r).className).filter(Boolean))].sort(sortVi);
    const roomOptions = [...new Set(all.map((r) => studentInfo(r).room).filter(Boolean))].sort(sortVi);

    filterSubject = fillOptions(subjectSel, 'Tất cả môn', subjectOptions);
    filterClass = fillOptions(classSel, 'Tất cả lớp', classOptions);
    filterRoom = fillOptions(roomSel, 'Tất cả phòng', roomOptions);
    subjectField.hidden = !showSubject || !subjectOptions.length;
    classField.hidden = !classOptions.length;
    roomField.hidden = !roomOptions.length;
    filterRow.hidden = subjectField.hidden && classField.hidden && roomField.hidden;

    const results = filteredResults();
    const st = statsFor(exam, results);
    const filtered = results.length !== all.length;

    kpiHost.replaceChildren(
      kpi('Bài có điểm', String(st.n), filtered ? `${results.length}/${all.length} bài đang lọc` : `trên ${all.length} bài đã lưu`),
      kpi('Trung bình', st.n ? fmtNum(st.mean, 2) : '—', '/10'),
      kpi('Trung vị', st.n ? fmtNum(st.median, 2) : '—', '/10'),
      kpi('Độ lệch chuẩn', st.n ? fmtNum(st.sd, 2) : '—', 'càng thấp càng đồng đều'),
      kpi('Cao nhất', st.n ? fmtNum(st.max, 2) : '—', '/10'),
      kpi('Tỉ lệ ≥ 5', st.n ? fmtPct(st.scaled.filter((s) => s >= 5).length / st.n) : '—', ''),
      kpi('Tỉ lệ ≥ 8', st.n ? fmtPct(st.scaled.filter((s) => s >= 8).length / st.n) : '—', '')
    );

    // Phổ điểm
    histCard.replaceChildren(el('div', { class: 'card-head' }, el('h2', { text: 'Phổ điểm (thang 10)' })));
    if (!st.n) {
      histCard.append(el('p', { class: 'muted', text: 'Chưa có bài nào được chấm điểm.' }));
    } else {
      const maxCount = Math.max(...st.buckets.map((b) => b.count), 1);
      const chart = el('div', { class: 'histogram' });
      st.buckets.forEach((b) => {
        const col = el('div', { class: 'hist-col', title: `${b.label}: ${b.count} bài` });
        col.append(el('span', { class: 'hist-count', text: b.count ? String(b.count) : '' }));
        col.append(el('div', { class: 'hist-bar', style: { height: `${Math.round((b.count / maxCount) * 100)}%` } }));
        col.append(el('span', { class: 'hist-label', text: b.label }));
        chart.append(col);
      });
      histCard.append(chart);
      const maxList = [...new Set(results.map((r) => Number(r.max)).filter((n) => n > 0))].sort((a, b) => a - b);
      const maxText = maxList.length > 1
        ? `${fmtNum(maxList[0], 1)}–${fmtNum(maxList[maxList.length - 1], 1)}`
        : `${fmtNum(maxList[0] ?? totalMax(exam), 1)}`;
      histCard.append(
        el('p', { class: 'table-foot', text: `Điểm tối đa của kỳ: ${maxText} · điểm được quy về thang 10 để so sánh.` })
      );
    }

    // Câu khó
    hardCard.replaceChildren(el('div', { class: 'card-head' }, el('h2', { text: 'Câu khó nhất' })));
    const hard = st.perQuestion
      .filter((q) => q.total > 0)
      .slice()
      .sort((a, b) => a.rate - b.rate)
      .slice(0, 6);
    if (!hard.length) {
      hardCard.append(el('p', { class: 'muted', text: 'Chưa đủ dữ liệu chi tiết.' }));
    } else {
      const list = el('ol', { class: 'hard-list' });
      for (const q of hard) {
        list.append(
          el(
            'li',
            {},
            el('span', { class: 'hard-no', text: `${q.section}.${q.no}` }),
            el('div', { class: 'hard-main' }, el('div', { class: 'bar-track' }, el('div', { class: 'bar-fill bad', style: { width: `${Math.round(q.rate * 100)}%` } }))),
            el('span', { class: 'hard-rate', text: fmtPct(q.rate, 0) })
          )
        );
      }
      hardCard.append(list);
      hardCard.append(el('p', { class: 'table-foot', text: 'Phần II tính “đúng” khi đúng cả 4 ý; xem cột tỉ lệ ý đúng ở bảng dưới.' }));
    }

    // Bảng từng câu
    qCard.replaceChildren();
    const qHead = el('div', { class: 'card-head' }, el('h2', { text: 'Hiệu suất từng câu' }));
    if (!st.perQuestion.some((q) => q.section === section)) {
      // Phần đang chọn không còn câu (VD đã lọc theo môn) — về phần đầu tiên còn câu.
      section = st.perQuestion[0]?.section || section;
    }
    const tabs = el('div', { class: 'segmented' });
    ['I', 'II', 'III'].forEach((sec) => {
      const count = st.perQuestion.filter((q) => q.section === sec).length;
      if (!count) return;
      tabs.append(
        el('button', {
          type: 'button',
          class: `seg${section === sec ? ' active' : ''}`,
          text: `Phần ${sec}`,
          onclick: () => {
            section = sec;
            draw();
          },
        })
      );
    });
    qHead.append(tabs);
    qCard.append(qHead);

    const rows = st.perQuestion.filter((q) => q.section === section);
    if (!rows.length) {
      qCard.append(el('p', { class: 'muted', text: 'Phần này không có câu hỏi.' }));
    } else {
      const table = el('table', { class: 'table' });
      table.append(
        el('thead', {}, el('tr', {}, ['Câu', 'Đúng', 'Tỉ lệ', section === 'II' ? 'Tỉ lệ ý đúng' : 'Biểu đồ'].map((h) => el('th', { text: h }))))
      );
      const tbody = el('tbody');
      for (const q of rows) {
        const tr = el('tr', {});
        tr.append(el('td', { class: 'mono', text: `${q.section}.${q.no}` }));
        tr.append(el('td', { class: 'mono', text: `${q.ok}/${q.total}` }));
        tr.append(el('td', { class: 'mono', text: fmtPct(q.rate) }));
        if (section === 'II') {
          tr.append(el('td', {}, el('div', { class: 'bar-track inline' }, el('div', { class: 'bar-fill', style: { width: `${Math.round((q.partial || 0) * 100)}%` } })), el('span', { class: 'muted small', text: ` ${fmtPct(q.partial || 0, 0)}` })));
        } else {
          tr.append(el('td', {}, el('div', { class: 'bar-track inline' }, el('div', { class: `bar-fill ${q.rate < 0.5 ? 'bad' : q.rate < 0.75 ? 'mid' : 'good'}`, style: { width: `${Math.round(q.rate * 100)}%` } }))));
        }
        tbody.append(tr);
      }
      table.append(tbody);
      qCard.append(el('div', { class: 'table-wrap' }, table));
    }

    // Phân tích chất lượng từng câu (kiểu ZipGrade/Gradescope)
    const analysis = analyzeItems(exam, results);
    itemCard.replaceChildren();
    const alpha = analysis.reliability.alpha;
    itemCard.append(
      el('div', { class: 'card-head' },
        el('h2', { text: 'Chất lượng từng câu' }),
        el('span', { class: 'muted small', text: `Cronbach α: ${alpha == null ? 'chưa đủ dữ kiện' : fmtNum(alpha, 2)}` }))
    );
    if (!analysis.items.length) {
      itemCard.append(el('p', { class: 'muted', text: 'Chưa có dữ liệu chi tiết từng câu.' }));
    } else {
      const table = el('table', { class: 'table' });
      table.append(el('thead', {}, el('tr', {}, ['Câu', 'Đúng', 'Độ khó', 'Phân biệt', 'Bỏ trống', 'Cảnh báo', 'Sai phổ biến'].map((h) => el('th', { text: h })))));
      const tbody = el('tbody');
      for (const item of analysis.items) {
        const flagsText = item.flags.length
          ? item.flags.map((f) => ITEM_FLAG_LABELS[f] || f).join(' · ')
          : '—';
        let wrongText = '—';
        if (item.section === 'I') {
          wrongText = item.mostCommonWrong ? `${item.mostCommonWrong.choice} (${item.mostCommonWrong.count} bài)` : '—';
        } else if (item.section === 'II') {
          const worstIdea = [...item.ideas].sort((a, b) => b.wrongCount - a.wrongCount)[0];
          wrongText = worstIdea && worstIdea.wrongCount
            ? `${worstIdea.label} sai ${worstIdea.wrongCount} bài`
            : '—';
        } else {
          wrongText = item.mostCommonWrong ? `${item.mostCommonWrong.answer} (${item.mostCommonWrong.count} bài)` : '—';
        }
        const tr = el('tr', {});
        tr.append(
          el('td', { class: 'mono', text: item.label }),
          el('td', { class: 'mono', text: `${item.correct}/${item.total}` }),
          el('td', { class: 'mono', text: item.difficulty == null ? '—' : fmtPct(item.difficulty) }),
          el('td', { class: 'mono', text: item.discrimination == null ? '—' : fmtNum(item.discrimination, 2) }),
          el('td', { class: 'mono', text: fmtPct(item.blankRate || 0, 0) }),
          el('td', { class: 'small', text: flagsText }),
          el('td', { class: 'small', text: wrongText })
        );
        tbody.append(tr);
      }
      table.append(tbody);
      itemCard.append(el('div', { class: 'table-wrap' }, table));
      itemCard.append(el('p', {
        class: 'table-foot',
        text: 'Độ phân biệt âm hoặc quá thấp: xem lại nội dung câu và đáp án. α càng gần 1 thì các câu càng đo cùng một năng lực.',
      }));
    }

    // Theo lớp / phòng
    const clsCard = compareTable('So sánh theo lớp', 'Lớp', st.classes);
    classCardRef.replaceWith(clsCard);
    classCardRef = clsCard;
    const rmCard = compareTable('So sánh theo phòng thi', 'Phòng', st.rooms);
    roomCardRef.replaceWith(rmCard);
    roomCardRef = rmCard;
  }

  function exportStats(ex) {
    const results = filteredResults();
    const st = statsFor(ex, results);
    const sheets = [
      {
        name: 'Tổng hợp',
        rows: [
          ['Chỉ số', 'Giá trị'],
          ['Bài có điểm', st.n],
          ['Tổng số bài đang lọc', results.length],
          ['Trung bình (thang 10)', round(st.mean, 2)],
          ['Trung vị (thang 10)', round(st.median, 2)],
          ['Độ lệch chuẩn', round(st.sd, 2)],
          ['Cao nhất', round(st.max, 2)],
          ['Thấp nhất', round(st.min, 2)],
          ['Tỉ lệ ≥ 5 (%)', st.n ? round((st.scaled.filter((s) => s >= 5).length / st.n) * 100, 1) : 0],
          ['Tỉ lệ ≥ 8 (%)', st.n ? round((st.scaled.filter((s) => s >= 8).length / st.n) * 100, 1) : 0],
          [],
          ['Lọc', [filterSubject && `Môn: ${filterSubject}`, filterClass && `Lớp: ${filterClass}`, filterRoom && `Phòng: ${filterRoom}`].filter(Boolean).join(' · ') || 'Không lọc'],
        ],
      },
      {
        name: 'Từng câu',
        rows: [
          ['Phần', 'Câu', 'Số đúng', 'Số bài', 'Tỉ lệ đúng (%)', 'Tỉ lệ ý đúng (%)'],
          ...st.perQuestion.map((q) => [
            q.section,
            q.no,
            q.ok,
            q.total,
            round(q.rate * 100, 1),
            q.partial == null ? '' : round(q.partial * 100, 1),
          ]),
        ],
      },
      {
        name: 'Chất lượng câu',
        rows: [
          ['Phần', 'Câu', 'Đúng', 'Tổng', 'Độ khó (%)', 'Phân biệt', 'Tương quan câu–điểm', 'Bỏ trống (%)', 'Cảnh báo', 'Đáp án/ý sai phổ biến'],
          ...analyzeItems(ex, results).items.map((item) => {
            let wrongText = '';
            if (item.section === 'I') {
              wrongText = item.mostCommonWrong ? `${item.mostCommonWrong.choice} (${item.mostCommonWrong.count} bài)` : '';
            } else if (item.section === 'II') {
              const worstIdea = [...item.ideas].sort((a, b) => b.wrongCount - a.wrongCount)[0];
              wrongText = worstIdea && worstIdea.wrongCount ? `${worstIdea.label} sai ${worstIdea.wrongCount} bài` : '';
            } else {
              wrongText = item.mostCommonWrong ? `${item.mostCommonWrong.answer} (${item.mostCommonWrong.count} bài)` : '';
            }
            return [
              item.section,
              item.qIndex + 1,
              item.correct,
              item.total,
              item.difficulty == null ? '' : round(item.difficulty * 100, 1),
              item.discrimination == null ? '' : round(item.discrimination, 2),
              item.pointBiserial == null ? '' : round(item.pointBiserial, 2),
              item.blankRate == null ? '' : round(item.blankRate * 100, 1),
              item.flags.map((f) => ITEM_FLAG_LABELS[f] || f).join(' · '),
              wrongText,
            ];
          }),
          [],
          ['Độ tin cậy (Cronbach α)', (() => { const a = analyzeItems(ex, results).reliability.alpha; return a == null ? 'chưa đủ dữ kiện' : round(a, 2); })()],
          ['Số học sinh tính α', analyzeItems(ex, results).reliability.studentCount],
        ],
      },
    ];
    const groupRows = (map) =>
      [...map.entries()]
        .map(([key, list]) => {
          const cst = statsFor(ex, list);
          return [key, cst.n, round(cst.mean, 2), round(cst.sd, 2)];
        })
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'vi', { numeric: true }));
    if (st.rooms.size) sheets.push({ name: 'Theo phòng', rows: [['Phòng', 'Số bài', 'Trung bình', 'Độ lệch chuẩn'], ...groupRows(st.rooms)] });
    if (st.classes.size) sheets.push({ name: 'Theo lớp', rows: [['Lớp', 'Số bài', 'Trung bình', 'Độ lệch chuẩn'], ...groupRows(st.classes)] });

    const bytes = writeXlsx(sheets);
    downloadBlob(`thong-ke-${safeName(ex.name)}.xlsx`, new Blob([bytes], { type: XLSX_MIME }));
    toast('Đã xuất thống kê Excel', 'ok');
  }

  select.addEventListener('change', async () => {
    exam = examById(select.value) || exam;
    section = 'I';
    filterClass = '';
    filterRoom = '';
    filterSubject = '';
    await setActiveExam(exam.id);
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

  root.append(head, picker, kpiHost, body, qCard, itemCard, classCard, roomCard);
  draw();
}
