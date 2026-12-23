/**
 * Phân tích từng câu theo phong cách các app chấm phiếu quốc tế
 * (Gradescope/ZipGrade: độ khó, độ phân biệt, phân tích phương án nhiễu),
 * thuần JS trên dữ liệu đã chấm sẵn — không gọi mạng, không AI.
 *
 * Nguồn đúng/sai lấy từ `detail` của bài đã chấm nếu có (đúng logic grader),
 * thiếu detail thì suy từ `answers` + đáp án của mã đề bằng các hàm grader.
 * Câu sai đề ('*') và câu không thuộc cỡ đề của mã đó bị loại khỏi thống kê.
 */

import {
  answerMatches,
  choiceMatches,
  normalizeNum,
  parseChoices,
  round,
  splitAccepted,
} from './grader.js';

export const ITEM_FLAG_LABELS = Object.freeze({
  'too-hard': 'Quá khó',
  'too-easy': 'Quá dễ',
  'negative-discrimination': 'Phân biệt âm — xem lại câu/đáp án',
  'low-discrimination': 'Phân biệt thấp',
  'high-blank': 'Nhiều bỏ trống',
  'distractor-dominant': 'Phương án nhiễu được chọn ngang/hơn đáp án đúng',
});

const clean = (v) => String(v ?? '').trim();
const normTfChar = (c) => {
  const t = clean(c).toUpperCase();
  return t === 'D' ? 'Đ' : t;
};
const SECTION_ORDER = { I: 0, II: 1, III: 2 };

function isWaiverExpected(section, expected) {
  if (!expected || expected === '*') return true;
  return section === 'III' && splitAccepted(expected).some((part) => clean(part) === '*');
}

function percentOf(result) {
  const max = Number(result?.max) || 0;
  return max > 0 ? ((Number(result?.score) || 0) / max) * 100 : 0;
}

function pearson(xs, ys) {
  const n = xs.length;
  if (n < 2) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  if (!dx2 || !dy2) return null;
  return round(num / Math.sqrt(dx2 * dy2), 4);
}

function popVariance(values) {
  const n = values.length;
  if (!n) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  return values.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
}

function canonicalNumeric(value) {
  const n = normalizeNum(value);
  return Number.isFinite(n) ? `n:${n}` : null;
}

function displayNumeric(canonical) {
  return canonical.slice(2).replace('.', ',');
}

/** Attempts từ detail đã chấm; trả Map rỗng nếu bài không có detail dùng được. */
function attemptsFromDetail(result) {
  const detail = result?.detail;
  const map = new Map();
  if (!detail || typeof detail !== 'object') return map;
  const put = (attempt) => map.set(`${attempt.section}:${attempt.qIndex}`, attempt);

  for (const item of Array.isArray(detail.part1) ? detail.part1 : []) {
    if (!item || item.skipped) continue;
    const expected = clean(item.expected);
    if (isWaiverExpected('I', expected)) continue;
    const got = clean(item.got);
    put({
      section: 'I',
      qIndex: Number(item.q) || 0,
      ok: !!item.ok,
      blank: !got,
      got,
      expected,
      choices: [...parseChoices(got)],
    });
  }

  for (const item of Array.isArray(detail.part2) ? detail.part2 : []) {
    if (!item || item.skipped) continue;
    const expected = clean(item.expected);
    if (!expected) continue;
    let ideas = (Array.isArray(item.ideas) ? item.ideas : [])
      .filter((idea) => clean(idea?.expected) && normTfChar(idea.expected) !== '*')
      .map((idea) => {
        const idx = Number(idea.i) || 0;
        const got = normTfChar(idea.got);
        return {
          index: idx,
          label: `Ý ${idx + 1}`,
          ok: !!idea.ok,
          got,
          expected: normTfChar(idea.expected),
          blank: !got,
        };
      });
    if (!ideas.length) {
      const gotChars = Array.isArray(item.got) ? item.got : String(item.got || '').split('');
      ideas = expected
        .split('')
        .map((e, idx) => {
          const ex = normTfChar(e);
          const g = normTfChar(gotChars[idx] || '');
          return { index: idx, label: `Ý ${idx + 1}`, ok: g === ex, got: g, expected: ex, blank: !g };
        })
        .filter((idea) => idea.expected !== '*');
    }
    const gotStr = Array.isArray(item.got) ? item.got.map((c) => clean(c)).join('') : clean(item.got);
    put({
      section: 'II',
      qIndex: Number(item.q) || 0,
      ok: ideas.length ? ideas.every((idea) => idea.ok) : !!item.ok,
      blank: !gotStr || (ideas.length > 0 && ideas.every((idea) => idea.blank)),
      got: gotStr,
      expected,
      ideas,
    });
  }

  for (const item of Array.isArray(detail.part3) ? detail.part3 : []) {
    if (!item || item.skipped) continue;
    const expected = clean(item.expected);
    if (isWaiverExpected('III', expected)) continue;
    const got = clean(item.got);
    put({
      section: 'III',
      qIndex: Number(item.q) || 0,
      ok: !!item.ok,
      blank: !got,
      got,
      expected,
    });
  }
  return map;
}

/** Attempts suy từ answers + đáp án của mã đề khi bài không lưu detail. */
function attemptsFromAnswers(exam, result) {
  const map = new Map();
  const key = exam?.keys?.[result?.code];
  if (!key) return map;
  const tolerance = Number(exam?.tolerance) || 0;
  const answers = result?.answers || {};
  const put = (attempt) => map.set(`${attempt.section}:${attempt.qIndex}`, attempt);

  (Array.isArray(key.part1) ? key.part1 : []).forEach((rawExpected, q) => {
    const expected = clean(rawExpected);
    if (isWaiverExpected('I', expected)) return;
    const got = clean(answers.part1?.[q] ?? '');
    put({
      section: 'I',
      qIndex: q,
      ok: choiceMatches(expected, got),
      blank: !got,
      got,
      expected,
      choices: [...parseChoices(got)],
    });
  });

  (Array.isArray(key.part2) ? key.part2 : []).forEach((rawExpected, q) => {
    const expected = clean(rawExpected);
    if (!expected) return;
    const gotRaw = Array.isArray(answers.part2?.[q])
      ? answers.part2[q]
      : String(answers.part2?.[q] ?? '').split('');
    const ideas = expected
      .split('')
      .map((e, idx) => {
        const ex = normTfChar(e);
        const g = normTfChar(gotRaw[idx] || '');
        return { index: idx, label: `Ý ${idx + 1}`, ok: g === ex, got: g, expected: ex, blank: !g };
      })
      .filter((idea) => idea.expected !== '*');
    const gotStr = gotRaw.map((c) => clean(c)).join('');
    put({
      section: 'II',
      qIndex: q,
      ok: ideas.length ? ideas.every((idea) => idea.ok) : false,
      blank: !gotStr || (ideas.length > 0 && ideas.every((idea) => idea.blank)),
      got: gotStr,
      expected,
      ideas,
    });
  });

  (Array.isArray(key.part3) ? key.part3 : []).forEach((rawExpected, q) => {
    const expected = clean(rawExpected);
    if (isWaiverExpected('III', expected)) return;
    const got = clean(answers.part3?.[q] ?? '');
    put({
      section: 'III',
      qIndex: q,
      ok: answerMatches(expected, got, tolerance),
      blank: !got,
      got,
      expected,
    });
  });
  return map;
}

function attemptsOf(exam, result) {
  const fromDetail = attemptsFromDetail(result);
  return fromDetail.size ? fromDetail : attemptsFromAnswers(exam, result);
}

/**
 * Phân tích từng câu của một kỳ thi từ các bài đã chấm.
 * @param {object} exam kỳ thi (có keys theo mã đề)
 * @param {Array} results bài đã chấm của kỳ thi (chỉ lấy bài có max > 0)
 * @returns {{items: Array, reliability: {alpha: number|null, itemCount: number, studentCount: number}, studentCount: number}}
 */
export function analyzeItems(exam, results = []) {
  const scored = (results || []).filter((r) => r && Number(r.max) > 0);
  const attemptsByStudent = scored.map((r) => attemptsOf(exam, r));
  const percents = scored.map(percentOf);

  const keySet = new Set();
  for (const map of attemptsByStudent) for (const k of map.keys()) keySet.add(k);
  const sortedKeys = [...keySet].sort((a, b) => {
    const [sa, qa] = a.split(':');
    const [sb, qb] = b.split(':');
    return SECTION_ORDER[sa] - SECTION_ORDER[sb] || Number(qa) - Number(qb);
  });

  const ranked = scored
    .map((_, i) => i)
    .sort((a, b) => percents[b] - percents[a] || a - b);
  const groupSize = Math.max(1, Math.floor(scored.length * 0.27));
  const upperIdx = new Set(ranked.slice(0, groupSize));
  const lowerIdx = new Set(scored.length >= 2 ? ranked.slice(-groupSize) : []);

  const items = sortedKeys.map((key) => {
    const [section, qPart] = key.split(':');
    const qIndex = Number(qPart);
    let total = 0;
    let correct = 0;
    let blankCount = 0;
    let upperTotal = 0;
    let upperCorrect = 0;
    let lowerTotal = 0;
    let lowerCorrect = 0;
    const binary = [];
    const binaryPercents = [];
    const choiceCounts = new Map();
    let correctChoices = [];
    let expectedForItem = '';
    const ideaAgg = new Map();
    let ideaCorrect = 0;
    let ideaTotal = 0;
    const groupCounts = new Map();

    scored.forEach((_, si) => {
      const attempt = attemptsByStudent[si].get(key);
      if (!attempt) return;
      total += 1;
      if (attempt.ok) correct += 1;
      if (attempt.blank) blankCount += 1;
      if (!expectedForItem) expectedForItem = attempt.expected;
      binary.push(attempt.ok ? 1 : 0);
      binaryPercents.push(percents[si]);
      if (upperIdx.has(si)) {
        upperTotal += 1;
        if (attempt.ok) upperCorrect += 1;
      }
      if (lowerIdx.has(si)) {
        lowerTotal += 1;
        if (attempt.ok) lowerCorrect += 1;
      }

      if (section === 'I') {
        if (!correctChoices.length) correctChoices = [...parseChoices(attempt.expected)];
        for (const ch of attempt.choices || []) {
          choiceCounts.set(ch, (choiceCounts.get(ch) || 0) + 1);
        }
      } else if (section === 'II') {
        for (const idea of attempt.ideas || []) {
          ideaTotal += 1;
          if (idea.ok) ideaCorrect += 1;
          if (!ideaAgg.has(idea.index)) {
            ideaAgg.set(idea.index, {
              index: idea.index,
              label: idea.label,
              total: 0,
              wrongCount: 0,
              blankCount: 0,
              gotCounts: new Map(),
            });
          }
          const agg = ideaAgg.get(idea.index);
          agg.total += 1;
          if (idea.blank) agg.blankCount += 1;
          if (!idea.ok) {
            agg.wrongCount += 1;
            if (!idea.blank) agg.gotCounts.set(idea.got, (agg.gotCounts.get(idea.got) || 0) + 1);
          }
        }
      } else if (section === 'III') {
        const got = clean(attempt.got);
        if (got) {
          const canonical = canonicalNumeric(got);
          const gk = canonical || `s:${got}`;
          if (!groupCounts.has(gk)) {
            groupCounts.set(gk, {
              answer: canonical ? displayNumeric(canonical) : got,
              count: 0,
              canonical: gk,
            });
          }
          groupCounts.get(gk).count += 1;
        }
      }
    });

    const difficulty = total ? round(correct / total, 4) : null;
    const blankRate = total ? round(blankCount / total, 4) : null;
    const discrimination =
      upperTotal && lowerTotal
        ? round(upperCorrect / upperTotal - lowerCorrect / lowerTotal, 4)
        : null;
    const pointBiserial = pearson(binary, binaryPercents);

    const item = {
      section,
      qIndex,
      label: `${section}.${qIndex + 1}`,
      total,
      correct,
      difficulty,
      blankCount,
      blankRate,
      discrimination,
      pointBiserial,
      flags: [],
    };

    let mostCommonWrong = null;
    if (section === 'I') {
      const choices = {};
      for (const ch of [...choiceCounts.keys()].sort()) {
        const count = choiceCounts.get(ch);
        choices[ch] = { count, rate: total ? round(count / total, 4) : null };
      }
      item.choices = choices;
      item.correctChoices = correctChoices;
      let bestWrong = null;
      for (const [ch, count] of choiceCounts.entries()) {
        if (correctChoices.includes(ch)) continue;
        if (!bestWrong || count > bestWrong.count || (count === bestWrong.count && ch < bestWrong.choice)) {
          bestWrong = { choice: ch, count };
        }
      }
      mostCommonWrong = bestWrong;
      item.mostCommonWrong = mostCommonWrong;
    } else if (section === 'II') {
      item.partialRate = ideaTotal ? round(ideaCorrect / ideaTotal, 4) : null;
      item.ideas = [...ideaAgg.values()]
        .sort((a, b) => a.index - b.index)
        .map((agg) => {
          let wrong = null;
          for (const [got, count] of agg.gotCounts.entries()) {
            if (!wrong || count > wrong.count || (count === wrong.count && got < wrong.got)) {
              wrong = { got, count };
            }
          }
          return {
            index: agg.index,
            label: agg.label,
            total: agg.total,
            wrongCount: agg.wrongCount,
            blankCount: agg.blankCount,
            correctRate: agg.total ? round((agg.total - agg.wrongCount) / agg.total, 4) : null,
            mostCommonWrong: wrong,
          };
        });
    } else if (section === 'III') {
      const accepted = splitAccepted(expectedForItem);
      const expectedCanonical =
        canonicalNumeric(accepted[0] || '') || `s:${clean(accepted[0] || '')}`;
      const groupsAll = [...groupCounts.values()].sort(
        (a, b) => b.count - a.count || a.answer.localeCompare(b.answer)
      );
      item.groups = groupsAll.map(({ answer, count }) => ({ answer, count }));
      const wrongGroups = groupsAll.filter((g) => g.canonical !== expectedCanonical);
      mostCommonWrong = wrongGroups.length
        ? { answer: wrongGroups[0].answer, count: wrongGroups[0].count }
        : null;
      item.mostCommonWrong = mostCommonWrong;
    }

    if (difficulty !== null && difficulty < 0.2) item.flags.push('too-hard');
    if (difficulty !== null && difficulty > 0.95) item.flags.push('too-easy');
    if (discrimination !== null && discrimination < 0) item.flags.push('negative-discrimination');
    else if (discrimination !== null && discrimination < 0.15 && total >= 5) {
      item.flags.push('low-discrimination');
    }
    if (blankRate !== null && blankRate > 0.25) item.flags.push('high-blank');
    if (
      section === 'I' && mostCommonWrong && total >= 5 && correct > 0
      && mostCommonWrong.count >= correct
    ) {
      item.flags.push('distractor-dominant');
    }
    return item;
  });

  // Cronbach alpha trên các câu đúng/sai (1/0), chỉ với học sinh đủ mọi câu.
  const completeRows = [];
  for (let si = 0; si < scored.length; si += 1) {
    const row = [];
    let complete = true;
    for (const key of sortedKeys) {
      const attempt = attemptsByStudent[si].get(key);
      if (!attempt) {
        complete = false;
        break;
      }
      row.push(attempt.ok ? 1 : 0);
    }
    if (complete && row.length) completeRows.push(row);
  }
  let alpha = null;
  const k = sortedKeys.length;
  if (k >= 2 && completeRows.length >= 2) {
    const itemVarSum = items.reduce((sum, item, idx) => {
      const col = completeRows.map((row) => row[idx]);
      return sum + popVariance(col);
    }, 0);
    const totalVar = popVariance(completeRows.map((row) => row.reduce((a, b) => a + b, 0)));
    alpha = totalVar > 0 ? round((k / (k - 1)) * (1 - itemVarSum / totalVar), 4) : null;
  }

  return {
    items,
    reliability: { alpha, itemCount: k, studentCount: completeRows.length },
    studentCount: scored.length,
  };
}
