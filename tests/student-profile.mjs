import assert from 'node:assert/strict';
import { gradeResult } from '../js/grader.js';
import { state } from '../js/state.js';
import {
  buildStudentProfile,
  collectStudentRecords,
  findRecurringErrors,
  profileForSubject,
  RECURRING_MIN_EXAMS,
  RECURRING_MIN_PART_RATE,
  renderStudents,
  subjectForResult,
  subjectSummaries,
  summarizeRecords,
} from '../js/ui/students.js';

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('ok    ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('FAIL  ' + name + '\n      ' + (err?.stack || err?.message || err));
  }
}

const SECTIONS = {
  part1: { count: 4, pointsEach: 0.25 },
  part2: { count: 2, ideas: 4, points: [0.1, 0.25, 0.5, 1] },
  part3: { count: 2, pointsEach: 0.25, digits: 4 },
};
const BASE_KEYS = {
  part1: ['A', 'B', 'C', 'D'],
  part2: ['ĐSĐS', 'SĐSĐ'],
  part3: ['1,5', '2'],
};

function makeExam({ id, name = id, createdAt, central = false, subjectNames, subject, keys = BASE_KEYS, subjectByCode, sections = SECTIONS }) {
  return {
    id,
    name,
    createdAt,
    sections,
    keys: subjectByCode || { '0111': keys, '0201': keys },
    ...(central ? { central: true, subjectNames: subjectNames || {} } : {}),
    ...(subject ? { subject } : {}),
  };
}

function allCorrect() {
  return {
    part1: ['A', 'B', 'C', 'D'],
    part2: [
      ['Đ', 'S', 'Đ', 'S'],
      ['S', 'Đ', 'S', 'Đ'],
    ],
    part3: ['1,5', '2'],
  };
}

function graded(exam, id, sbd, code, answers, extra = {}) {
  const g = gradeResult(exam, code, answers);
  return {
    id,
    examId: exam.id,
    sbd,
    code,
    answers,
    score: g.score,
    max: g.max,
    detail: g.detail,
    correct: g.correct,
    createdAt: `${exam.createdAt}T08:00:00.000Z`,
    ...extra,
  };
}

// ---------------------------------------------------------------- subject

test('Hồ sơ: gán môn theo mã đề chấm tập trung, môn kỳ thi hoặc "Chung"', () => {
  const central = { central: true, subjectNames: { '01': 'Toán', '02': '' } };
  assert.equal(subjectForResult(central, { code: '0111' }), 'Toán');
  assert.equal(subjectForResult(central, { code: '0299' }), 'Môn 02');
  assert.equal(subjectForResult(central, { code: '9999' }), 'Môn 99');
  assert.equal(subjectForResult(central, { code: '' }), 'Chung');
  assert.equal(subjectForResult({}, { code: '101' }), 'Chung');
  assert.equal(subjectForResult({ subject: 'Hóa học' }, { code: '101' }), 'Hóa học');
  assert.equal(subjectForResult({ subject: 'Toán', central: true, subjectNames: {} }, { code: '0201' }), 'Môn 02');
  assert.equal(subjectForResult({}, { code: '101', subject: 'Vật lí' }), 'Vật lí');
  assert.equal(subjectForResult(null, null), 'Chung');
});

// ---------------------------------------------------------------- collect / longitudinal

test('Hồ sơ: gom bài theo SBD (kể cả studentId), sắp xếp theo thời gian, quy về thang 10', () => {
  const student = { id: 'stu1', name: 'Nguyễn Văn A', sbd: '0123' };
  const examJan = makeExam({ id: 'ex1', name: 'Kiểm tra tháng 1', createdAt: '2026-01-10T07:00:00.000Z' });
  const examMar = makeExam({ id: 'ex2', name: 'Kiểm tra tháng 3', createdAt: '2026-03-10T07:00:00.000Z', subject: 'Hóa học' });
  const results = [
    { id: 'r_mar', examId: 'ex2', sbd: '0123', code: '101', score: 6, max: 8, createdAt: '2026-03-11T08:00:00.000Z' },
    { id: 'r_other', examId: 'ex1', sbd: '9999', code: '101', score: 7, max: 10, createdAt: '2026-01-11T08:00:00.000Z' },
    { id: 'r_jan', examId: 'ex1', sbd: ' 0123 ', code: '101', score: 7, max: 10, createdAt: '2026-01-11T08:00:00.000Z' },
    { id: 'r_ghost', examId: 'missing', sbd: '0123', code: '', score: 0, max: 0, createdAt: '2026-02-01T08:00:00.000Z' },
    { id: 'r_idmatch', studentId: 'stu1', sbd: '', examId: 'ex1', code: '101', score: 5, max: 10, createdAt: '2026-01-12T08:00:00.000Z' },
    { id: 'r_jan', examId: 'ex1', sbd: '0123', code: '101', score: 1, max: 10, createdAt: '2026-01-12T08:00:00.000Z' },
  ];
  const records = collectStudentRecords(student, { results, exams: [examMar, examJan] });
  assert.deepEqual(records.map((r) => r.resultId), ['r_jan', 'r_idmatch', 'r_ghost', 'r_mar']);
  const jan = records[0];
  assert.equal(jan.examName, 'Kiểm tra tháng 1');
  assert.equal(jan.subject, 'Chung');
  assert.equal(jan.score10, 7);
  const mar = records[3];
  assert.equal(mar.subject, 'Hóa học');
  assert.equal(mar.score10, 7.5); // 6/8 → 7,5
  assert.equal(mar.examName, 'Kiểm tra tháng 3');
  const ghost = records[2];
  assert.equal(ghost.score10, null);
  assert.equal(ghost.examName, 'Kỳ thi không còn trong dữ liệu');
  assert.equal(collectStudentRecords({ id: 'stu1', sbd: '' }, { results })[0].resultId, 'r_idmatch');
  assert.equal(collectStudentRecords(null, { results }).length, 0);
});

// ---------------------------------------------------------------- profile summary & subjects

function buildFixture() {
  const student = { id: 'stu1', name: 'Nguyễn Văn A', sbd: '0123', className: '12A1', room: '11' };
  const examT1 = makeExam({
    id: 'ex-t1',
    name: 'Khảo sát Toán tháng 1',
    createdAt: '2026-01-10T07:00:00.000Z',
    central: true,
    subjectNames: { '01': 'Toán', '02': 'Vật lí' },
  });
  const examT2 = makeExam({
    id: 'ex-t2',
    name: 'Khảo sát Toán tháng 2',
    createdAt: '2026-02-10T07:00:00.000Z',
    central: true,
    subjectNames: { '01': 'Toán', '02': 'Vật lí' },
  });
  const examL1 = makeExam({
    id: 'ex-l1',
    name: 'Khảo sát Vật lí tháng 3',
    createdAt: '2026-03-10T07:00:00.000Z',
    central: true,
    subjectNames: { '01': 'Toán', '02': 'Vật lí' },
  });

  const t1Answers = allCorrect();
  t1Answers.part1 = ['B', 'B', 'C', 'D']; // sai I.1
  t1Answers.part3 = ['9', '2']; // sai III.1

  const t2Answers = allCorrect();
  t2Answers.part1 = ['C', 'B', 'C', 'D']; // sai I.1 (chọn khác)
  t2Answers.part2 = [
    ['Đ', 'Đ', 'Đ', 'S'], // câu II.1 sai ý 2
    ['S', 'S', 'S', 'Đ'], // câu II.2 sai ý 2
  ];
  t2Answers.part3 = ['7', '2']; // sai III.1

  const l1Answers = allCorrect();

  const results = [
    graded(examL1, 'r-l1', '0123', '0201', l1Answers), // 10 điểm
    graded(examT1, 'r-t1', '0123', '0111', t1Answers), // 3/3,5 → 8,57
    graded(examT2, 'r-t2', '0123', '0111', t2Answers), // 2/3,5 → 5,71
  ];
  return { student, exams: [examL1, examT2, examT1], results };
}

test('Hồ sơ: tổng hợp điểm dài hạn, thống kê theo môn và lọc theo môn', () => {
  const { student, exams, results } = buildFixture();
  const profile = buildStudentProfile(student, { results, exams });
  assert.equal(profile.records.length, 3);
  assert.deepEqual(profile.records.map((r) => r.resultId), ['r-t1', 'r-t2', 'r-l1']);
  assert.equal(profile.summary.average10, 8.09);
  assert.equal(profile.summary.latest10, 10);
  assert.equal(profile.summary.best10, 10);
  assert.equal(profile.summary.change10, 4.29);
  assert.equal(profile.subjects.length, 2);
  const toan = profile.subjects.find((s) => s.subject === 'Toán');
  const ly = profile.subjects.find((s) => s.subject === 'Vật lí');
  assert.equal(toan.count, 2);
  assert.equal(toan.average10, 7.14);
  assert.equal(toan.latest10, 5.71);
  assert.equal(toan.best10, 8.57);
  assert.equal(toan.change10, -2.86);
  assert.equal(ly.count, 1);
  assert.equal(ly.average10, 10);
  assert.equal(ly.change10, null);
  assert.deepEqual(collectStudentRecords(student, { results, exams }).map((r) => r.resultId), ['r-t1', 'r-t2', 'r-l1']);
  // Một bài không có điểm (max = 0) vẫn còn trong diễn tiến nhưng không kéo điểm trung bình.
  const withUnscored = [
    ...results,
    { id: 'r-bad', examId: exams[0].id, sbd: '0123', code: '0201', score: 0, max: 0, createdAt: '2026-04-01T08:00:00.000Z' },
  ];
  const profile2 = buildStudentProfile(student, { results: withUnscored, exams });
  assert.equal(profile2.records.length, 4);
  assert.equal(profile2.summary.scoredCount, 3);
  assert.equal(profile2.summary.average10, 8.09);
  // Lọc theo môn chỉ đổi phần đang xem, vẫn giữ bảng môn đầy đủ.
  const onlyLy = profileForSubject(profile, 'Vật lí');
  assert.equal(onlyLy.records.length, 1);
  assert.equal(onlyLy.summary.average10, 10);
  assert.equal(onlyLy.recurring.length, 0);
  assert.equal(onlyLy.subjects.length, 2);
  const all = profileForSubject(profile, '');
  assert.equal(all.summary.average10, 8.09);
  assert.equal(all.records.length, 3);
  assert.deepEqual(subjectSummaries(profile.records).map((s) => s.subject).sort(), ['Toán', 'Vật lí'].sort());
  assert.equal(summarizeRecords('Trống', []).average10, null);
});

test('Hồ sơ: lỗi lặp lại kèm bằng chứng (câu, ý Đúng/Sai và phần yếu) theo từng môn', () => {
  const { student, exams, results } = buildFixture();
  const profile = buildStudentProfile(student, { results, exams });
  const questions = profile.recurring.filter((item) => item.kind === 'question');
  const parts = profile.recurring.filter((item) => item.kind === 'part');

  assert.equal(RECURRING_MIN_EXAMS, 2);
  assert.equal(RECURRING_MIN_PART_RATE, 0.25);

  const i1 = questions.find((item) => item.subject === 'Toán' && item.label === 'I.1');
  assert.ok(i1, 'phải có lỗi lặp lại câu I.1 môn Toán');
  assert.equal(i1.wrongExams, 2);
  assert.equal(i1.totalExams, 2);
  assert.equal(i1.wrongCount, 2);
  assert.equal(i1.errorRate, 1);
  assert.equal(i1.blankOnly, false);
  assert.equal(i1.evidence.length, 2);
  assert.deepEqual(i1.evidence.map((e) => [e.examName, e.got, e.expected, e.blank]), [
    ['Khảo sát Toán tháng 1', 'B', 'A', false],
    ['Khảo sát Toán tháng 2', 'C', 'A', false],
  ]);

  const iii1 = questions.find((item) => item.subject === 'Toán' && item.label === 'III.1');
  assert.ok(iii1);
  assert.deepEqual(iii1.evidence.map((e) => e.got), ['9', '7']);

  // II.1 chỉ sai ý 2 ở bài tháng 2 (bài tháng 1 đúng) nên chưa phải lỗi lặp lại.
  assert.equal(questions.some((item) => item.subject === 'Toán' && item.label === 'II.1'), false);

  // II.2 chỉ sai ở một bài nên không phải lỗi lặp lại; câu đúng cả 2 bài cũng không có.
  assert.equal(questions.some((item) => item.label === 'II.2'), false);
  assert.equal(questions.some((item) => item.label === 'I.2'), false);
  // Không có lỗi nào của môn Vật lí (bài đạt 10/10).
  assert.equal([...questions, ...parts].some((item) => item.subject === 'Vật lí'), false);

  const partIII = parts.find((item) => item.subject === 'Toán' && item.section === 'III');
  assert.ok(partIII, 'phần III sai 2/4 câu qua 2 bài phải được ghi nhận');
  assert.equal(partIII.total, 4);
  assert.equal(partIII.wrong, 2);
  assert.equal(partIII.errorRate, 0.5);
  assert.equal(partIII.wrongExams, 2);
  assert.equal(partIII.evidence.length, 2);
  assert.deepEqual(partIII.evidence.map((e) => [e.wrong, e.total, e.wrongLabels]), [
    [1, 2, ['III.1']],
    [1, 2, ['III.1']],
  ]);
  // Phần II chỉ sai ở bài tháng 2 (2 câu) nên chưa đạt ngưỡng "sai ở >= 2 bài".
  assert.equal(parts.some((item) => item.subject === 'Toán' && item.section === 'II'), false);

  // Câu hỏi lặp lại đứng trước phần yếu.
  const firstPartIndex = profile.recurring.findIndex((item) => item.kind === 'part');
  const lastQuestionIndex = profile.recurring.map((item) => item.kind).lastIndexOf('question');
  assert.ok(lastQuestionIndex < firstPartIndex);
});

test('Hồ sơ: bỏ câu sai đề, câu không dùng, câu bỏ trống; ghi nhận bỏ trống lặp lại', () => {
  const keys = { part1: ['*', 'A', '', 'B'], part2: [], part3: ['*', '2'] };
  const exam = makeExam({ id: 'ex-waiver', name: 'Đề có câu sai đề', createdAt: '2026-04-01T07:00:00.000Z', keys, subjectByCode: { '0111': keys } });
  const student = { id: 'stu2', name: 'B', sbd: '555' };
  const emptyAnswers = { part1: ['', '', '', ''], part2: [[], []], part3: ['', ''] };
  const r1 = graded(exam, 'r-w1', '555', '0111', emptyAnswers);
  const r2 = graded(exam, 'r-w2', '555', '0111', emptyAnswers, { createdAt: '2026-04-02T08:00:00.000Z' });
  // Cùng examId hai lần → chỉ tính 1 bài khác nhau, không đủ điều kiện lặp lại.
  assert.equal(findRecurringErrors(collectStudentRecords(student, { results: [r1, r2], exams: [exam] })).length, 0);

  const exam2 = makeExam({ id: 'ex-waiver-2', name: 'Đề có câu sai đề 2', createdAt: '2026-05-01T07:00:00.000Z', keys, subjectByCode: { '0111': keys } });
  const r3 = graded(exam2, 'r-w3', '555', '0111', emptyAnswers);
  const records = collectStudentRecords(student, { results: [r1, r3], exams: [exam, exam2] });
  const recurring = findRecurringErrors(records);
  const questions = recurring.filter((item) => item.kind === 'question');
  assert.deepEqual(questions.map((item) => item.label).sort(), ['I.2', 'I.4', 'III.2']);
  // Câu I.1, III.1 sai đề (miễn điểm) và I.3 không dùng trong bảng đáp án không bị tính là lỗi.
  assert.equal(questions.some((item) => item.label === 'I.1' || item.label === 'I.3' || item.label === 'III.1'), false);
  assert.equal(questions.every((item) => item.blankOnly === true), true);
  assert.equal(questions.every((item) => item.evidence.every((ev) => ev.blank && ev.got === '')), true);
});

test('Hồ sơ: không gộp lỗi giữa các môn khác nhau và áp ngưỡng phần yếu', () => {
  const student = { id: 'stu3', name: 'C', sbd: '777' };
  const examToan = makeExam({
    id: 'ex-toan',
    name: 'Toán',
    createdAt: '2026-01-01T07:00:00.000Z',
    central: true,
    subjectNames: { '01': 'Toán', '02': 'Vật lí' },
  });
  const examLy = makeExam({
    id: 'ex-ly',
    name: 'Lý',
    createdAt: '2026-02-01T07:00:00.000Z',
    central: true,
    subjectNames: { '01': 'Toán', '02': 'Vật lí' },
  });
  const wrong = allCorrect();
  wrong.part1 = ['D', 'B', 'C', 'D']; // chỉ sai I.1
  const rToan = graded(examToan, 'r-toan', '777', '0111', wrong);
  const rLy = graded(examLy, 'r-ly', '777', '0201', wrong);
  const separate = findRecurringErrors(collectStudentRecords(student, { results: [rToan, rLy], exams: [examToan, examLy] }));
  // Cùng vị trí I.1 sai ở 2 môn khác nhau nhưng mỗi môn chỉ 1 bài → không được gộp thành lỗi lặp lại.
  assert.equal(separate.length, 0);

  // 8 câu phần I, sai 1 câu mỗi bài (2/16 = 12,5% < 25%) → có lỗi vị trí câu nhưng không có phần yếu.
  const bigSections = {
    part1: { count: 8, pointsEach: 0.125 },
    part2: { count: 0, ideas: 0, points: [] },
    part3: { count: 0, pointsEach: 0, digits: 0 },
  };
  const bigKeys = { part1: ['A', 'B', 'C', 'D', 'A', 'B', 'C', 'D'], part2: [], part3: [] };
  const e1 = makeExam({ id: 'b1', name: 'Lớn 1', createdAt: '2026-03-01T07:00:00.000Z', sections: bigSections, keys: bigKeys, subjectByCode: { '0111': bigKeys } });
  const e2 = makeExam({ id: 'b2', name: 'Lớn 2', createdAt: '2026-04-01T07:00:00.000Z', sections: bigSections, keys: bigKeys, subjectByCode: { '0111': bigKeys } });
  const answers = { part1: ['B', 'B', 'C', 'D', 'A', 'B', 'C', 'D'], part2: [], part3: [] };
  const b1 = graded(e1, 'rb1', '777', '0111', answers);
  const b2 = graded(e2, 'rb2', '777', '0111', answers);
  const rec = findRecurringErrors(collectStudentRecords(student, { results: [b1, b2], exams: [e1, e2] }));
  assert.equal(rec.filter((item) => item.kind === 'question').length, 1);
  assert.equal(rec.filter((item) => item.kind === 'part').length, 0);
});

// ---------------------------------------------------------------- UI smoke (DOM tối giản)

class FakeClassList {
  add() {}
  remove() {}
  toggle() {}
}

class FakeNode {
  constructor(tag = '') {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.dataset = {};
    this.style = {};
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this._text = '';
    this.className = '';
    this.value = '';
    this.innerHTML = '';
  }
  append(...nodes) {
    for (const node of nodes.flat(Infinity)) {
      if (node == null || node === false) continue;
      const child = typeof node === 'string' || typeof node === 'number' ? new FakeText(String(node)) : node;
      child.parentNode = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(key, value) {
    this.attrs[key] = String(value);
  }
  getAttribute(key) {
    return this.attrs[key] ?? null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    for (const fn of this.listeners.get(type) || []) fn({ target: this, ...event });
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  get textContent() {
    return this.children.length ? this.children.map((child) => child.textContent).join('') : this._text;
  }
  set textContent(value) {
    this.children = [];
    this._text = String(value ?? '');
  }
}

class FakeText extends FakeNode {
  constructor(text) {
    super('#text');
    this._text = text;
  }
}

function installFakeDom() {
  const modalRoot = new FakeNode('div');
  const toastRoot = new FakeNode('div');
  const body = new FakeNode('body');
  globalThis.Node = FakeNode;
  globalThis.requestAnimationFrame = (fn) => fn();
  globalThis.document = {
    body,
    documentElement: new FakeNode('html'),
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => new FakeText(text),
    getElementById: (id) => (id === 'modal-root' ? modalRoot : id === 'toast-root' ? toastRoot : null),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  return { modalRoot };
}

function findByAttribute(node, attr, prefix) {
  const out = [];
  if (node.attrs?.[attr]?.startsWith(prefix)) out.push(node);
  for (const child of node.children || []) out.push(...findByAttribute(child, attr, prefix));
  return out;
}

test('Hồ sơ: nút "Hồ sơ" trong bảng Học sinh mở modal có diễn tiến, môn và bằng chứng lỗi', () => {
  const { modalRoot } = installFakeDom();
  const { student, exams, results } = buildFixture();
  state.students = [student];
  state.exams = exams;
  state.results = results;
  const root = new FakeNode('div');
  renderStudents(root, { refresh() {} });
  const buttons = findByAttribute(root, 'aria-label', 'Hồ sơ học tập');
  assert.equal(buttons.length, 1);
  buttons[0].dispatch('click');
  assert.equal(modalRoot.children.length, 1);
  const modalText = modalRoot.textContent;
  assert.match(modalText, /Hồ sơ học sinh/);
  assert.match(modalText, /Khảo sát Toán tháng 1/);
  assert.match(modalText, /Khảo sát Vật lí tháng 3/);
  assert.match(modalText, /Theo môn/);
  assert.match(modalText, /Lỗi lặp lại có bằng chứng/);
  assert.match(modalText, /Phần I · Câu 1/);
  assert.match(modalText, /Chọn B · Đáp án A/);
});

console.log(`\n${passed} test đạt, ${failures.length} lỗi`);
if (failures.length) process.exit(1);
