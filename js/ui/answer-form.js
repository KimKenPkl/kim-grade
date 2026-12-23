/**
 * Form nhập/soát đáp án của một bài: Phần I (A–D), Phần II (Đ/S), Phần III (số).
 * Dùng chung cho màn quét (rà soát kết quả OMR) và màn sửa bài.
 */

import { el, clear, fmtNum } from './common.js';
import { LETTERS } from '../layout.js';
import { answerMatches, choiceMatches, parseChoices, splitAccepted } from '../grader.js';

const TF = ['Đ', 'S'];

export function createAnswerForm({ sections, answers = {}, key = null, flags = [], onChange = null, showKey = false, base = null, choices = LETTERS }) {
  const off2 = base?.part2 ?? sections.part1.count;
  const off3 = base?.part3 ?? sections.part1.count + sections.part2.count;
  const no2 = (q) => off2 + q + 1;
  const no3 = (q) => off3 + q + 1;

  const model = {
    part1: Array.from({ length: sections.part1.count }, (_, i) => String(answers.part1?.[i] ?? '')),
    part2: Array.from({ length: sections.part2.count }, (_, q) =>
      Array.from({ length: sections.part2.ideas }, (_, i) => String(answers.part2?.[q]?.[i] ?? ''))
    ),
    part3: Array.from({ length: sections.part3.count }, (_, i) => String(answers.part3?.[i] ?? '')),
  };

  const flagKeys = new Set(
    (flags || []).map((f) => {
      const parts = String(f.key || '').split('|');
      return `${parts[0]}|${parts[1]}|${parts[2] ?? '0'}`;
    })
  );

  let keyVisible = !!showKey;
  const root = el('div', { class: 'answer-form' });

  const emit = () => {
    if (keyVisible) root.classList.add('show-key');
    onChange?.(getAnswers());
  };

  function toggle1(q, ch) {
    const picked = parseChoices(model.part1[q]);
    model.part1[q] = picked.includes(ch) ? picked.replace(ch, '') : parseChoices(picked + ch);
    const row = root.querySelector(`[data-row="part1|${q}"]`);
    if (row) {
      row.querySelectorAll('.bub').forEach((b) => {
        const on = model.part1[q].includes(b.textContent);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      row.querySelector('.af-picked').textContent = pickedLabel(q);
      const hint = row.querySelector('.key-hint');
      if (hint && key?.part1?.[q]) {
        hint.classList.toggle('hit', choiceMatches(key.part1[q], model.part1[q]));
        hint.classList.toggle('miss', !!model.part1[q] && !choiceMatches(key.part1[q], model.part1[q]));
      }
    }
    emit();
  }

  function pickedLabel(q) {
    const picked = parseChoices(model.part1[q]);
    return picked.length > 1 ? `Đã chọn ${[...picked].join(' + ')}` : '';
  }

  function toggle2(q, i, ch) {
    model.part2[q][i] = model.part2[q][i] === ch ? '' : ch;
    const row = root.querySelector(`[data-row="part2|${q}"]`);
    if (row) {
      row.querySelectorAll(`.tf-group[data-i="${i}"] .bub`).forEach((b) => b.classList.toggle('on', b.textContent === model.part2[q][i]));
      const hint = row.querySelector('.key-hint');
      if (hint && key?.part2?.[q]) {
        hint.classList.toggle('hit', (key.part2[q][i] || '') === model.part2[q][i] && !!model.part2[q][i]);
        hint.classList.toggle('miss', !!model.part2[q][i] && key.part2[q][i] !== '*' && (key.part2[q][i] || '') !== model.part2[q][i]);
      }
    }
    emit();
  }

  function render() {
    clear(root);
    root.classList.toggle('show-key', keyVisible);

    // ---------------- Phần I
    if (sections.part1.count > 0) {
      const sec = el('section', { class: 'af-sec' });
      sec.append(
        el(
          'div',
          { class: 'af-head' },
          el('h4', { text: 'Phần I — Trắc nghiệm' }),
          el('span', {
            class: 'af-count',
            text: `${sections.part1.count} câu · ${fmtNum(sections.part1.pointsEach)} điểm/câu`,
          })
        )
      );

      const grid = el('div', { class: `af-grid${sections.part1.count > 40 ? ' dense' : ''}` });
      for (let q = 0; q < sections.part1.count; q += 1) {
        const row = el('div', { class: 'af-row', dataset: { row: `part1|${q}` }, style: { flexWrap: 'wrap' } });
        if (flagKeys.has(`part1|${q}|0`)) row.classList.add('flagged');

        row.append(el('span', { class: 'af-q', text: String(q + 1) }));

        const opts = el('div', { class: 'af-opts' });
        choices.forEach((ch) => {
          const on = parseChoices(model.part1[q]).includes(ch);
          opts.append(
            el('button', {
              type: 'button',
              class: `bub${on ? ' on' : ''}`,
              text: ch,
              'aria-label': `Câu ${q + 1} chọn ${ch}`,
              'aria-pressed': String(on),
              onclick: () => toggle1(q, ch),
            })
          );
        });
        row.append(opts);
        row.append(el('small', { class: 'af-picked', 'aria-live': 'polite', text: pickedLabel(q) }));

        const k = key?.part1?.[q];
        if (k) {
          const hint = el('span', { class: 'key-hint', text: k === '*' ? 'Sai đề · đủ điểm' : [...parseChoices(k)].join(' / ') });
          if (model.part1[q] || k === '*') {
            hint.classList.add(choiceMatches(k, model.part1[q]) ? 'hit' : 'miss');
          }
          row.append(hint);
        }
        grid.append(row);
      }
      sec.append(grid);
      root.append(sec);
    }

    // ---------------- Phần II
    if (sections.part2.count > 0) {
      const sec = el('section', { class: 'af-sec' });
      sec.append(
        el(
          'div',
          { class: 'af-head' },
          el('h4', { text: 'Phần II — Đúng / Sai' }),
          el('span', {
            class: 'af-count',
            text: `${sections.part2.count} câu · thang ${(sections.part2.points || []).join(' · ')}`,
          })
        )
      );

      for (let q = 0; q < sections.part2.count; q += 1) {
        const row = el('div', { class: 'af-row af-row-tf', dataset: { row: `part2|${q}` } });
        if (flagKeys.has(`part2|${q}|0`)) row.classList.add('flagged');

        row.append(el('span', { class: 'af-q', text: String(no2(q)) }));

        const wrap = el('div', { class: 'af-tf' });
        for (let i = 0; i < sections.part2.ideas; i += 1) {
          const group = el('div', { class: 'tf-group', dataset: { i: String(i) } });
          group.append(el('span', { class: 'tf-label', text: `${String.fromCharCode(97 + i)})` }));
          TF.forEach((ch) => {
            const on = model.part2[q][i] === ch;
            group.append(
              el('button', {
                type: 'button',
                class: `bub bub-tf${on ? ' on' : ''}`,
                text: ch,
                'aria-label': `Câu ${no2(q)} ý ${String.fromCharCode(97 + i)} chọn ${ch}`,
                onclick: () => toggle2(q, i, ch),
              })
            );
          });
          wrap.append(group);
        }
        row.append(wrap);

        const k = key?.part2?.[q];
        if (k) {
          const hint = el('span', { class: 'key-hint', text: k });
          row.append(hint);
        }
        sec.append(row);
      }
      root.append(sec);
    }

    // ---------------- Phần III
    if (sections.part3.count > 0) {
      const sec = el('section', { class: 'af-sec' });
      sec.append(
        el(
          'div',
          { class: 'af-head' },
          el('h4', { text: 'Phần III — Trả lời ngắn' }),
          el('span', {
            class: 'af-count',
            text: `${sections.part3.count} câu · ${fmtNum(sections.part3.pointsEach)} điểm/câu`,
          })
        )
      );

      for (let q = 0; q < sections.part3.count; q += 1) {
        const row = el('div', { class: 'af-row af-row-short', dataset: { row: `part3|${q}` } });
        if (flagKeys.has(`part3|${q}|0`)) row.classList.add('flagged');
        row.append(el('span', { class: 'af-q', text: String(no3(q)) }));

        const input = el('input', {
          type: 'text',
          class: 'af-input',
          inputmode: 'decimal',
          autocomplete: 'off',
          spellcheck: 'false',
          placeholder: 'kết quả',
          value: model.part3[q],
          'aria-label': `Câu ${no3(q)} trả lời ngắn`,
        });
        input.addEventListener('input', () => {
          model.part3[q] = input.value;
          emit();
        });
        row.append(input);

        const k = key?.part3?.[q];
        if (k) {
          const waiver = splitAccepted(k).includes('*');
          const hint = el('span', { class: 'key-hint', text: waiver ? 'Sai đề · đủ điểm' : k });
          if (waiver || model.part3[q]) {
            hint.classList.add(waiver || answerMatches(k, model.part3[q]) ? 'hit' : 'miss');
          }
          row.append(hint);
        }
        sec.append(row);
      }
      root.append(sec);
    }
  }

  function getAnswers() {
    return {
      part1: model.part1.slice(),
      part2: model.part2.map((r) => r.slice()),
      part3: model.part3.slice(),
    };
  }

  function setAnswers(next) {
    model.part1 = Array.from({ length: sections.part1.count }, (_, i) => String(next?.part1?.[i] ?? ''));
    model.part2 = Array.from({ length: sections.part2.count }, (_, q) =>
      Array.from({ length: sections.part2.ideas }, (_, i) => String(next?.part2?.[q]?.[i] ?? ''))
    );
    model.part3 = Array.from({ length: sections.part3.count }, (_, i) => String(next?.part3?.[i] ?? ''));
    render();
  }

  function setKeyVisible(next) {
    keyVisible = !!next;
    root.classList.toggle('show-key', keyVisible);
  }

  function focusFlag(flagKey) {
    const parts = String(flagKey || '').split('|');
    const sel = `[data-row="${parts[0]}|${parts[1]}"]`;
    const row = root.querySelector(sel);
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('pulse');
    void row.offsetWidth;
    row.classList.add('pulse');
    setTimeout(() => row.classList.remove('pulse'), 1600);
  }

  render();

  return { root, getAnswers, setAnswers, setKeyVisible, focusFlag };
}
