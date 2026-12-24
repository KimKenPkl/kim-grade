import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { TNMAKER_CATALOG, tnmakerTemplate } from '../js/tnmaker-catalog.js';
import { sheetSVG, printSheets } from '../js/render-svg.js';
import {
  buildSheet,
  choicesOf,
  codeDigitsOf,
  PAGE,
  MARKERS,
  SHEET_GROUPS,
  SHEET_KINDS,
  STANDARD_SHEET_KINDS,
} from '../js/layout.js';
import {
  answerMatches,
  choiceMatches,
  cloneSections,
  gradeResult,
  parseChoices,
  sectionOffsets,
  sectionsForCode,
  subjectOfCode,
  summarize,
  totalMax,
} from '../js/grader.js';
import { DEFAULT_SETTINGS, resolveTheme } from '../js/state.js';
import { writeXlsx, readXlsx } from '../js/xlsx.js';
import { parseStudentTable, STUDENT_TEMPLATE_ROWS } from '../js/student-import.js';
import { zipStore, unzipStore, crc32 } from '../js/zip.js';
import * as driveApi from '../js/drive.js';
import { mergeSyncDoc, hashResult, hashExam, examContent, stableStringify } from '../js/sync.js';
import { renderSheetImage } from '../js/raster.js';
import { decodeSheet, detectMarkers, mapPoint, solveHomography } from '../js/omr.js';
import { detectPaperQuad, warpQuad } from '../js/docscan.js';
import { cameraCrop, markersAligned } from '../js/ui/live-camera.js';
import {
  DEVICE_PROFILES,
  SCAN_MIN_WIDTH,
  classifyDevice,
  createAdaptiveTuner,
  detectDeviceProfile,
} from '../js/device.js';
import { encodeAnswerText, parseAnswerText, parseQr, qrMatrix, readQrPixels } from '../js/qr.js';

import qrcode from '../js/vendor/qrcode.js';
import {
  buildLearningAnalysis,
  buildMuseMessages,
  escapeHtml,
  MUSE_SYSTEM_PROMPT,
  messagesToManualPrompt,
  parseMuseResponse,
  renderMarkdown,
} from '../js/ai-report.js';
import {
  chatCompletion,
  chatCompletionsUrl,
  clearMuseSettings,
  defaultMuseSettings,
  isLocalHostname,
  loadMuseSettings,
  MUSE_PROFILES,
  MUSE_SETTINGS_KEY,
  MuseError,
  normalizeMuseSettings,
  saveMuseSettings,
  testMuseConnection,
} from '../js/muse-client.js';

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('ok    ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('FAIL  ' + name + '\n      ' + err.message);
  }
}

// ---------------------------------------------------------------- layout

test('layout 3 phần nằm trong trang và đủ số bong bóng', () => {
  const sheet = buildSheet('3part');
  const sbd = sheet.bubbles.filter((b) => b.section === 'sbd').length;
  const code = sheet.bubbles.filter((b) => b.section === 'code').length;
  const p1 = sheet.bubbles.filter((b) => b.section === 'part1').length;
  const p2 = sheet.bubbles.filter((b) => b.section === 'part2').length;
  const p3 = sheet.bubbles.filter((b) => b.section === 'part3').length;

  assert.equal(sbd, 80);
  assert.equal(code, 40);
  assert.equal(p1, 18 * 4);
  assert.equal(p2, 4 * 4 * 2);
  assert.equal(p3, 6 * 4 * 11);

  for (const b of sheet.bubbles) {
    assert.ok(b.x - b.r > 4 && b.x + b.r < PAGE.w - 4, `bong bóng ngoài trang x=${b.x}`);
    assert.ok(b.y - b.r > 4 && b.y + b.r < PAGE.h - 4, `bong bóng ngoài trang y=${b.y}`);
  }
});

test('layout 120 câu có 120 câu × 4 lựa chọn', () => {
  const sheet = buildSheet('120q');
  const p1 = sheet.bubbles.filter((b) => b.section === 'part1');
  assert.equal(p1.length, 120 * 4);
  assert.equal(Math.max(...p1.map((b) => b.q)) + 1, 120);
  for (const b of p1) {
    assert.ok(b.y - b.r > 4 && b.y + b.r < PAGE.h - 4);
  }
});

test('marker ở đúng 4 góc và đối xứng', () => {
  assert.equal(MARKERS.length, 4);
  assert.ok(Math.abs(MARKERS[0].x - (PAGE.w - MARKERS[1].x)) < 1e-9);
  assert.ok(Math.abs(MARKERS[0].y - MARKERS[1].y) < 1e-9);
  assert.ok(MARKERS[0].x < 40 && MARKERS[0].y < 40);
});

// ---------------------------------------------------------------- grader

test('chuẩn hoá số và so khớp nhiều đáp án', () => {
  assert.equal(answerMatches('1,5', '1.5'), true);
  assert.equal(answerMatches('1.5', ' 1,50 '), true);
  assert.equal(answerMatches('A|C', 'C'), true);
  assert.equal(answerMatches('A|C', 'B'), false);
  assert.equal(answerMatches('*', 'D'), true);
  assert.equal(answerMatches('*', ''), true);
  assert.equal(answerMatches('0,25', '0,250'), true);
  assert.equal(answerMatches('7', '7,01'), false);
  assert.equal(answerMatches('7', '7,01', 0.02), true);
});

test('chấm phần I/II/III đúng thang điểm', () => {
  const exam = {
    id: 'e1',
    sections: cloneSections('3part'),
    keys: {
      101: {
        part1: ['A', 'C', 'B', 'D'],
        part2: ['ĐSĐS'],
        part3: ['1,5'],
      },
    },
    tolerance: 0,
  };
  const answers = {
    part1: ['A', 'C', 'A', ''],
    part2: [['Đ', 'S', 'Đ', 'S']],
    part3: ['1.5'],
  };
  const r = gradeResult(exam, '101', answers);
  assert.equal(r.detail.part1[0].ok, true);
  assert.equal(r.detail.part1[1].ok, true);
  assert.equal(r.detail.part1[2].ok, false);
  assert.equal(r.detail.part1[3].ok, false);
  assert.equal(r.detail.part2[0].hit, 4);
  assert.equal(r.detail.part2[0].points, 1);
  assert.equal(r.detail.part3[0].ok, true);
  assert.equal(r.score, 0.25 + 0.25 + 1 + 0.25);
});

test('phần II cho điểm từng mức 1–4 ý đúng', () => {
  const exam = {
    id: 'e2',
    sections: cloneSections('3part'),
    keys: { 101: { part2: ['ĐSĐS'] } },
    tolerance: 0,
  };
  const cases = [
    [['Đ', 'S', 'Đ', 'S'], 1],
    [['Đ', 'S', 'Đ', 'S'], 1],
    [['Đ', 'S', '', ''], 0.25],
    [['Đ', '', '', ''], 0.1],
    [['', '', '', ''], 0],
    [['S', 'S', 'Đ', 'S'], 0.5],
  ];
  for (const [got, expected] of cases) {
    const r = gradeResult(exam, '101', { part2: [got] });
    assert.equal(r.detail.part2[0].points, expected, JSON.stringify(got));
  }
});

test('tổng điểm tối đa của phiếu 3 phần = 10', () => {
  const exam = { id: 'e3', sections: cloneSections('3part') };
  assert.equal(totalMax(exam), 10);
});

test('thống kê lớp: trung bình, trung vị, phổ điểm', () => {
  const exam = { id: 'e4', sections: cloneSections('3part') };
  const results = [
    { examId: 'e4', score: 8, detail: {} },
    { examId: 'e4', score: 6, detail: {} },
    { examId: 'e4', score: 10, detail: {} },
    { examId: 'other', score: 1, detail: {} },
  ];
  const s = summarize(exam, results);
  assert.equal(s.n, 3);
  assert.equal(s.mean, 8);
  assert.equal(s.median, 8);
  assert.equal(s.max, 10);
  assert.equal(s.min, 6);
  assert.equal(s.buckets[9].count, 1);
});

// ---------------------------------------------------------------- zip

test('ZIP store: nén và giải nén giữ nguyên nội dung', () => {
  const enc = new TextEncoder();
  const a = enc.encode('{"hello":"xin chào"}');
  const b = new Uint8Array([1, 2, 3, 4, 255]);
  const zip = zipStore([
    { name: 'data.json', data: a },
    { name: 'photos/x.jpg', data: b },
  ]);
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  const files = unzipStore(zip);
  assert.equal(files.length, 2);
  assert.equal(new TextDecoder().decode(files[0].data), '{"hello":"xin chào"}');
  assert.deepEqual(Array.from(files[1].data), [1, 2, 3, 4, 255]);
  assert.equal(crc32(a), crc32(new Uint8Array(a)));
});

// ---------------------------------------------------------------- OMR

function makeExam() {
  return {
    id: 'omr',
    sheetKind: '3part',
    sections: cloneSections('3part'),
    keys: {
      101: {
        part1: ['A', 'C', 'B', 'D', 'A', 'B', 'C', 'D', 'A', 'B', 'C', 'D', 'A', 'B', 'C', 'D', 'A', 'B'],
        part2: ['ĐSĐS', 'SĐSĐ', 'ĐĐSS', 'SSĐĐ'],
        part3: ['1,5', '12', '0,25', '7', '100', '3,14'],
      },
    },
    tolerance: 0,
  };
}

function roundTrip(marks, opts = {}) {
  const exam = makeExam();
  const image = renderSheetImage('3part', marks, opts);
  const sheet = buildSheet('3part');
  return decodeSheet(image, sheet, { maxWidth: 1600 });
}

test('OMR đọc đúng phiếu phẳng, không nghiêng', () => {
  const exam = makeExam();
  const keys = exam.keys[101];
  const marks = {
    sbd: '00123456',
    code: '101',
    part1: keys.part1,
    part2: keys.part2,
    part3: keys.part3,
  };
  const r = roundTrip(marks, { pxPerMm: 4 });

  assert.equal(r.sbd, '00123456');
  assert.equal(r.code, '101');
  assert.deepEqual(r.answers.part1, keys.part1);
  assert.deepEqual(r.answers.part2.map((x) => x.join('')), keys.part2);
  for (let i = 0; i < keys.part3.length; i += 1) {
    assert.ok(
      answerMatches(keys.part3[i], r.answers.part3[i]),
      `phần III câu ${i + 1}: đọc "${r.answers.part3[i]}" thay vì "${keys.part3[i]}"`
    );
  }
  assert.ok(r.flags.length === 0, 'không được có cảnh báo: ' + JSON.stringify(r.flags));
});

test('OMR chịu được ảnh xoay 2°', () => {
  const exam = makeExam();
  const keys = exam.keys[101];
  const marks = {
    sbd: '00000007',
    code: '0101',
    part1: keys.part1,
    part2: keys.part2,
    part3: keys.part3,
  };
  const r = roundTrip(marks, { pxPerMm: 3.4, rotateDeg: 2 });
  assert.equal(r.sbd, '00000007');
  assert.equal(r.code, '0101');
  assert.deepEqual(r.answers.part1, keys.part1);
  assert.deepEqual(r.answers.part2.map((x) => x.join('')), keys.part2);
});

test('OMR phát hiện tô hai ô (ambiguous)', () => {
  const sheet = buildSheet('3part');
  const marks = {
    code: '101',
    part1: ['AC'],
  };
  const image = renderSheetImage('3part', marks, { pxPerMm: 4 });
  const r = decodeSheet(image, sheet, { maxWidth: 1600 });
  assert.equal(r.answers.part1[0], 'AC');
  const double = r.flags.filter((f) => f.type === 'double');
  assert.ok(double.length >= 1, 'phải có cờ tô hai ô: ' + JSON.stringify(r.flags));
  for (const f of r.flags) {
    assert.ok(
      Number.isFinite(f.x) && f.x >= 0 && f.x <= 1 && Number.isFinite(f.y) && f.y >= 0 && f.y <= 1,
      'cảnh báo phải kèm toạ độ chuẩn hoá để khoanh lên ảnh: ' + JSON.stringify(f)
    );
  }
});

test('OMR đọc phiếu 120 câu', () => {
  const sheet = buildSheet('120q');
  const part1 = Array.from({ length: 120 }, (_, i) => 'ABCD'[i % 4]);
  const image = renderSheetImage('120q', { sbd: '12345678', code: '202', part1 }, { pxPerMm: 3.6 });
  const r = decodeSheet(image, sheet, { maxWidth: 1600 });
  assert.equal(r.sbd, '12345678');
  assert.equal(r.code, '202');
  assert.deepEqual(r.answers.part1, part1);
});

test('OMR báo lỗi rõ khi ảnh trắng không có ô định vị', () => {
  const sheet = buildSheet('3part');
  const blank = {
    width: 400,
    height: 560,
    data: new Uint8ClampedArray(400 * 560 * 4).fill(255),
  };
  assert.throws(() => decodeSheet(blank, sheet), /ô đen định vị/);
});

// ------------------------------------------------- hồ sơ thiết bị / thích ứng

test('Hồ sơ thiết bị: phân loại đúng và tham số quét luôn trên sàn an toàn', () => {
  assert.equal(classifyDevice({ memory: 2, cores: 4, mobile: true }), 'low');
  assert.equal(classifyDevice({ memory: 3, cores: 4, mobile: true }), 'low');
  assert.equal(classifyDevice({ memory: 4, cores: 8, mobile: true }), 'mid');
  assert.equal(classifyDevice({ memory: 8, cores: 8, mobile: true }), 'high');
  assert.equal(classifyDevice({ memory: 0, cores: 4, mobile: false }), 'low');
  assert.equal(classifyDevice({ memory: 0, cores: 8, mobile: false }), 'high');

  for (const [tier, profile] of Object.entries(DEVICE_PROFILES)) {
    assert.equal(profile.tier, tier);
    assert.ok(profile.scanMaxWidth >= SCAN_MIN_WIDTH, `${tier}: ảnh quét quá nhỏ`);
    assert.ok(profile.previewMaxWidth > 0 && profile.cameraDecodeHeight > 0, tier);
    assert.ok(profile.qrFallbackDim >= profile.qrScanDim, `${tier}: QR dự phòng phải nét hơn`);
    assert.ok(profile.cameraInterval >= 100 && profile.cameraInterval <= 1000, tier);
  }

  const androidYeu = detectDeviceProfile({
    userAgent: 'Mozilla/5.0 (Linux; Android 12; SM-A035F)',
    deviceMemory: 2,
    hardwareConcurrency: 4,
    userAgentData: { mobile: true },
  });
  assert.equal(androidYeu.tier, 'low');
  const mayManh = detectDeviceProfile({
    userAgent: 'Mozilla/5.0 (Linux; Android 14)',
    deviceMemory: 8,
    hardwareConcurrency: 8,
    userAgentData: { mobile: true },
  });
  assert.equal(mayManh.tier, 'high');
});

test('Bộ điều tiết: máy chậm hạ dần độ phân giải nhưng không xuống dưới sàn', () => {
  const tuner = createAdaptiveTuner(DEVICE_PROFILES.high);
  const start = tuner.width;
  assert.equal(tuner.record(100), false, 'một ảnh nhanh không đổi gì');
  assert.equal(tuner.record(600), false, 'một ảnh chậm chưa đủ để hạ');
  assert.equal(tuner.record(600), true, 'hai ảnh chậm liên tiếp phải hạ');
  assert.ok(tuner.width < start);
  for (let i = 0; i < 40; i += 1) tuner.record(900);
  assert.equal(tuner.width, SCAN_MIN_WIDTH, 'không được hạ dưới sàn');
});

test('OMR giữ nguyên kết quả ở các cỡ ảnh quét thích ứng', () => {
  const exam = makeExam();
  const keys = exam.keys[101];
  const marks = {
    sbd: '00123456',
    code: '101',
    part1: keys.part1,
    part2: keys.part2,
    part3: keys.part3,
  };
  const sheet = buildSheet('3part');
  const image = renderSheetImage('3part', marks, { pxPerMm: 11 }); // ~2310 px như ảnh điện thoại
  const high = decodeSheet(image, sheet, { maxWidth: DEVICE_PROFILES.high.scanMaxWidth });
  const low = decodeSheet(image, sheet, { maxWidth: DEVICE_PROFILES.low.scanMaxWidth });
  const floor = decodeSheet(image, sheet, { maxWidth: SCAN_MIN_WIDTH });

  for (const r of [low, floor]) {
    assert.equal(r.sbd, high.sbd);
    assert.equal(r.code, high.code);
    assert.deepEqual(r.answers, high.answers);
  }
  assert.deepEqual(high.answers.part1, keys.part1);

  const markers = detectMarkers(image, sheet, { maxWidth: DEVICE_PROFILES.high.scanMaxWidth });
  assert.equal(markers.length, 4);
  for (let i = 0; i < 4; i += 1) {
    assert.ok(Math.abs(markers[i].x - high.markers[i].x) < 0.01, `marker ${i} lệch x`);
    assert.ok(Math.abs(markers[i].y - high.markers[i].y) < 0.01, `marker ${i} lệch y`);
  }
  const blank = { width: 400, height: 560, data: new Uint8ClampedArray(400 * 560 * 4).fill(255) };
  assert.throws(() => detectMarkers(blank, sheet), (err) => err.code === 'MARKERS_NOT_FOUND');
});

const { importAnswerKeys, importCentralKeys, isValidPart3Key, normalizePart3Key } = await import('../js/key-import.js');

function centralMatrix(codes = ['0111', '0212', '0312', '0401']) {
  const shape = {
    '0111': [18, 4, 6],
    '0212': [24, 4, 0],
    '0312': [12, 2, 6],
    '0401': [40, 0, 0],
  };
  const header = ['Câu\\Mã đề', ...codes];
  const rows = [];
  for (let q = 1; q <= 56; q += 1) {
    const row = [q];
    for (const c of codes) {
      const [n1, n2, n3] = shape[c];
      let v = '';
      if (q <= 40) v = q <= n1 ? 'ABCD'[(q - 1) % 4] : '';
      else if (q <= 48) v = q - 40 <= n2 ? ['ĐSĐS', 'SĐĐS', 'ĐĐSS', 'SSĐĐ'][(q - 41) % 4] : '';
      else v = q - 48 <= n3 ? String(q - 48) : '';
      row.push(v);
    }
    rows.push(row);
  }
  return { header, rows };
}

test('chấm tập trung: nhập bảng Câu\\Mã đề, suy ra số câu dùng từng mã', () => {
  const { header, rows } = centralMatrix();
  const res = importCentralKeys([[['Ghi chú'], ['Đáp án chế độ tổng hợp']], [header, ...rows]]);
  assert.deepEqual(res.codes, ['0111', '0212', '0312', '0401']);
  assert.deepEqual(res.codeSections['0111'], { part1: 18, part2: 4, part3: 6 });
  assert.deepEqual(res.codeSections['0212'], { part1: 24, part2: 4, part3: 0 });
  assert.deepEqual(res.codeSections['0312'], { part1: 12, part2: 2, part3: 6 });
  assert.deepEqual(res.codeSections['0401'], { part1: 40, part2: 0, part3: 0 });
  assert.equal(res.keys['0111'].part1.length, 18);
  assert.equal(res.keys['0111'].part2.length, 4);
  assert.equal(res.keys['0111'].part2[0], 'ĐSĐS');
  assert.equal(res.keys['0111'].part3[5], '6');
  assert.equal(res.keys['0401'].part1.length, 40);
  assert.equal(res.keys['0401'].part2.length, 0);
  assert.throws(
    () => importCentralKeys([[['Câu\\Mã đề', '0199'], [41, 'ĐS']]]),
    /cần 4 ký tự Đ\/S/
  );
});

test('mã đề: môn suy từ 2 chữ số đầu, cấu trúc câu theo mã và vị trí câu trên phiếu', () => {
  const exam = {
    central: true,
    sections: {
      part1: { count: 40, pointsEach: 0.25 },
      part2: { count: 8, ideas: 4, points: [0.1, 0.25, 0.5, 1] },
      part3: { count: 6, pointsEach: 0.25, digits: 4 },
    },
    codeSections: { '0312': { part1: 12, part2: 2, part3: 6 }, '0111': { part1: 18, part2: 4, part3: 6 } },
  };
  assert.equal(subjectOfCode('0111'), '01');
  assert.equal(subjectOfCode('0312'), '03');
  assert.equal(subjectOfCode('101'), '1');
  assert.equal(subjectOfCode('abc'), '');
  const s = sectionsForCode(exam, '0312');
  assert.equal(s.part1.count, 12);
  assert.equal(s.part2.count, 2);
  assert.equal(s.part3.count, 6);
  assert.equal(sectionsForCode(exam, '9999').part1.count, 40);
  assert.deepEqual(sectionOffsets(exam, '0312'), { part1: 0, part2: 40, part3: 48 });
  const plain = { sections: cloneSections('3part'), codeSections: { 101: { part1: 10, part2: 2, part3: 1 } } };
  assert.deepEqual(sectionOffsets(plain, '101'), { part1: 0, part2: 10, part3: 12 });
});

test('chấm tập trung: câu để trắng trong đáp án không tính vào điểm tối đa', () => {
  const { header, rows } = centralMatrix(['0111', '0212', '0312', '0401']);
  const imported = importCentralKeys([[header, ...rows]]);
  const exam = {
    id: 'central',
    central: true,
    sections: {
      part1: { count: 40, pointsEach: 0.25 },
      part2: { count: 8, ideas: 4, points: [0.1, 0.25, 0.5, 1] },
      part3: { count: 6, pointsEach: 0.25, digits: 4 },
    },
    codeSections: imported.codeSections,
    keys: imported.keys,
  };
  assert.equal(totalMax(exam, '0111'), 10);
  assert.equal(totalMax(exam, '0212'), 10);
  assert.equal(totalMax(exam, '0312'), 6.5);
  assert.equal(totalMax(exam, '0401'), 10);

  const answersFor = (code) => ({
    part1: imported.keys[code].part1.slice(),
    part2: imported.keys[code].part2.map((x) => [...x]),
    part3: imported.keys[code].part3.slice(),
  });
  const g = gradeResult(exam, '0312', answersFor('0312'));
  assert.equal(g.max, 6.5);
  assert.equal(g.score, 6.5);
  assert.equal(g.detail.part1.length, 12);
  assert.equal(g.detail.part2.length, 2);
  assert.equal(g.detail.part3.length, 6);
  assert.equal(g.detail.part1.some((x) => x.skipped), false);

  const gAll = gradeResult(exam, '0401', answersFor('0401'));
  assert.equal(gAll.score, 10);
  assert.equal(gAll.max, 10);
  assert.equal(gAll.detail.part2.length, 0);
});

test('DSHS: đọc bảng có tiêu đề (giữ SBD 8 số) và bảng không tiêu đề', () => {
  const withHeader = parseStudentTable([
    ['STT', 'Name', 'SBD', 'Phòng thi', 'Lớp'],
    [1, 'Nguyễn Văn A', '01200001', 11, '11A3'],
    [2, 'Trần Thị B', '01200002', '12', '11A4'],
  ]);
  assert.equal(withHeader.hasHeader, true);
  assert.equal(withHeader.data.length, 2);
  assert.deepEqual(withHeader.data[0], { name: 'Nguyễn Văn A', sbd: '01200001', className: '11A3', room: '11' });

  const alias = parseStudentTable([
    ['Họ và tên', 'Số báo danh', 'Lớp', 'Phòng'],
    ['Lê Văn C', 12000003, '11A3', 12],
  ]);
  assert.equal(alias.hasHeader, true);
  assert.deepEqual(alias.data[0], { name: 'Lê Văn C', sbd: '12000003', className: '11A3', room: '12' });

  const bare = parseStudentTable([['Lê Văn D', '01200004', '11A5', '13']]);
  assert.equal(bare.hasHeader, false);
  assert.deepEqual(bare.data[0], { name: 'Lê Văn D', sbd: '01200004', className: '11A5', room: '13' });

  const tpl = parseStudentTable(STUDENT_TEMPLATE_ROWS);
  assert.equal(tpl.data.length, 3);
  assert.equal(tpl.data[0].room, '11');
});

test('Nhập bảng ngang SmartTest/YoungMix, giữ mã có số 0 đầu', () => {
  const nums = (n) => Array.from({ length: n }, (_, i) => String(i + 1));
  for (const tfCount of [16, 32]) {
    const header = ['Đề\\câu', ...nums(40), ...nums(tfCount / 4).flatMap((q) => [...'abcd'].map((x) => q + x)), ...nums(6)];
    const row = ['0101', ...Array(12).fill('A'), ...Array(28).fill(''), ...Array(4).fill(['D', 'S', 'D', 'S']).flat(), ...Array(tfCount - 16).fill(''), ...Array(6).fill('1,5')];
    const { codes, keys } = importAnswerKeys([[header, row]], cloneSections('12-4-6'));
    assert.deepEqual(codes, ['0101']);
    assert.equal(keys['0101'].part2[3], 'ĐSĐS');
    assert.equal(keys['0101'].part3[5], '1,5');
    assert.throws(() => importAnswerKeys([[header, row]], cloneSections('3part')), /thiếu hoặc sai/);
  }
});

test('Nhập bảng dọc, không bỏ qua câu thiếu', () => {
  const header = ['Câu\\Mã đề', '101'];
  const rows = [...Array(18).fill('A'), ...Array(4).fill('ĐSĐS'), ...Array(6).fill('0')].map((v, i) => [i + 1, v]);
  assert.equal(importAnswerKeys([[header, ...rows]], cloneSections('3part')).keys[101].part3[5], '0');
  assert.throws(() => importAnswerKeys([[header, ...rows.slice(1)]], cloneSections('3part')), /câu 1/);
});

test('Nhập ngang linh hoạt: tiêu đề phía trên, cột STT, Đề/Câu, Câu 1/1./1a., cột phụ, ký tự lạ', () => {
  const p1Head = Array.from({ length: 18 }, (_, i) => (i === 0 ? 'Câu 1' : i === 1 ? '2.' : String(i + 1)));
  const p2Head = [1, 2, 3, 4].flatMap((q) => [...'abcd'].map((l) => (q === 1 && l === 'a' ? '1a.' : q === 1 && l === 'b' ? 'Câu 1b' : `${q}${l}`)));
  const p3Head = Array.from({ length: 6 }, (_, i) => (i === 0 ? 'Câu 1' : i === 1 ? '2.' : String(i + 1)));
  const header = ['Đề/Câu', ...p1Head, ...p2Head, ...p3Head, 'Ghi chú'];
  const row = [
    101,
    'a, b', 'e', ...Array(16).fill('A'),
    'Đúng', 'Sai', 'True', 'False', ...Array(3).fill(['Đ', 'S', 'Đ', 'S']).flat(),
    '✓', '1,5', '12', '0,25', '7', '100',
    'ghi chú tự do',
  ];
  const sheet = [['Bảng đáp án'], [], ['STT', ...header], [99, ...row]];
  const res = importAnswerKeys([sheet], cloneSections('3part'), { codeDigits: 4 });
  assert.deepEqual(res.codes, ['0101'], 'mã dạng số phải tự pad số 0 đầu');
  assert.equal(res.keys['0101'].part1[0], 'A|B');
  assert.equal(res.keys['0101'].part1[1], 'E');
  assert.equal(res.keys['0101'].part2[0], 'ĐSĐS');
  assert.equal(res.keys['0101'].part3[0], '*', '✓ là câu sai đề');
  assert.equal(res.keys['0101'].part3[1], '1,5');
  const headerExtra = [...header.slice(0, -1), '19', 'Ghi chú'];
  const rowExtra = [...row.slice(0, -1), 'A', 'x'];
  assert.throws(
    () => importAnswerKeys([[['STT', ...headerExtra], [99, ...rowExtra]]], cloneSections('3part')),
    /ngoài loại phiếu/,
    'cột câu thừa có đáp án vẫn phải chặn'
  );
});

test('Nhập dọc linh hoạt: Câu – Mã đề, cột STT/Ghi chú, ✓ và Đ/S dạng chữ', () => {
  const answers = [
    '✓', ...Array(17).fill('A'),
    'Đ S Đ S', 'True/False/True/False', '1/0/1/0', 'ĐSĐS',
    '0', '0', '0', '0', '0', '✓',
  ];
  const sheet = [
    [],
    ['STT', 'Câu – Mã đề', '101', 'Ghi chú'],
    ...answers.map((v, i) => [i + 1, i + 1, v, 'x']),
  ];
  const res = importAnswerKeys([sheet], cloneSections('3part'), { codeDigits: 3 });
  assert.deepEqual(res.codes, ['101']);
  assert.equal(res.keys['101'].part1[0], '*');
  assert.equal(res.keys['101'].part2[0], 'ĐSĐS');
  assert.equal(res.keys['101'].part2[1], 'ĐSĐS');
  assert.equal(res.keys['101'].part2[2], 'ĐSĐS');
  assert.equal(res.keys['101'].part3[5], '*');
});

test('Limited linh hoạt: AB không pipe, e,a, ✓, True/False, cột phụ, pad mã 4 số', () => {
  const val = (q) => (q === 1 ? 'AB' : q === 2 ? 'e, a' : q === 3 ? '✓' : q === 41 ? 'True False True False' : q === 49 ? '✓' : '');
  const header = ['Câu\\Mã đề', '111', 'Ghi chú'];
  const rows = Array.from({ length: 56 }, (_, i) => [i + 1, val(i + 1), 'phụ']);
  const res = importCentralKeys([[header, ...rows]], { codeDigits: 4 });
  assert.deepEqual(res.codes, ['0111']);
  assert.equal(res.keys['0111'].part1[0], 'A|B');
  assert.equal(res.keys['0111'].part1[1], 'A|E');
  assert.equal(res.keys['0111'].part1[2], '*');
  assert.equal(res.keys['0111'].part2[0], 'ĐSĐS');
  assert.equal(res.keys['0111'].part3[0], '*');
  assert.deepEqual(res.codeSections['0111'], { part1: 3, part2: 1, part3: 1 });
});

test('Nhập nhiều sheet: gộp mã khác nhau, cùng mã khác đáp án thì chặn', () => {
  const verticalSheet = (code, ch) => {
    const answers = [...Array(18).fill(ch), ...Array(4).fill('ĐSĐS'), ...Array(6).fill('0')];
    return [['Câu\\Mã đề', code], ...answers.map((v, i) => [i + 1, v])];
  };
  const res = importAnswerKeys([verticalSheet('101', 'A'), verticalSheet('102', 'B')], cloneSections('3part'));
  assert.deepEqual(res.codes, ['101', '102']);
  assert.equal(res.keys['102'].part1[0], 'B');
  assert.throws(
    () => importAnswerKeys([verticalSheet('101', 'A'), verticalSheet('101', 'B')], cloneSections('3part')),
    /trùng/
  );
});

test('OMR đọc phiếu 12/4/6 và chấm đúng thang 10', () => {
  const exam = makeExam();
  exam.sections = cloneSections('12-4-6');
  const key = exam.keys[101];
  key.part1.length = 12;
  const result = decodeSheet(renderSheetImage('12-4-6', { code: '101', ...key }), buildSheet('12-4-6'));
  assert.equal(result.code, '101');
  assert.equal(gradeResult(exam, result.code, result.answers).score, 10);
});

// ---------------------------------------------------------------- XLSX roundtrip

try {
  const sheets = [
    {
      name: 'Bảng điểm',
      rows: [
        ['SBD', 'Họ và tên', 'Lớp', 'Phòng thi', 'Điểm'],
        ['00123456', 'Nguyễn & <An>', '12A1', '11', 9.25],
        ['01020304', 'Trần B', '', '12', 8],
      ],
    },
    { name: 'Lớp 12A1', rows: [['SBD', 'Điểm'], ['00123456', 9.25]] },
    { name: 'Lớp 12A1', rows: [['Tên sheet trùng được tự đổi']] },
  ];
  const back = await readXlsx(writeXlsx(sheets));
  assert.equal(back.length, 3);
  assert.deepEqual(back[0][0], ['SBD', 'Họ và tên', 'Lớp', 'Phòng thi', 'Điểm']);
  assert.equal(back[0][1][0], '00123456');
  assert.equal(back[0][1][1], 'Nguyễn & <An>');
  assert.equal(back[0][1][4], '9.25');
  assert.equal(back[1][1][0], '00123456');
  assert.equal(back[2][0][0], 'Tên sheet trùng được tự đổi');
  passed += 1;
  console.log('ok    writeXlsx tạo tệp Excel đọc lại được (roundtrip, tiếng Việt, tên sheet trùng)');
} catch (err) {
  failures.push({ name: 'writeXlsx roundtrip', err });
  console.log('FAIL  writeXlsx roundtrip\n      ' + err.message);
}

const { validateBackupData } = await import('../js/backup.js');
const { planRegrade } = await import('../js/state.js');

test('Sao lưu: chấp nhận định danh cũ/mới, chặn dữ liệu hỏng trước khi ghi đè', () => {
  const base = {
    version: 1,
    exams: [{ id: 'exam1' }],
    students: [{ id: 'stu1' }],
    results: [{ id: 'res1' }],
    photos: [{ id: 'photo1', file: 'photos/photo1.jpg' }],
    settings: {},
  };
  for (const app of ['cham-phieu', 'kim-grade']) {
    assert.equal(validateBackupData({ ...base, app }, new Set(['photos/photo1.jpg'])).exams.length, 1);
  }
  assert.throws(() => validateBackupData({ ...base, app: 'kim-grade', results: [{ id: 'x' }, { id: 'x' }] }), /trùng/);
  assert.throws(() => validateBackupData({ ...base, app: 'kim-grade', exams: [{}] }), /thiếu mã/);
  assert.throws(() => validateBackupData({ ...base, app: 'kim-grade' }, new Set()), /thiếu tệp ảnh/);
  assert.throws(() => validateBackupData({ ...base, app: 'ung-dung-khac' }), /ứng dụng khác/);
});

test('Chấm lại: sửa đáp án tính lại điểm và đếm bài thay đổi', () => {
  const exam = {
    id: 'regrade',
    sections: cloneSections('3part'),
    keys: { 101: { part1: ['B'], part2: ['ĐSĐS'], part3: ['2'] } },
    tolerance: 0,
  };
  const results = [
    { id: 'r1', code: '101', score: 0, max: 10, answers: { part1: ['B'], part2: [['Đ', 'S', 'Đ', 'S']], part3: ['2'] } },
    { id: 'r2', code: '999', score: 5, max: 10, answers: { part1: ['A'] } },
  ];
  const planned = planRegrade(exam, results, '2026-12-16T00:00:00.000Z');
  assert.equal(planned.changed, 1);
  assert.equal(planned.updates.length, 1);
  assert.equal(planned.updates[0].score, 1.5);
  assert.equal(planned.updates[0].updatedAt, '2026-12-16T00:00:00.000Z');
});

async function testAsync(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('ok    ' + name);
  } catch (err) {
    failures.push({ name, err });
    console.log('FAIL  ' + name + '\n      ' + err.message);
  }
}

await testAsync('Đọc tệp XLSX thật rồi nhập đáp án bảng dọc', async () => {
  const esc = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const cell = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t>${esc(value)}</t></is></c>`;
  const answers = [...Array(18).fill('A'), ...Array(4).fill('ĐSĐS'), ...Array(6).fill('1,5')];
  const rows = [
    `<row r="1">${cell('A1', 'Câu\\Mã đề')}${cell('B1', '0101')}</row>`,
    ...answers.map((v, i) => `<row r="${i + 2}">${cell(`A${i + 2}`, i + 1)}${cell(`B${i + 2}`, v)}</row>`),
  ].join('');
  const enc = new TextEncoder();
  const xlsx = zipStore([
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: 'xl/workbook.xml', data: enc.encode('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Dap an" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`) },
  ]);
  const sheets = await readXlsx(xlsx);
  const imported = importAnswerKeys(sheets, cloneSections('3part'));
  assert.deepEqual(imported.codes, ['0101']);
  assert.equal(imported.keys['0101'].part2[3], 'ĐSĐS');
  assert.equal(imported.keys['0101'].part3[5], '1,5');
});

await testAsync('Đọc XLSX: ô hợp nhất chép giá trị ô trên-trái xuống toàn vùng', async () => {
  const esc2 = (v) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const cell2 = (ref, value) => `<c r="${ref}" t="inlineStr"><is><t>${esc2(value)}</t></is></c>`;
  const rows2 = `<row r="1">${cell2('A1', 'Tiêu đề gộp')}</row><row r="2">${cell2('A2', 'x')}${cell2('B2', 'y')}</row>`;
  const enc2 = new TextEncoder();
  const xlsx2 = zipStore([
    { name: '[Content_Types].xml', data: enc2.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: 'xl/workbook.xml', data: enc2.encode('<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Gop o" sheetId="1" r:id="rId1"/></sheets></workbook>') },
    { name: 'xl/_rels/workbook.xml.rels', data: enc2.encode('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>') },
    { name: 'xl/worksheets/sheet1.xml', data: enc2.encode(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows2}</sheetData><mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells></worksheet>`) },
  ]);
  const sheets2 = await readXlsx(xlsx2);
  assert.deepEqual(sheets2[0][0].slice(0, 3), ['Tiêu đề gộp', 'Tiêu đề gộp', 'Tiêu đề gộp']);
  assert.equal(sheets2[0][1][0], 'x');
  assert.equal(sheets2[0][1][1], 'y');
});

test('PWA: manifest, service worker và phiên bản đồng bộ', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const backupUi = readFileSync(new URL('../js/ui/backup.js', import.meta.url), 'utf8');
  const androidManifest = readFileSync(new URL('../android/AndroidManifest.xml', import.meta.url), 'utf8');
  assert.equal(pkg.name, 'kim-grade');
  assert.equal(manifest.name, 'KIM Grade');
  assert.ok(backupUi.includes(`const VERSION = '${pkg.version}'`));
  assert.ok(androidManifest.includes(`android:versionName="${pkg.version.split('.').slice(0, 2).join('.')}"`));
  assert.ok(androidManifest.includes('package="vn.champhieu.app"'), 'giữ package Android để nâng cấp tại chỗ');
  for (const icon of manifest.icons) {
    assert.ok(existsSync(new URL('../' + icon.src.replace('./', ''), import.meta.url)), icon.src);
  }
  const shell = [...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]).filter(Boolean);
  assert.ok(shell.includes('js/xlsx.js') && shell.includes('js/key-import.js') && shell.includes('js/ui/live-camera.js'));
  for (const file of shell) {
    assert.ok(existsSync(new URL('../' + file, import.meta.url)), `service worker thiếu tệp ${file}`);
  }
});

test('Mẫu phiếu TN/QM/UnT: nhóm, mã đề 3/4 số, 4/5 đáp án, thang điểm 10', () => {
  const groupIds = SHEET_GROUPS.map((g) => g.id);
  assert.deepEqual(groupIds, ['TN', 'QM', 'UNT']);
  assert.equal(SHEET_KINDS['bgd-2025'].name, 'BGDĐT 2025');
  assert.equal(SHEET_KINDS['bgd-2025'].group, 'UNT');
  for (const [kind, meta] of Object.entries(SHEET_KINDS)) {
    assert.ok(groupIds.includes(meta.group), `${kind} thiếu nhóm`);
    assert.ok(meta.name && meta.desc, `${kind} thiếu tên/mô tả cho thẻ mẫu`);
    const max = totalMax({ sections: cloneSections(kind) });
    assert.ok(Math.abs(max - 10) < 1e-9, `${kind} thang điểm ${max}`);
  }
  for (const kind of Object.keys(SHEET_KINDS)) {
    assert.equal(codeDigitsOf(kind), ['3part-3code', 'tnm-tn-2025-3md'].includes(kind) ? 3 : 4, kind);
  }
  assert.deepEqual([...choicesOf('mc-20-5')], ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual([...choicesOf('mc-100-5')], ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual([...choicesOf('qm-2025')], ['A', 'B', 'C', 'D']);
  assert.deepEqual([...choicesOf('unt-2025')], ['A', 'B', 'C', 'D']);
});

test('TN_2025_3MD: ô tô 6 cột SBD, 3 cột mã đề và 40/8/6 câu', () => {
  const kind = 'tnm-tn-2025-3md';
  const counts = Object.create(null);
  for (const bubble of buildSheet(kind).bubbles) counts[bubble.section] = (counts[bubble.section] || 0) + 1;
  assert.deepEqual({ ...counts }, { sbd: 60, code: 30, part1: 160, part2: 64, part3: 258 });
  assert.ok(STANDARD_SHEET_KINDS[kind]);
});

test('Phiếu TN 5 đáp án (mc-20-5): 5 bong bóng mỗi câu, mã đề 4 số, đọc được E', () => {
  const sheet = buildSheet('mc-20-5');
  const count = (section) => sheet.bubbles.filter((b) => b.section === section).length;
  assert.equal(count('sbd'), 80);
  assert.equal(count('code'), 40);
  assert.equal(count('part1'), 20 * 5);
  assert.equal(count('part2'), 0);
  assert.equal(count('part3'), 0);
  for (const b of sheet.bubbles) {
    assert.ok(b.x - b.r > 4 && b.x + b.r < PAGE.w - 4, `bong bóng ngoài trang x=${b.x}`);
    assert.ok(b.y - b.r > 4 && b.y + b.r < PAGE.h - 4, `bong bóng ngoài trang y=${b.y}`);
  }
  assert.deepEqual(
    [...new Set(sheet.bubbles.filter((b) => b.section === 'part1').map((b) => b.char))].sort(),
    ['A', 'B', 'C', 'D', 'E'],
  );
  const image = renderSheetImage('mc-20-5', {
    sbd: '00001002',
    code: '0421',
    part1: ['E', 'A', 'BCDE', 'D'],
  }, { rotateDeg: 1 });
  const result = decodeSheet(image, sheet);
  assert.equal(result.sbd, '00001002');
  assert.equal(result.code, '0421');
  assert.deepEqual(result.answers.part1.slice(0, 4), ['E', 'A', 'BCDE', 'D']);
});

test('Phiếu QM/UnT kiểu TNMaker: đủ bong bóng 3 phần, mã đề 4 số, đọc lại đúng', () => {
  for (const [kind, sizes] of [
    ['qm-2025', [40, 8, 6]],
    ['qm-40-16-12', [40, 16, 12]],
    ['unt-2025', [40, 8, 6]],
    ['unt-30-8-10', [30, 8, 10]],
  ]) {
    const sheet = buildSheet(kind);
    const count = (section) => sheet.bubbles.filter((b) => b.section === section).length;
    assert.equal(count('sbd'), 80, kind);
    assert.equal(count('code'), 40, kind);
    assert.equal(count('part1'), sizes[0] * 4, kind);
    assert.equal(count('part2'), sizes[1] * 4 * 2, kind);
    assert.equal(count('part3'), sizes[2] * 4 * 11, kind);
    for (const b of sheet.bubbles) {
      assert.ok(b.x - b.r > 4 && b.x + b.r < PAGE.w - 4, `${kind} bong bóng ngoài trang x=${b.x}`);
      assert.ok(b.y - b.r > 4 && b.y + b.r < PAGE.h - 4, `${kind} bong bóng ngoài trang y=${b.y}`);
    }
  }
  const kind = 'unt-30-8-10';
  const image = renderSheetImage(kind, {
    sbd: '00001003',
    code: '0103',
    part1: ['A', 'B', 'C', 'D'],
    part2: ['ĐSĐS', 'SĐ'],
    part3: ['1,5', '25', '2'],
  }, { rotateDeg: 1 });
  const result = decodeSheet(image, buildSheet(kind));
  assert.equal(result.code, '0103');
  assert.equal(result.sbd, '00001003');
  assert.deepEqual(result.answers.part1.slice(0, 4), ['A', 'B', 'C', 'D']);
  assert.deepEqual(result.answers.part2.slice(0, 2).map((row) => row.join('')), ['ĐSĐS', 'SĐ']);
  assert.deepEqual(result.answers.part3.slice(0, 3), ['1,5', '25', '2']);
});

test('parseChoices nhận E cho phiếu 5 đáp án', () => {
  assert.equal(parseChoices('e'), 'E');
  assert.equal(parseChoices('EAeb'), 'ABE');
  assert.equal(parseChoices('A|E'), 'AE');
  assert.equal(parseChoices('Z'), '');
});

test('Giao diện: theme auto theo hệ điều hành, mặc định và cài đặt thuật toán', () => {
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('auto', true), 'dark');
  assert.equal(resolveTheme('auto', false), 'light');
  assert.equal(resolveTheme('khác', true), 'dark');
  assert.equal(DEFAULT_SETTINGS.theme, 'auto');
  assert.equal(DEFAULT_SETTINGS.scanMaxWidth, 1100);
  assert.equal(DEFAULT_SETTINGS.fillThreshold, 42);
  assert.equal(DEFAULT_SETTINGS.faintThreshold, 24);
});

// ---------------------------------------------------------------- summary

test('Chuỗi đáp án nhiều mã giữ số 0, ô trống, Đ/S và đáp án thay thế', () => {
  const entries = [
    { code: '0101', answers: { part1: ['A|B', '', '*'], part2: ['Đ-S*'], part3: ['−1,5|-1.50'] } },
    { code: '007', answers: { part1: ['E'], part2: [], part3: [] } },
  ];
  const text = encodeAnswerText(entries);
  assert.deepEqual(parseAnswerText(`\n  ${text}\n`), entries);
  assert.deepEqual(parseAnswerText(encodeAnswerText([{ code: '0101', answers: {
    part1: ['A', , 'B', ''], part2: [], part3: [],
  } }]))[0].answers.part1, ['A', '', 'B']);
  assert.throws(() => encodeAnswerText([entries[0], entries[0]]), /bị lặp/);
  for (const invalid of [
    text.slice(0, -1), 'KG1:{}', 'KGKEY1:[]', 'KGKEY1:[["__proto__",["A"],[],[]]]',
    'KGKEY1:[["0101",["F"],[],[]]]', 'KGKEY1:[["0101",[],[],["sai"]]]',
    'KGKEY1:[["0101",[],[],[]]]', 'x'.repeat(65537),
  ]) assert.throws(() => parseAnswerText(invalid), invalid.slice(0, 70));
});

test('QR TNMaker 2025 type 7 giữ mã 007 và vị trí ô bỏ trống cả ba phần', () => {
  const payload = JSON.stringify({ success: true, type: 7, '007': 'A?CD#D?SD_????_SDDS#1.5_?_-2', '409': 'BC#DSSD' });
  assert.deepEqual(parseQr(payload).keys, {
    '007': { part1: ['A', '', 'C', 'D'], part2: ['Đ-SĐ', '', 'SĐĐS'], part3: ['1,5', '', '-2'] },
    '409': { part1: ['B', 'C'], part2: ['ĐSSĐ'], part3: [] },
  });
  assert.throws(() => parseQr('{"success":true,"type":7,"007":"A#SD#1"}'), /đúng 4 vị trí/);
});

test('QR đáp án và bài làm giữ số 0 đầu, tiếng Việt và nhiều lựa chọn', () => {
  const payloads = [
    { type: 'key', code: '0101', answers: { part1: ['A|B', '*'], part2: ['ĐSĐS'], part3: ['1,5'] } },
    { type: 'key', code: '0101', answers: { part1: ['A|B', '*'], part2: ['ĐSĐS'], part3: ['*', '1,5|1.50'] } },
    { type: 'submission', code: '007', sbd: '00001001', answers: { part1: ['AB', ''], part2: [['Đ', '', 'Đ', 'S']], part3: ['1,5'] } },
  ];
  for (const payload of payloads) {
    const qr = qrMatrix(payload);
    const n = qr.getModuleCount();
    const size = (n + 8) * 4;
    const data = new Uint8ClampedArray(size ** 2 * 4).fill(255);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      if (!qr.isDark(y, x)) continue;
      for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) {
        const pixel = (((y + 4) * 4 + dy) * size + (x + 4) * 4 + dx) * 4;
        data.fill(0, pixel, pixel + 3);
      }
    }
    assert.deepEqual(readQrPixels({ data, width: size, height: size }), payload);
  }
  assert.throws(() => parseQr('https://example.org/'));
  assert.throws(() => qrMatrix({ ...payloads[2], sbd: 1001 }));
});

test('QR đáp án TNMaker (type 6) đọc được nhiều mã đề, Phần I–III và số 0 đầu', () => {
  const text = JSON.stringify({
    success: true,
    type: 6,
    '101': 'ABCD?A#ĐĐSĐ_SĐĐĐ#485_1.02',
    '0102': '?BCDA#SĐĐS#-1.5',
  });
  assert.deepEqual(parseQr(text), {
    type: 'keys',
    source: 'tnmaker',
    keys: {
      '101': { part1: ['A', 'B', 'C', 'D', '', 'A'], part2: ['ĐĐSĐ', 'SĐĐĐ'], part3: ['485', '1,02'] },
      '0102': { part1: ['', 'B', 'C', 'D', 'A'], part2: ['SĐĐS'], part3: ['-1,5'] },
    },
  });
  assert.deepEqual(parseQr('{"success":true,"type":6,"103":"AB#4.5_2"}').keys['103'],
    { part1: ['A', 'B'], part2: [], part3: ['4,5', '2'] });
  assert.deepEqual(parseQr('{"success":true,"type":6,"104":"AB#ĐSĐS"}').keys['104'],
    { part1: ['A', 'B'], part2: ['ĐSĐS'], part3: [] });
  assert.deepEqual(parseQr('{"success":true,"type":6,"105":"AB#ĐS_SĐĐĐ"}').keys['105'],
    { part1: ['A', 'B'], part2: ['ĐS', 'SĐĐĐ'], part3: [] });
  assert.throws(() => parseQr('{"success":true,"type":5,"101":"AB"}'));
  // Phiếu 5 đáp án (A–E) dùng chung với key-import, nên E hợp lệ; chữ ngoài A–E mới bị từ chối.
  assert.deepEqual(parseQr('{"success":true,"type":6,"101":"EBCD"}').keys['101'].part1, ['E', 'B', 'C', 'D']);
  assert.throws(() => parseQr('{"success":true,"type":6,"101":"FBCD"}'));
  assert.throws(() => parseQr('{"success":true,"type":6,"101":"AB#XD"}'));
  assert.throws(() => parseQr('{"success":true,"type":6,"101":"AB#Đ?S?#1"}'), /tối đa 4 ý/);
  assert.throws(() => parseQr('{"success":true,"type":6,"101":"AB#ĐSĐSĐS"}'), /tối đa 4 ý/);
  assert.throws(() => parseQr('{"success":true,"type":6,"12345":"AB"}'), /1–4 chữ số/);
  assert.throws(() => parseQr('{"success":true,"type":6,"101":"???"}'), /đang trống/);
  assert.throws(() => parseQr('{"success":true,"type":6,"A01":"AB"}'));
});

test('QR TNMaker type 6 giải mã được từ ảnh bitmap (Đ tiếng Việt, UTF-8)', () => {
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  const text = JSON.stringify({ success: true, type: 6, '101': 'ABCD#ĐSĐS_SĐSĐ#12.5_7' });
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  const size = (n + 8) * 4;
  const data = new Uint8ClampedArray(size ** 2 * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!qr.isDark(y, x)) continue;
    for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 4; dx++) {
      const pixel = (((y + 4) * 4 + dy) * size + (x + 4) * 4 + dx) * 4;
      data.fill(0, pixel, pixel + 3);
    }
  }
  const decoded = readQrPixels({ data, width: size, height: size });
  assert.equal(decoded.type, 'keys');
  assert.deepEqual(decoded.keys['101'], { part1: ['A', 'B', 'C', 'D'], part2: ['ĐSĐS', 'SĐSĐ'], part3: ['12,5', '7'] });
});

test('Phiếu mã đề 3 số đọc đúng 007 và không thay đổi phiếu 4 số', () => {
  const kind = '3part-3code';
  assert.equal(buildSheet(kind).bubbles.filter((b) => b.section === 'code').length, 30);
  assert.equal(buildSheet('3part').bubbles.filter((b) => b.section === 'code').length, 40);
  const image = renderSheetImage(kind, { sbd: '00001001', code: '007', part1: ['AB', 'C'] }, { rotateDeg: 2 });
  const result = decodeSheet(image, buildSheet(kind));
  assert.equal(result.code, '007');
  assert.equal(result.sbd, '00001001');
  assert.deepEqual(result.answers.part1.slice(0, 2), ['AB', 'C']);
});

test('Phần I: chấp nhận A, B hoặc AB, loại AC; câu sai đề cho điểm cả khi bỏ trắng', () => {
  for (const picked of ['A', 'B', 'AB', 'BA']) assert.equal(choiceMatches('A|B', picked), true);
  for (const picked of ['', 'AC', 'BC', 'D']) assert.equal(choiceMatches('A|B', picked), false);
  const exam = { sections: cloneSections('3part'), keys: { '007': { part1: ['A|B', '*', ''] } } };
  const { detail, max, score } = gradeResult(exam, '007', { part1: ['AB', '', 'A'] });
  assert.equal(score, .5);
  assert.equal(max, .5);
  assert.equal(detail.part1[1].waiver, true);
  assert.equal(detail.part1[2].skipped, true);
});

test('Phần III: "*" cho điểm cả câu kể cả bỏ trống, nhập Excel/CSV nhận "*"', () => {
  assert.equal(isValidPart3Key('*'), true);
  assert.equal(isValidPart3Key('1,5|1.50'), true);
  assert.equal(isValidPart3Key(''), false);
  assert.equal(isValidPart3Key('abc'), false);
  assert.equal(normalizePart3Key(' * '), '*');

  const exam = { sections: cloneSections('3part'), keys: { 101: { part1: [], part2: [], part3: ['*', '1,5'] } } };
  const { detail, score, max } = gradeResult(exam, '101', { part3: ['', '1,50'] });
  assert.equal(detail.part3[0].ok, true);
  assert.equal(detail.part3[0].waiver, true);
  assert.equal(detail.part3[0].points, 0.25);
  assert.equal(detail.part3[1].ok, true);
  assert.equal(score, 0.5);
  assert.equal(max, 0.5);

  // Bảng dọc Câu\Mã đề: ô "*" ở câu 23 được giữ nguyên, không báo lỗi số.
  const header = ['Câu\\Mã đề', '101'];
  const rows = [];
  for (let q = 1; q <= 28; q += 1) {
    let v = '';
    if (q <= 18) v = 'A';
    else if (q <= 22) v = 'ĐSĐS';
    else v = q === 23 ? '*' : String(q - 22);
    rows.push([q, v]);
  }
  const imported = importAnswerKeys([[header, ...rows]], cloneSections('3part'));
  assert.equal(imported.keys[101].part3[0], '*');
  assert.equal(imported.keys[101].part3[5], '6');

  // Bảng tổng hợp Câu\Mã đề: "*" ở câu 49 (phần III) vẫn nhận.
  const central = [['Câu\\Mã đề', '0111']];
  for (let q = 1; q <= 56; q += 1) {
    central.push([q, q <= 18 ? 'A' : q >= 41 && q <= 44 ? 'ĐSĐS' : q === 49 ? '*' : q >= 50 && q <= 54 ? '1,5' : '']);
  }
  const cen = importCentralKeys([central]);
  assert.equal(cen.keys['0111'].part3[0], '*');
  assert.equal(cen.keys['0111'].part3[5], '1,5');
});

// ---------------------------------------------------------------- Muse AI (báo cáo)

function buildMuseFixture() {
  const sections = cloneSections('3part');
  const q1 = sections.part1.count;
  const q2 = sections.part2.count;
  const q3 = sections.part3.count;
  const p1 = (right) => Array.from({ length: q1 }, (_, i) => (i < right ? 'A' : 'B'));
  const p2 = (rows) => rows.map((r) => String(r).padStart(4, 'A').slice(0, 4).split(''));
  const p3 = (right) => Array.from({ length: q3 }, (_, i) => (i < right ? '2' : '3'));
  const allA = Array(q1).fill('A');
  const key = {
    part1: allA,
    part2: Array(q2).fill('DSDS'),
    part3: Array(q3).fill('2'),
  };
  const exam = {
    id: 'exam-muse',
    name: 'Kiểm tra thử Muse',
    sections,
    keys: { '101': key, '102': key },
  };
  const students = [
    { sbd: '00001001', name: 'Nguyễn Văn An', className: '12A1', room: 'P01' },
    { sbd: '00001002', name: 'Trần Thị Bích', className: '12A1', room: 'P01' },
    { sbd: '00001003', name: 'Lê Văn Cường', className: '12A2', room: 'P02' },
    { sbd: '00001004', name: 'Phạm Thị Dung', className: '12A2', room: 'P02' },
  ];
  const answers = [
    { part1: p1(q1), part2: p2(['DSDS', 'DSDS', 'DSDS', 'DSDS']), part3: p3(q3) }, // 10
    { part1: p1(q1 - 4), part2: p2(['DSDS', 'DSDS', 'DSDA', 'DSDA']), part3: p3(4) }, // 7,5
    { part1: p1(10), part2: p2(['DSDS', 'DSSA', 'DSAA', 'AAAA']), part3: p3(2) }, // 4,5
    { part1: p1(4), part2: p2(['AAAA', 'AAAA', 'AAAA', 'AAAA']), part3: p3(0) }, // 1
  ];
  const results = answers.map((a, i) => {
    const code = i % 2 ? '102' : '101';
    const graded = gradeResult(exam, code, a);
    return {
      id: `r${i}`,
      examId: exam.id,
      code,
      sbd: students[i].sbd,
      score: graded.score,
      max: graded.max,
      detail: graded.detail,
    };
  });
  return { exam, results, students, sections };
}

test('Muse: buildLearningAnalysis tổng hợp phổ điểm, phần, câu và ẩn danh mặc định', () => {
  const { exam, results, students } = buildMuseFixture();
  const analysis = buildLearningAnalysis({
    exam,
    results,
    students,
    scopeLabel: 'Lọc: Lớp 12A1',
    generatedAt: '2026-12-19T00:00:00.000Z',
  });
  assert.equal(analysis.n, 4);
  assert.equal(analysis.includeNames, false);

  const { payload, directory, warnings } = analysis;
  assert.equal(payload.thongTin.kyThi, 'Kiểm tra thử Muse');
  assert.equal(payload.thongTin.cheDoHocSinh, 'anDanhMaHS');
  assert.equal(payload.thongTin.phamVi, 'Lọc: Lớp 12A1');
  assert.equal(payload.thongTin.soBaiCoDiem, 4);
  assert.equal(payload.thongTin.thoiDiemPhanTich, '2026-12-19T00:00:00.000Z');
  assert.deepEqual(payload.thongTin.diemToiDaCacMa, [10]);

  assert.equal(payload.tongQuan.diemTrungBinh, 5.75);
  assert.equal(payload.tongQuan.trungVi, 6);
  assert.equal(payload.tongQuan.doLechChuan, 3.88);
  assert.equal(payload.tongQuan.thapNhat, 1);
  assert.equal(payload.tongQuan.caoNhat, 10);
  assert.equal(payload.tongQuan.tiLeTu5TroLen, 50);
  assert.equal(payload.tongQuan.tiLeTu8TroLen, 25);
  const phoDiem = payload.tongQuan.phoDiem;
  assert.equal(Object.values(phoDiem).reduce((a, b) => a + b, 0), 4);
  assert.equal(phoDiem['1–<2'], 1);
  assert.equal(phoDiem['4–<5'], 1);
  assert.equal(phoDiem['7–<8'], 1);
  assert.equal(phoDiem['9–10'], 1);

  // Ẩn danh: payload chỉ có mã HS; bảng đối chiếu tên/SBD giữ riêng trên máy.
  assert.deepEqual(payload.hocSinh.map((r) => r.ma), ['HS01', 'HS02', 'HS03', 'HS04']);
  assert.deepEqual(payload.hocSinh[0], {
    ma: 'HS01',
    lop: '12A1',
    phong: 'P01',
    diem10: 10,
    phanI: '18/18',
    phanII: '16/16',
    phanIII: '6/6',
  });
  const payloadText = JSON.stringify(payload);
  assert.ok(!payloadText.includes('Nguyễn Văn An'));
  assert.ok(!payloadText.includes('00001001'));
  assert.equal(directory.length, 4);
  assert.equal(directory[0].hoTen, 'Nguyễn Văn An');
  assert.equal(directory[0].sbd, '00001001');

  // Phần II tách rõ tỉ lệ đúng cả câu và tỉ lệ ý đúng.
  assert.equal(payload.theoPhan.I.soDung, 46);
  assert.equal(payload.theoPhan.I.tiLeDung, 63.9);
  assert.equal(payload.theoPhan.II.soCau, 4);
  assert.equal(payload.theoPhan.II.dungCaCau, 7);
  assert.equal(payload.theoPhan.II.tiLeDungCaCau, 43.8);
  assert.equal(payload.theoPhan.II.tiLeYTrungBinh, 59.4);
  const cauII = payload.cauHoi.filter((q) => q.ma.startsWith('II.'));
  assert.deepEqual(cauII[0], { ma: 'II.1', luotBai: 4, soDung: 3, tiLeDung: 75, tiLeY: 75 });
  assert.deepEqual(cauII[1], { ma: 'II.2', luotBai: 4, soDung: 2, tiLeDung: 50, tiLeY: 62.5 });
  assert.ok(payload.cauHoi.every((q) => !('tiLeY' in q) || q.ma.startsWith('II.')));

  assert.ok(payload.cauKhoNhat.length > 0 && payload.cauKhoNhat.length <= 8);
  assert.ok(payload.cauDeNhat.length > 0 && payload.cauDeNhat.length <= 5);

  assert.deepEqual(payload.theoNhom.theoLop, [
    { ten: '12A1', soBai: 2, diemTrungBinh: 8.75, doLechChuan: 1.77 },
    { ten: '12A2', soBai: 2, diemTrungBinh: 2.75, doLechChuan: 2.47 },
  ]);
  assert.equal(payload.theoNhom.theoPhong.length, 2);
  assert.deepEqual(payload.nhomHocSinh, {
    canHoTro: ['HS03', 'HS04'],
    trungBinh: [],
    kha: ['HS02'],
    gioi: ['HS01'],
  });

  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /Cỡ mẫu nhỏ \(4 bài\)/);
  assert.match(warnings[1], /Phân tích gộp 2 lớp \(12A1, 12A2\)/);
  assert.deepEqual(payload.thongTin.canhBao, warnings);
});

test('Muse: buildLearningAnalysis có tùy chọn gửi kèm họ tên/SBD và chặn dữ liệu rỗng', () => {
  const { exam, results, students } = buildMuseFixture();
  const withNames = buildLearningAnalysis({ exam, results, students, includeNames: true });
  assert.equal(withNames.payload.thongTin.cheDoHocSinh, 'coHoTenVaSBD');
  assert.equal(withNames.payload.hocSinh[0].hoTen, 'Nguyễn Văn An');
  assert.equal(withNames.payload.hocSinh[0].sbd, '00001001');

  assert.throws(() => buildLearningAnalysis({ results, students }), /Chưa chọn kỳ thi/);
  assert.throws(() => buildLearningAnalysis({ exam: { name: 'x' }, results }), /thiếu cấu hình phần/);
  assert.throws(
    () => buildLearningAnalysis({ exam, results: [{ ...results[0], max: 0 }], students }),
    /Chưa có bài nào được chấm điểm/
  );
});

test('Muse: buildMuseMessages dựng system + user, ẩn danh mặc định, không lẫn tên học sinh', () => {
  const { exam, results, students } = buildMuseFixture();
  const built = buildMuseMessages({
    exam,
    results,
    students,
    scopeLabel: 'Lọc: Lớp 12A1',
    generatedAt: '2026-12-19T00:00:00.000Z',
  });
  assert.equal(built.messages.length, 2);
  assert.equal(built.messages[0].role, 'system');
  assert.equal(built.messages[0].content, MUSE_SYSTEM_PROMPT);
  assert.equal(built.messages[1].role, 'user');
  const user = built.messages[1].content;
  assert.match(user, /Kiểm tra thử Muse/);
  assert.match(user, /Lọc: Lớp 12A1/);
  assert.match(user, /"cheDoHocSinh":"anDanhMaHS"/);
  assert.match(user, /"ma":"HS01"/);
  assert.match(user, /chỉ gọi học sinh bằng mã/);
  assert.ok(!user.includes('Nguyễn Văn An'));
  assert.ok(!user.includes('00001001'));
  assert.match(MUSE_SYSTEM_PROMPT, /Markdown/);
  assert.match(MUSE_SYSTEM_PROMPT, /không bịa/);

  const named = buildMuseMessages({ exam, results, students, includeNames: true });
  assert.match(named.messages[1].content, /Nguyễn Văn An/);
  assert.match(named.messages[1].content, /"cheDoHocSinh":"coHoTenVaSBD"/);
  assert.ok(!named.messages[1].content.includes('chỉ gọi học sinh bằng mã'));

  const prompt = messagesToManualPrompt(built.messages);
  assert.ok(prompt.startsWith(MUSE_SYSTEM_PROMPT));
  assert.ok(prompt.includes('\n\n---\n\n'));
  assert.ok(prompt.includes('"ma":"HS01"'));
  assert.equal(messagesToManualPrompt([]), '');
  assert.equal(messagesToManualPrompt(null), '');
});

test('Muse: parseMuseResponse đọc choices, usage và tách link Thread của gateway', () => {
  const parsed = parseMuseResponse({
    model: 'muse-chat',
    choices: [{ message: { content: '## 1. Tổng quan\nĐiểm TB 5,75.\n\nThread: https://muse.ai/thread/abc-123\n' } }],
    usage: { prompt_tokens: 10, completion_tokens: 30, total_tokens: 40 },
  });
  assert.equal(parsed.content, '## 1. Tổng quan\nĐiểm TB 5,75.');
  assert.equal(parsed.threadUrl, 'https://muse.ai/thread/abc-123');
  assert.equal(parsed.model, 'muse-chat');
  assert.equal(parsed.usage.total_tokens, 40);

  const parts = parseMuseResponse({
    choices: [{ message: { content: [{ type: 'text', text: 'Phần 1 ' }, { text: 'phần 2' }] } }],
  });
  assert.equal(parts.content, 'Phần 1 phần 2');
  assert.equal(parts.threadUrl, '');

  assert.throws(() => parseMuseResponse(null), /không hợp lệ/);
  assert.throws(() => parseMuseResponse({ choices: [] }), /không trả về nội dung/);
  assert.throws(
    () => parseMuseResponse({ choices: [{ message: { content: 'Thread: https://muse.ai/thread/x' } }] }),
    /không trả về nội dung/
  );
});

test('Muse: renderMarkdown escape an toàn, không chạy HTML/JS lạ, dựng đủ bảng/đề mục/danh sách', () => {
  const md = [
    '## 1. Tổng quan',
    '',
    'Điểm TB **5,75**; xem [Muse](https://muse.ai/thread/abc).',
    '',
    '- Mục A',
    '  - Mục con',
    '- Mục B',
    '',
    '1. Bước một',
    '2. Bước hai',
    '',
    '| Câu | Tỉ lệ |',
    '| --- | ---: |',
    '| I.1 | 75% |',
    '',
    '> Ghi chú <quan trọng>',
    '',
    '```js',
    'const x = "<tag>";',
    '```',
    '',
    '<img src=x onerror=alert(1)> & [x](javascript:alert(1)) và `<b>code</b>`',
  ].join('\n');
  const html = renderMarkdown(md);
  assert.ok(html.includes('<h2>1. Tổng quan</h2>'));
  assert.ok(html.includes('<strong>5,75</strong>'));
  assert.ok(
    html.includes('<a href="https://muse.ai/thread/abc" target="_blank" rel="noopener noreferrer">Muse</a>')
  );
  assert.ok(html.includes('<ul><li>Mục A<ul><li>Mục con</li></ul></li><li>Mục B</li></ul>'));
  assert.ok(html.includes('<ol><li>Bước một</li><li>Bước hai</li></ol>'));
  assert.ok(html.includes('<div class="muse-table-wrap"><table class="muse-table">'));
  assert.ok(html.includes('<thead><tr><th>Câu</th><th>Tỉ lệ</th></tr></thead>'));
  assert.ok(html.includes('<tbody><tr><td>I.1</td><td>75%</td></tr></tbody>'));
  assert.ok(html.includes('<blockquote>Ghi chú &lt;quan trọng&gt;</blockquote>'));
  assert.ok(html.includes('<pre class="muse-code"><code>const x = &quot;&lt;tag&gt;&quot;;</code></pre>'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt; &amp; [x](javascript:alert(1))'));
  assert.ok(html.includes('<code>&lt;b&gt;code&lt;/b&gt;</code>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('href="javascript'));
  assert.ok(!html.includes('<b>'));
  assert.equal(escapeHtml(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
});

// ---------------------------------------------------------------- Muse AI (client)

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

test('Muse: mặc định kết nối theo máy — localhost dùng gateway, HTTPS dùng Meta API', () => {
  assert.equal(isLocalHostname('localhost'), true);
  assert.equal(isLocalHostname('127.0.0.1'), true);
  assert.equal(isLocalHostname('[::1]'), true);
  assert.equal(isLocalHostname('abc.localhost'), true);
  assert.equal(isLocalHostname('kimkenpkl.github.io'), false);
  assert.equal(isLocalHostname(''), false);

  assert.deepEqual(defaultMuseSettings({ hostname: 'localhost' }), {
    profile: 'gateway',
    endpoint: 'http://127.0.0.1:1412/v1',
    model: 'muse-chat',
    apiKey: '',
  });
  assert.deepEqual(defaultMuseSettings({ hostname: 'kimkenpkl.github.io' }), {
    profile: 'meta',
    endpoint: 'https://api.meta.ai/v1',
    model: 'muse-spark-1.3',
    apiKey: '',
  });
  assert.equal(MUSE_PROFILES.gateway.needsKey, true);
  assert.equal(MUSE_PROFILES.meta.needsKey, true);
  assert.equal(MUSE_PROFILES.custom.needsKey, false);
});

test('Muse: chuẩn hoá cài đặt, lưu/đọc/xóa riêng trong localStorage máy này', () => {
  const base = defaultMuseSettings({ hostname: 'localhost' });
  assert.deepEqual(normalizeMuseSettings({ profile: 'meta' }, base), {
    profile: 'meta',
    endpoint: 'https://api.meta.ai/v1',
    model: 'muse-spark-1.3',
    apiKey: '',
  });
  assert.deepEqual(
    normalizeMuseSettings(
      { profile: 'custom', endpoint: ' https://ai.example.com/v1/ ', model: ' muse-x ', apiKey: ' sk-abc ' },
      base
    ),
    { profile: 'custom', endpoint: 'https://ai.example.com/v1/', model: 'muse-x', apiKey: 'sk-abc' }
  );
  const fallback = normalizeMuseSettings({ profile: 'khong-co', endpoint: '   ' }, base);
  assert.equal(fallback.profile, 'gateway');
  assert.equal(fallback.endpoint, 'http://127.0.0.1:1412/v1');
  assert.equal(fallback.model, 'muse-chat');

  const storage = fakeStorage();
  assert.equal(MUSE_SETTINGS_KEY, 'kim-grade:muse:v1');
  const saved = saveMuseSettings({ profile: 'meta', apiKey: 'sk-secret' }, storage);
  assert.equal(saved.endpoint, 'https://api.meta.ai/v1');
  assert.ok(storage.getItem(MUSE_SETTINGS_KEY).includes('sk-secret'));
  assert.deepEqual(loadMuseSettings(storage), {
    profile: 'meta',
    endpoint: 'https://api.meta.ai/v1',
    model: 'muse-spark-1.3',
    apiKey: 'sk-secret',
  });

  storage.setItem(MUSE_SETTINGS_KEY, '{hỏng');
  assert.deepEqual(loadMuseSettings(storage), defaultMuseSettings());
  clearMuseSettings(storage);
  assert.equal(storage.getItem(MUSE_SETTINGS_KEY), null);
  assert.throws(
    () => saveMuseSettings({ profile: 'meta', apiKey: 'sk' }, null),
    (err) => err instanceof MuseError && err.code === 'storage'
  );
});

test('Muse: chatCompletionsUrl chuẩn hoá địa chỉ API thành /chat/completions', () => {
  assert.equal(chatCompletionsUrl('https://api.meta.ai/v1'), 'https://api.meta.ai/v1/chat/completions');
  assert.equal(chatCompletionsUrl('http://127.0.0.1:1412/v1/'), 'http://127.0.0.1:1412/v1/chat/completions');
  assert.equal(
    chatCompletionsUrl('https://api.meta.ai/v1/chat/completions'),
    'https://api.meta.ai/v1/chat/completions'
  );
  assert.equal(chatCompletionsUrl('https://api.meta.ai/v1?x=1#frag'), 'https://api.meta.ai/v1/chat/completions');
  assert.throws(() => chatCompletionsUrl(''), (err) => err instanceof MuseError && err.code === 'config');
  assert.throws(() => chatCompletionsUrl('api.meta.ai/v1'), (err) => err instanceof MuseError && err.code === 'config');
  assert.throws(() => chatCompletionsUrl('ftp://api.meta.ai/v1'), (err) => err instanceof MuseError && err.code === 'config');
});

await testAsync('Muse: chatCompletion gọi đúng request, đọc báo cáo và tách link Thread', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          model: 'muse-spark-1.3',
          choices: [
            {
              message: {
                content: '## 1. Tổng quan\nĐiểm TB 5,75.\n\nThread: https://muse.ai/thread/abc-123',
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 30, total_tokens: 321 },
        }),
    };
  };
  const res = await chatCompletion({
    settings: {
      profile: 'meta',
      endpoint: 'https://api.meta.ai/v1',
      model: 'muse-spark-1.3',
      apiKey: 'sk-test-secret',
    },
    messages: [{ role: 'user', content: 'xin chào' }],
    fetchImpl,
    maxTokens: 800,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.meta.ai/v1/chat/completions');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer sk-test-secret');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    model: 'muse-spark-1.3',
    messages: [{ role: 'user', content: 'xin chào' }],
    stream: false,
    max_tokens: 800,
  });
  assert.equal(res.content, '## 1. Tổng quan\nĐiểm TB 5,75.');
  assert.equal(res.threadUrl, 'https://muse.ai/thread/abc-123');
  assert.equal(res.model, 'muse-spark-1.3');
  assert.equal(res.usage.total_tokens, 321);
  assert.equal(res.endpoint, 'https://api.meta.ai/v1');
  assert.equal(res.requestedModel, 'muse-spark-1.3');
});

await testAsync('Muse: lỗi HTTP/mạng thành MuseError tiếng Việt và không lộ API key', async () => {
  const settings = {
    profile: 'meta',
    endpoint: 'https://api.meta.ai/v1',
    model: 'muse-spark-1.3',
    apiKey: 'sk-bi-mat-123',
  };
  const messages = [{ role: 'user', content: 'xin chào' }];
  const reply = (status, payload) => async () => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof payload === 'string' ? payload : JSON.stringify(payload)),
  });
  const expectErr = async (status, payload, code) => {
    let thrown = null;
    try {
      await chatCompletion({ settings, messages, fetchImpl: reply(status, payload) });
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof MuseError, `phải ném MuseError cho HTTP ${status}`);
    assert.equal(thrown.code, code);
    assert.equal(thrown.status, status);
    assert.ok(!thrown.message.includes('sk-bi-mat-123'), 'không được lộ API key trong thông báo');
    assert.ok(!String(thrown.hint || '').includes('sk-bi-mat-123'));
    return thrown;
  };
  const auth = await expectErr(401, { error: { message: 'Invalid key sk-bi-mat-123' } }, 'auth');
  assert.ok(auth.message.includes('***'));
  await expectErr(403, { error: 'forbidden' }, 'auth');
  await expectErr(404, { error: { message: 'model not found' } }, 'not-found');
  await expectErr(429, 'rate limited', 'rate-limit');
  await expectErr(400, { error: { message: 'bad' } }, 'bad-request');
  await expectErr(500, 'server boom', 'server');

  let netErr = null;
  try {
    await chatCompletion({
      settings: {
        profile: 'gateway',
        endpoint: 'http://127.0.0.1:1412/v1',
        model: 'muse-chat',
        apiKey: 'k',
      },
      messages,
      fetchImpl: async () => {
        throw new Error('Failed to fetch');
      },
    });
  } catch (err) {
    netErr = err;
  }
  assert.ok(netErr instanceof MuseError);
  assert.equal(netErr.code, 'network');
  assert.match(netErr.message, /Muse Gateway/);
  assert.match(netErr.hint, /localhost/);

  // Phản hồi không phải JSON / thiếu nội dung
  let parseErr = null;
  try {
    await chatCompletion({ settings, messages, fetchImpl: reply(200, '<html>oops</html>') });
  } catch (err) {
    parseErr = err;
  }
  assert.ok(parseErr instanceof MuseError);
  assert.equal(parseErr.code, 'parse');
});

await testAsync('Muse: timeout, hủy chủ động và kiểm tra kết nối ngắn', async () => {
  const hangingFetch = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  let timedOut = null;
  const started = Date.now();
  try {
    await chatCompletion({
      settings: { profile: 'custom', endpoint: 'https://ai.example.com/v1', model: 'm', apiKey: '' },
      messages: [{ role: 'user', content: 'x' }],
      fetchImpl: hangingFetch,
      timeoutMs: 30,
    });
  } catch (err) {
    timedOut = err;
  }
  assert.ok(timedOut instanceof MuseError);
  assert.equal(timedOut.code, 'timeout');
  assert.ok(Date.now() - started < 2000);

  const ctrl = new AbortController();
  ctrl.abort();
  let aborted = null;
  try {
    await chatCompletion({
      settings: { profile: 'custom', endpoint: 'https://ai.example.com/v1', model: 'm' },
      messages: [{ role: 'user', content: 'x' }],
      fetchImpl: hangingFetch,
      timeoutMs: 5000,
      signal: ctrl.signal,
    });
  } catch (err) {
    aborted = err;
  }
  assert.ok(aborted instanceof MuseError);
  assert.equal(aborted.code, 'aborted');

  let seen = null;
  const res = await testMuseConnection({
    settings: { profile: 'custom', endpoint: 'https://ai.example.com/v1', model: 'm' },
    fetchImpl: async (url, init) => {
      seen = { url, init, body: JSON.parse(init.body) };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
      };
    },
  });
  assert.equal(res.content, 'OK');
  assert.equal(seen.url, 'https://ai.example.com/v1/chat/completions');
  assert.equal(seen.body.messages.at(-1).content, 'Trả lời đúng một từ: OK');
  assert.equal(seen.body.stream, false);
  assert.ok(!('Authorization' in seen.init.headers));
});


test('Docscan: nhận diện 4 góc tờ phiếu trên mặt bàn và làm thẳng để đọc được', () => {
  const exam = makeExam();
  const keys = exam.keys[101];
  const marks = {
    sbd: '00123456',
    code: '101',
    part1: keys.part1,
    part2: keys.part2,
    part3: keys.part3,
  };
  const sheetImg = renderSheetImage('3part', marks, { pxPerMm: 2.4 });
  // Ảnh chụp: tờ phiếu nằm nghiêng trên mặt bàn tối.
  const W = 900;
  const H = 1100;
  const bg = [108, 102, 94];
  const quad = [
    { x: 150, y: 90 },
    { x: 770, y: 140 },
    { x: 800, y: 1010 },
    { x: 110, y: 960 },
  ];
  const photo = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    photo[i * 4] = bg[0];
    photo[i * 4 + 1] = bg[1];
    photo[i * 4 + 2] = bg[2];
    photo[i * 4 + 3] = 255;
  }
  const sw = sheetImg.width;
  const sh = sheetImg.height;
  const inv = solveHomography(
    quad.map((p) => [p.x, p.y]),
    [[0, 0], [sw, 0], [sw, sh], [0, sh]]
  );
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = mapPoint(inv, x, y);
      if (p.x < 0 || p.y < 0 || p.x >= sw - 1 || p.y >= sh - 1) continue;
      const si = (Math.round(p.y) * sw + Math.round(p.x)) * 4;
      const di = (y * W + x) * 4;
      photo[di] = sheetImg.data[si];
      photo[di + 1] = sheetImg.data[si + 1];
      photo[di + 2] = sheetImg.data[si + 2];
    }
  }
  const imageData = { width: W, height: H, data: photo };
  const found = detectPaperQuad(imageData);
  assert.ok(found, 'phải tìm thấy 4 góc tờ phiếu');
  for (let i = 0; i < 4; i += 1) {
    const d = Math.hypot(found[i].x - quad[i].x, found[i].y - quad[i].y);
    assert.ok(d < 24, `góc ${i} lệch ${d.toFixed(1)} px`);
  }
  const flat = warpQuad(imageData, found, { maxWidth: 1100 });
  const r = decodeSheet(flat, buildSheet('3part'), { maxWidth: 1600 });
  assert.equal(r.code, '101');
  assert.equal(r.sbd, '00123456');
  assert.deepEqual(r.answers.part1, keys.part1);
  assert.deepEqual(r.answers.part2.map((x) => x.join('')), keys.part2);
  assert.equal(detectPaperQuad({ width: 4, height: 4, data: new Uint8ClampedArray(64).fill(255) }), null);
});

test('OMR: vệt chói đèn phủ ô đã tô vẫn đọc đúng đáp án kèm cờ glare', () => {
  const sheet = buildSheet('3part');
  const bubbleA = sheet.bubbles.find((b) => b.section === 'part1' && b.q === 0 && b.char === 'A');
  const marks = {
    sbd: '00123456',
    code: '101',
    part1: Array.from({ length: 18 }, (_, i) => 'ABCD'[i % 4]),
    part2: Array(4).fill('ĐSĐS'),
    part3: ['1,5', '12', '0,25', '7', '100', '3,14'],
  };
  const image = renderSheetImage('3part', marks, {
    pxPerMm: 4,
    glare: { cx: bubbleA.x, cy: bubbleA.y, rx: 3, ry: 3, strength: 1 },
  });
  const r = decodeSheet(image, sheet, { maxWidth: 1600 });
  assert.equal(r.answers.part1[0], 'A', 'ô bị chói một phần vẫn phải đọc đúng');
  assert.deepEqual(r.answers.part1.slice(1), marks.part1.slice(1), 'các câu khác không được lệch');
  const glare = r.flags.filter((f) => f.type === 'glare' && f.key === 'part1|0|0');
  assert.equal(glare.length, 1, 'phải có cờ glare để chặn tự-lưu và soát tay: ' + JSON.stringify(r.flags));
  assert.equal(glare[0].chosen, 'A');
});

test('OMR: ảnh lệch sáng gradient và mờ sương vẫn đọc đúng SBD/mã đề/đáp án', () => {
  const sheet = buildSheet('3part');
  const marks = {
    sbd: '00123456',
    code: '101',
    part1: Array.from({ length: 18 }, (_, i) => 'ABCD'[i % 4]),
    part2: Array(4).fill('ĐSĐS'),
    part3: ['1,5', '12', '0,25', '7', '100', '3,14'],
  };
  for (const illum of [{ gradX: 0.55 }, { gradX: -0.55 }, { factor: 0.55, offset: 110 }]) {
    const image = renderSheetImage('3part', marks, { pxPerMm: 4, illum });
    const r = decodeSheet(image, sheet, { maxWidth: 1600 });
    assert.equal(r.sbd, '00123456', `illum ${JSON.stringify(illum)}`);
    assert.equal(r.code, '101', `illum ${JSON.stringify(illum)}`);
    assert.deepEqual(r.answers.part1, marks.part1, `illum ${JSON.stringify(illum)}`);
    marks.part3.forEach((v, i) => {
      assert.ok(answerMatches(v, r.answers.part3[i]), `illum ${JSON.stringify(illum)} phần III câu ${i + 1}: ${r.answers.part3[i]} != ${v}`);
    });
  }
});

test('Docscan: nền bàn lệch sáng gradient vẫn nhận đúng 4 góc và đọc được', () => {
  const marks = {
    sbd: '00123456',
    code: '101',
    part1: Array.from({ length: 18 }, (_, i) => 'ABCD'[i % 4]),
    part2: Array(4).fill('ĐSĐS'),
    part3: ['1,5', '12', '0,25', '7', '100', '3,14'],
  };
  const sheetImg = renderSheetImage('3part', marks, { pxPerMm: 2.4 });
  const W = 900;
  const H = 1100;
  const quad = [
    { x: 150, y: 90 },
    { x: 770, y: 140 },
    { x: 800, y: 1010 },
    { x: 110, y: 960 },
  ];
  const photo = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const v = Math.round(65 + (x / W) * 125);
      const i = (y * W + x) * 4;
      photo[i] = v;
      photo[i + 1] = Math.max(0, v - 6);
      photo[i + 2] = Math.max(0, v - 14);
      photo[i + 3] = 255;
    }
  }
  const sw = sheetImg.width;
  const sh = sheetImg.height;
  const inv = solveHomography(
    quad.map((p) => [p.x, p.y]),
    [[0, 0], [sw, 0], [sw, sh], [0, sh]]
  );
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = mapPoint(inv, x, y);
      if (p.x < 0 || p.y < 0 || p.x >= sw - 1 || p.y >= sh - 1) continue;
      const si = (Math.round(p.y) * sw + Math.round(p.x)) * 4;
      const di = (y * W + x) * 4;
      photo[di] = sheetImg.data[si];
      photo[di + 1] = sheetImg.data[si + 1];
      photo[di + 2] = sheetImg.data[si + 2];
    }
  }
  const imageData = { width: W, height: H, data: photo };
  const found = detectPaperQuad(imageData);
  assert.ok(found, 'phải tìm thấy 4 góc trên nền gradient');
  for (let i = 0; i < 4; i += 1) {
    const d = Math.hypot(found[i].x - quad[i].x, found[i].y - quad[i].y);
    assert.ok(d < 24, `góc ${i} lệch ${d.toFixed(1)} px`);
  }
  const flat = warpQuad(imageData, found, { maxWidth: 1100 });
  const r = decodeSheet(flat, buildSheet('3part'), { maxWidth: 1600 });
  assert.equal(r.sbd, '00123456');
  assert.equal(r.code, '101');
  assert.deepEqual(r.answers.part1, marks.part1);
});

await testAsync('Cloudflare Worker: health, CORS, proxy Groq, Workers AI và chặn token', async () => {
  const worker = (await import('../worker/src/index.js')).default;
  const envBase = { ALLOWED_ORIGINS: 'https://kimkenpkl.github.io,http://localhost:5199' };

  let res = await worker.fetch(new Request('https://worker.example/health'), { ...envBase, GROQ_API_KEY: 'gk-test' });
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.providers.groq, true);
  assert.equal(body.providers.workersAi, false);
  assert.equal(body.provider, 'groq');

  res = await worker.fetch(new Request('https://worker.example/v1/chat/completions', {
    method: 'OPTIONS',
    headers: { Origin: 'https://kimkenpkl.github.io', 'Access-Control-Request-Method': 'POST' },
  }), { ...envBase, GROQ_API_KEY: 'gk-test' });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://kimkenpkl.github.io');

  res = await worker.fetch(new Request('https://worker.example/v1/chat/completions', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
  }), { ...envBase, GROQ_API_KEY: 'gk-test' });
  assert.notEqual(res.headers.get('access-control-allow-origin'), 'https://evil.example');

  const realFetch = globalThis.fetch;
  let seen = null;
  globalThis.fetch = async (url, init) => {
    seen = { url: String(url), init };
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'OK Groq' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    res = await worker.fetch(new Request('https://worker.example/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://kimkenpkl.github.io' },
      body: JSON.stringify({ model: 'llama-3.3-70b-versatile', messages: [{ role: 'user', content: 'hi' }] }),
    }), { ...envBase, GROQ_API_KEY: 'gk-test' });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.choices[0].message.content, 'OK Groq');
    assert.ok(seen.url.includes('api.groq.com'), seen.url);
    assert.equal(seen.init.headers.Authorization, 'Bearer gk-test');

    res = await worker.fetch(new Request('https://worker.example/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://kimkenpkl.github.io' },
      body: JSON.stringify({ messages: [] }),
    }), { ...envBase });
    assert.equal(res.status, 503, 'chưa đặt provider nào phải báo 503 kèm hướng dẫn');

    res = await worker.fetch(new Request('https://worker.example/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://kimkenpkl.github.io' },
      body: JSON.stringify({ messages: [] }),
    }), { ...envBase, GROQ_API_KEY: 'gk-test', WORKER_TOKEN: 's3cret' });
    assert.equal(res.status, 401, 'có WORKER_TOKEN mà không gửi token phải bị chặn');
  } finally {
    globalThis.fetch = realFetch;
  }

  const envAi = {
    ...envBase,
    AI: {
      run: async (model, input) => {
        assert.ok(String(model).startsWith('@cf/'), model);
        assert.equal(input.messages[0].content, 'hi');
        return { response: 'Xin chào từ Workers AI' };
      },
    },
  };
  res = await worker.fetch(new Request('https://worker.example/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5199' },
    body: JSON.stringify({ model: 'muse-chat', messages: [{ role: 'user', content: 'hi' }] }),
  }), envAi);
  assert.equal(res.status, 200);
  body = await res.json();
  assert.equal(body.choices[0].message.content, 'Xin chào từ Workers AI');
});

const { buildStudentProfiles, summarizeTrend } = await import('../js/student-progress.js');

test('Tiến độ học sinh: summarizeTrend phân loại tiến bộ/đi xuống/đi ngang', () => {
  assert.equal(summarizeTrend([]).direction, 'insufficient');
  assert.equal(summarizeTrend([]).latest, null);
  assert.equal(summarizeTrend([80]).direction, 'insufficient');
  assert.equal(summarizeTrend([80]).delta, null);
  const up = summarizeTrend([50, 60, 75]);
  assert.equal(up.direction, 'up');
  assert.equal(up.delta, 15);
  assert.ok(Math.abs(up.slope - 12.5) < 1e-9, `slope=${up.slope}`);
  assert.equal(up.latest, 75);
  assert.equal(up.best, 75);
  const down = summarizeTrend([90, 70, 55]);
  assert.equal(down.direction, 'down');
  assert.equal(down.downStreak, 2);
  assert.ok(Math.abs(down.slope + 17.5) < 1e-9, `slope=${down.slope}`);
  assert.equal(summarizeTrend([70, 71, 70]).direction, 'flat');
  assert.equal(summarizeTrend([50, 54]).direction, 'flat', '2 lần: delta < 5% là đi ngang');
  assert.equal(summarizeTrend([50, 56]).direction, 'up', '2 lần: delta >= 5% là tiến bộ');
  assert.equal(summarizeTrend([50, 44]).direction, 'down', '2 lần: delta <= -5% là đi xuống');
});

test('Tiến độ học sinh: gom theo SBD bỏ số 0 đầu, tổng các môn gần nhất', () => {
  const exams = [
    { id: 'cx', name: 'Chấm tập trung', central: true, subjectNames: { '01': 'Toán' } },
    { id: 'e-lit', name: 'Văn cuối kì' },
    { id: 'e-eng', name: 'Anh giữa kì' },
  ];
  const students = [{ sbd: '00123', name: 'Nguyễn An', className: '12A1', room: 'P01' }];
  const results = [
    { examId: 'e-lit', sbd: '0123', code: '201', score: 5, max: 10, createdAt: '2026-01-01T00:00:00.000Z' },
    { examId: 'e-lit', sbd: '0123', code: '201', score: 7.5, max: 10, createdAt: '2026-02-01T00:00:00.000Z' },
    { examId: 'cx', sbd: '0123', code: '0111', score: 8, max: 10, createdAt: '2026-02-10T00:00:00.000Z' },
    { examId: 'e-eng', sbd: '0123', code: '301', score: 9, max: 10, createdAt: '2026-02-20T00:00:00.000Z' },
    { examId: 'e-eng', sbd: '9999', code: '301', score: 4, max: 10, createdAt: '2026-02-20T00:00:00.000Z' },
  ];
  const profiles = buildStudentProfiles(results, exams, students);
  assert.equal(profiles.length, 2);
  const an = profiles.find((p) => p.key === 'sbd:123');
  assert.ok(an, 'SBD 0123 (bài chấm) và 00123 (danh bạ) phải gom cùng một học sinh');
  assert.equal(an.name, 'Nguyễn An');
  assert.equal(an.className, '12A1');
  assert.equal(an.attempts.length, 4);
  assert.deepEqual(an.attempts.map((a) => a.score), [5, 7.5, 8, 9], 'attempts xếp tăng theo thời gian');
  assert.equal(an.overall.direction, 'up');
  assert.equal(an.subjects['e-lit'].summary.direction, 'up');
  assert.equal(an.latestTotals.count, 3);
  assert.equal(an.latestTotals.total, 24.5);
  assert.equal(an.latestTotals.totalMax, 30);
  assert.equal(an.latestTotals.complete, true);
  assert.equal(an.latestTotals.bySubject['Toán'].score, 8);
  assert.equal(an.latestTotals.bySubject['Văn cuối kì'].score, 7.5);
  const other = profiles.find((p) => p.key === 'sbd:9999');
  assert.ok(other);
  assert.equal(other.latestTotals.count, 1);
  assert.equal(other.latestTotals.complete, false);
  assert.deepEqual(buildStudentProfiles([], [], []), []);
});

const { analyzeItems } = await import('../js/item-analysis.js');

test('Phân tích câu: độ khó, phân biệt, nhiễu loạn, ý Phần II và nhóm đáp án Phần III', () => {
  const exam = {
    id: 'ex-it',
    name: 'Phân tích câu thử',
    tolerance: 0,
    sections: {
      part1: { count: 2, pointsEach: 0.25 },
      part2: { count: 1, ideas: 4, points: [0.1, 0.25, 0.5, 1] },
      part3: { count: 1, pointsEach: 0.25, digits: 4 },
    },
    keys: { '101': { part1: ['A', 'B'], part2: ['ĐSĐS'], part3: ['1,5'] } },
  };
  const mk = (score, p1, p2, p3) => ({
    examId: 'ex-it', code: '101', sbd: '', score, max: 10,
    answers: { part1: p1, part2: [p2], part3: [p3] },
  });
  const ok2 = ['Đ', 'S', 'Đ', 'S'];
  const results = [
    mk(10, ['A', 'A'], ok2, '1.5'),
    mk(9, ['A', 'A'], ok2, '1,5'),
    mk(8, ['A', 'B'], ok2, '9'),
    mk(7, ['A', 'B'], ok2, '9'),
    mk(6, ['A', 'B'], ['Đ', 'Đ', 'Đ', 'S'], '9'),
    mk(5, ['A', 'B'], ['Đ', 'Đ', 'Đ', 'S'], '7'),
    mk(4, ['B', 'B'], ['Đ', 'S', 'S', 'S'], ''),
    mk(3, ['B', 'B'], ['', '', '', ''], '1,50'),
  ];
  const { items, reliability, studentCount } = analyzeItems(exam, results);
  assert.equal(studentCount, 8);
  assert.equal(reliability.itemCount, 4);
  const byLabel = Object.fromEntries(items.map((it) => [it.label, it]));

  const i1 = byLabel['I.1'];
  assert.equal(i1.correct, 6);
  assert.equal(i1.difficulty, 0.75);
  assert.equal(i1.discrimination, 1);
  assert.equal(i1.choices.A.count, 6);
  assert.equal(i1.choices.B.count, 2);
  assert.deepEqual(i1.mostCommonWrong, { choice: 'B', count: 2 });
  assert.ok(!i1.flags.includes('distractor-dominant'));

  const i2 = byLabel['I.2'];
  assert.equal(i2.correct, 6);
  assert.equal(i2.discrimination, -1);
  assert.ok(i2.flags.includes('negative-discrimination'), i2.flags.join(','));
  assert.ok(i2.pointBiserial < 0, `pointBiserial=${i2.pointBiserial}`);

  const ii1 = byLabel['II.1'];
  assert.equal(ii1.correct, 4);
  assert.equal(ii1.difficulty, 0.5);
  assert.ok(Math.abs(ii1.partialRate - 0.7813) < 1e-9, `partialRate=${ii1.partialRate}`);
  assert.equal(ii1.blankCount, 1);
  const y2 = ii1.ideas.find((idea) => idea.index === 1);
  assert.equal(y2.wrongCount, 3, 'Ý 2 sai ở 2 bài + 1 bài bỏ trống (bỏ trống tính là không đúng)');
  assert.equal(y2.correctRate, 0.625);
  assert.deepEqual(y2.mostCommonWrong, { got: 'Đ', count: 2 });

  const iii1 = byLabel['III.1'];
  assert.equal(iii1.correct, 3);
  assert.equal(iii1.difficulty, 0.375);
  assert.equal(iii1.blankCount, 1);
  assert.equal(iii1.groups.find((g) => g.answer === '1,5').count, 3, '1.5 và 1,50 gom cùng nhóm với 1,5');
  assert.equal(iii1.groups.find((g) => g.answer === '9').count, 3);
  assert.deepEqual(iii1.mostCommonWrong, { answer: '9', count: 3 });
});

test('Phân tích câu: Cronbach alpha trường hợp nhất quán hoàn toàn bằng 1', () => {
  const exam = {
    id: 'ex-alpha',
    name: 'Alpha thử',
    tolerance: 0,
    sections: {
      part1: { count: 2, pointsEach: 0.25 },
      part2: { count: 0, ideas: 4, points: [0.1, 0.25, 0.5, 1] },
      part3: { count: 0, pointsEach: 0.25, digits: 4 },
    },
    keys: { '101': { part1: ['A', 'B'], part2: [], part3: [] } },
  };
  const mk = (score, p1) => ({
    examId: 'ex-alpha', code: '101', sbd: '', score, max: 10,
    answers: { part1: p1, part2: [], part3: [] },
  });
  const { reliability } = analyzeItems(exam, [
    mk(10, ['A', 'B']),
    mk(10, ['A', 'B']),
    mk(0, ['C', 'D']),
    mk(0, ['C', 'D']),
  ]);
  assert.equal(reliability.itemCount, 2);
  assert.equal(reliability.studentCount, 4);
  assert.ok(Math.abs(reliability.alpha - 1) < 1e-9, `alpha=${reliability.alpha}`);
});

const { duplicateExamRecord } = await import('../js/state.js');

test('Nhân bản kỳ thi: bản sao độc lập, không mang id/ngày tạo gốc', () => {
  const src = {
    id: 'ex1',
    name: 'Kiểm tra Hóa',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    sections: { part1: { count: 18 } },
    keys: { '101': { part1: ['A'] } },
    subjectNames: { '01': 'Toán' },
  };
  const copy = duplicateExamRecord(src);
  assert.equal(copy.id, undefined);
  assert.equal(copy.createdAt, undefined);
  assert.equal(copy.updatedAt, undefined);
  assert.equal(copy.name, 'Kiểm tra Hóa (bản sao)');
  copy.keys['101'].part1[0] = 'B';
  copy.sections.part1.count = 99;
  assert.equal(src.keys['101'].part1[0], 'A', 'sửa bản sao không được chạm bản gốc');
  assert.equal(src.sections.part1.count, 18);
  assert.equal(duplicateExamRecord(copy).name, 'Kiểm tra Hóa (bản sao) 2');
  assert.equal(duplicateExamRecord(null).name, 'Chưa đặt tên bài (bản sao)');
});

const { customKind, customSheetError, sheetMeta } = await import('../js/layout.js');

test('Phiếu tuỳ chỉnh: dựng theo tên tc-..., thang điểm 10 và đọc lại trọn vòng', () => {
  const kind = customKind({ part1: 18, part2: 4, part3: 6, choices: 4, codeDigits: 4 });
  assert.equal(kind, 'tc-18-4-6-a4-m4');
  assert.equal(customSheetError({ part1: 18, part2: 4, part3: 6, choices: 4, codeDigits: 4 }), '');
  assert.ok(
    customSheetError({ part1: 200, part2: 40, part3: 24, choices: 5, codeDigits: 4 }).includes('Không vừa một mặt A4')
  );
  const meta = sheetMeta(kind);
  assert.equal(meta.layout, 'custom');
  assert.equal(meta.group, 'TC');
  const sheet = buildSheet(kind);
  assert.equal(sheet.bubbles.filter((b) => b.section === 'part1').length, 72);
  assert.equal(sheet.bubbles.filter((b) => b.section === 'part2').length, 32);
  assert.equal(sheet.bubbles.filter((b) => b.section === 'part3').length, 264);
  assert.equal(totalMax({ sections: cloneSections(kind) }), 10);
  const marks = {
    sbd: '00123456',
    code: '0101',
    part1: Array.from({ length: 18 }, (_, i) => 'ABCD'[i % 4]),
    part2: Array(4).fill('ĐSĐS'),
    part3: ['1,5', '12', '0,25', '7', '100', '3,14'],
  };
  const r = decodeSheet(renderSheetImage(kind, marks, { pxPerMm: 4 }), sheet, { maxWidth: 1600 });
  assert.equal(r.sbd, '00123456');
  assert.equal(r.code, '0101');
  assert.deepEqual(r.answers.part1, marks.part1);
  assert.deepEqual(r.answers.part2.map((x) => x.join('')), marks.part2);
  assert.deepEqual(r.answers.part3, marks.part3);
  assert.equal(r.flags.length, 0);
});

/** Nhân độ sáng từng điểm theo light(x, y), x và y chạy 0..1. */
function shade(image, light) {
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      const i = (y * image.width + x) * 4;
      const v = image.data[i] * light(x / image.width, y / image.height);
      image.data[i] = v;
      image.data[i + 1] = v;
      image.data[i + 2] = v;
    }
  }
  return image;
}

test('Đầu phiếu: chỗ ghi họ tên và lớp không đè lên lưới mã đề', () => {
  for (const kind of ['3part', '120q', 'mc-40-5', 'tc-50-4-6-a4-m4', 'tc-40-2-0-a5-m3']) {
    const dotted = buildSheet(kind).labels.filter((l) => l.text.includes('.....') && l.y < 60);
    assert.equal(dotted.length, 2, kind);
    // Dấu chấm Arial rộng 0,278 cỡ chữ; chữ khác lấy dư 0,7.
    for (const l of dotted) {
      const width = [...l.text].reduce((sum, ch) => sum + (ch === '.' || ch === ' ' ? 0.278 : 0.7) * l.size, 0);
      assert.ok(l.x + width < 58.5, kind + ': dòng chấm tới x = ' + (l.x + width).toFixed(1));
    }
  }
});

test('OMR: ánh sáng lệch mạnh và mép bóng đổ không làm sai đáp án', () => {
  const lights = {
    ngang: (x) => 0.6 + 0.35 * x,
    doc: (x, y) => 0.5 + 0.5 * y,
    cheo: (x, y) => 0.4 + 0.3 * (x + y),
    'bóng góc': (x, y) => (x + y < 0.6 ? 0.5 : 1),
  };
  const part1 = Array.from({ length: 18 }, (_, i) => (i % 4 === 3 ? '' : 'ABCD'[(i * 7) % 4]));
  for (const [name, light] of Object.entries(lights)) {
    for (const rotateDeg of [0, 2]) {
      const image = shade(renderSheetImage('3part', { sbd: '12345678', code: '0123', part1 }, { pxPerMm: 5, rotateDeg }), light);
      const r = decodeSheet(image, buildSheet('3part'), { maxWidth: 1100 });
      assert.deepEqual(r.answers.part1, part1, name + ' xoay ' + rotateDeg);
    }
  }
});

test('OMR: ô tô bị loá gần hết không bao giờ mất đáp án im lặng', () => {
  const sheet = buildSheet('3part');
  const P = 5;
  const M = 24;
  const part1 = Array.from({ length: 18 }, (_, i) => (i % 5 === 4 ? '' : 'ABCD'[i % 4]));
  const image = renderSheetImage('3part', { sbd: '12345678', code: '0123', part1 }, { pxPerMm: P, marginPx: M });
  shade(image, () => 225 / 255);
  // 85% bề ngang mỗi ô đã tô bị loá gần bằng màu giấy, chỉ còn một vệt chì ở mép phải.
  for (const b of sheet.bubbles) {
    if (b.section !== 'part1' || part1[b.q] !== b.char) continue;
    const r = b.r + 0.3;
    for (let y = -r; y <= r; y += 1 / P) {
      for (let x = -r; x <= r; x += 1 / P) {
        if (x * x + y * y > r * r) continue;
        const i = (Math.floor((b.y + y) * P + M) * image.width + Math.floor((b.x + x) * P + M)) * 4;
        const v = (x + r) / (2 * r) < 0.85 ? 219 : 100;
        image.data[i] = v;
        image.data[i + 1] = v;
        image.data[i + 2] = v;
      }
    }
  }
  const r = decodeSheet(image, sheet, { maxWidth: 1100 });
  const flagged = new Set(r.flags.map((f) => f.key));
  part1.forEach((want, q) => {
    const got = r.answers.part1[q] || '';
    if (got !== want) assert.ok(!got && flagged.has('part1|' + q + '|0'), 'câu ' + (q + 1) + ': đọc "' + got + '", đúng "' + want + '"');
  });
});

test('Phiếu tuỳ chỉnh: 5 lựa chọn, thiếu phần, mã 3 số và cấu hình hỏng', () => {
  const cases = [
    { part1: 40, part2: 2, part3: 0, choices: 5, codeDigits: 3 },
    { part1: 0, part2: 2, part3: 8, choices: 4, codeDigits: 4 },
    { part1: 120, part2: 0, part3: 0, choices: 5, codeDigits: 4 },
  ];
  for (const spec of cases) {
    assert.equal(customSheetError(spec), '');
    const kind = customKind(spec);
    const marks = {
      sbd: '00123456',
      code: '0123'.slice(0, spec.codeDigits),
      part1: Array.from({ length: spec.part1 }, (_, i) => 'ABCDE'[i % spec.choices]),
      part2: Array(spec.part2).fill('ĐSSĐ'),
      part3: Array.from({ length: spec.part3 }, (_, i) => String(i + 1)),
    };
    const r = decodeSheet(renderSheetImage(kind, marks, { pxPerMm: 5, rotateDeg: 1.5 }), buildSheet(kind), { maxWidth: 1600 });
    assert.equal(r.sbd, marks.sbd, kind);
    assert.equal(r.code, marks.code, kind);
    assert.deepEqual(r.answers.part1 || [], marks.part1, kind);
    assert.deepEqual((r.answers.part2 || []).map((x) => x.join('')), marks.part2, kind);
    assert.deepEqual(r.answers.part3 || [], marks.part3, kind);
    assert.equal(totalMax({ sections: cloneSections(kind) }), 10, kind);
  }
  for (const bad of ['tc-0-0-0-a4-m4', 'tc-999-0-0-a4-m4', 'tc-10-0-0-a6-m4', 'tc-010-0-0-a4-m4', '__proto__', null]) {
    assert.equal(sheetMeta(bad), undefined, String(bad));
  }
});

test('Phiếu tuỳ chỉnh: không hạ điểm mỗi câu Đ/S để ép đề nhiều câu về thang 10', () => {
  const counts = ['1-28-1', '1-39-1', '1-39-2', '1-39-3', '2-39-1', '2-39-2', '3-39-1'];
  for (const count of counts) {
    for (const variant of ['a4-m3', 'a4-m4', 'a5-m3', 'a5-m4']) {
      const kind = `tc-${count}-${variant}`;
      const sections = cloneSections(kind);
      assert.ok(sections.part1.pointsEach > 0, kind);
      assert.ok(sections.part3.pointsEach > 0, kind);
      const expectedMax = sections.part2.count + (sections.part1.count + sections.part3.count) * 0.25;
      assert.deepEqual(sections.part2.points, [0.1, 0.25, 0.5, 1]);
      assert.equal(totalMax({ sections }), expectedMax, kind);
      const code = variant.endsWith('m3') ? '001' : '0001';
      const key = {
        part1: Array(sections.part1.count).fill(variant.startsWith('a5') ? 'E' : 'A'),
        part2: Array(sections.part2.count).fill('ĐSĐS'),
        part3: Array(sections.part3.count).fill('1,5'),
      };
      const exam = { sheetKind: kind, sections, keys: { [code]: key } };
      const answers = { ...key, part2: key.part2.map((answer) => [...answer]) };
      const full = gradeResult(exam, code, answers);
      const blank = gradeResult(exam, code, { ...answers, part3: [] });
      assert.equal(full.score, expectedMax, kind);
      assert.equal(blank.max, expectedMax, kind);
      assert.ok(blank.score < full.score, `${kind}: bỏ trống Phần III phải mất điểm`);
      assert.ok(full.detail.part3.every((item) => item.points > 0), kind);
    }
  }
});

test('Mẫu có Đ/S dùng chung thang 0 / 0,1 / 0,25 / 0,5 / 1, mặc định 4 câu', () => {
  for (const kind of Object.keys(SHEET_KINDS)) {
    const sections = cloneSections(kind);
    if (!sections.part2.count) continue;
    assert.equal(sections.part2.count, 4, kind);
    const exam = { sections, keys: { '101': { part2: ['DDDD'] } } };
    [0, 0.1, 0.25, 0.5, 1].forEach((expected, hit) => {
      const got = gradeResult(exam, '101', { part2: [Array(hit).fill('D')] });
      assert.equal(got.detail.part2[0].points, expected, `${kind}: ${hit} ý`);
    });
  }
});

test('Thư viện TNMaker: 32 artwork gốc, PDF có hash và đủ tài nguyên offline', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const provenance = JSON.parse(readFileSync(new URL('../assets/tnmaker/provenance.json', import.meta.url), 'utf8'));
  assert.equal(TNMAKER_CATALOG.length, 32);
  assert.equal(new Set(TNMAKER_CATALOG.map((t) => t.id)).size, 32);
  assert.equal(provenance.templates.length, 32);
  assert.equal(tnmakerTemplate('__proto__'), null);
  for (const template of TNMAKER_CATALOG) {
    assert.equal(tnmakerTemplate(template.id), template);
    assert.equal(tnmakerTemplate(template.kind), template);
    const record = provenance.templates.find((t) => t.id === template.id);
    assert.ok(record, template.id);
    for (const key of ['pdf', 'svg', 'preview']) {
      assert.ok(existsSync(new URL('../' + template[key], import.meta.url)), template[key]);
      assert.ok(sw.includes(`'${template[key]}'`), `offline: ${template[key]}`);
    }
    const svg = readFileSync(new URL('../' + template.svg, import.meta.url), 'utf8');
    assert.equal((svg.match(/<path /g) || []).length, record.paths, template.id);
    assert.ok(svg.includes(`viewBox="0 0 ${template.width}.0 ${template.height}.0"`)
      || svg.includes(`viewBox="0 0 ${template.width} ${template.height}"`)
      || new RegExp(`viewBox="0 0 ${template.width}(?:\\.0)? ${template.height}(?:\\.0)?"`).test(svg), template.id);
    const pdf = readFileSync(new URL('../' + template.pdf, import.meta.url));
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal(createHash('sha256').update(pdf).digest('hex'), record.pdf_sha256, template.id);
  }
});

test('Mẫu gốc, mẫu KIM và phiếu tự chọn giữ nguyên tọa độ chấm', () => {
  assert.ok(STANDARD_SHEET_KINDS['bgd-2025']);
  assert.equal(STANDARD_SHEET_KINDS['3part'], undefined);
  assert.equal(STANDARD_SHEET_KINDS['mc-20-5'], undefined);
  for (const [kind, meta] of Object.entries(STANDARD_SHEET_KINDS)) {
    assert.ok(kind === 'bgd-2025' || (meta.sourceUrl && tnmakerTemplate(kind)), kind);
    assert.ok(!meta.legacy, kind);
    if (meta.sourceUrl) {
      assert.throws(() => sheetSVG(kind), /artwork gốc TNMaker/);
      assert.throws(() => printSheets({ sheetKind: kind }), /mẫu gốc TNMaker/);
    }
    assert.ok(buildSheet(kind).bubbles.length > 0, kind);
  }
  for (const kind of ['3part', 'mc-20-5', 'tc-40-2-0-a5-m3']) {
    assert.ok(sheetMeta(kind).legacy, kind);
    assert.match(sheetSVG(kind), /^<svg /);
    assert.ok(buildSheet(kind).bubbles.length > 0, kind);
  }
});

test('Google Drive cá nhân: chỉ xin quyền drive.file, client công khai và có mặt trong shell offline', () => {
  assert.equal(driveApi.SCOPE, 'https://www.googleapis.com/auth/drive.file');
  assert.ok(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(driveApi.CLIENT_ID));
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./js/drive.js'"));
  assert.ok(sw.includes("'./js/sync.js'"));
  const driveSrc = readFileSync(new URL('../js/drive.js', import.meta.url), 'utf8');
  assert.ok(!/GOCSPX-/.test(driveSrc), 'không được nhúng client_secret');
});

test('Đồng bộ 2 chiều: gộp bài mới hai phía không xung đột', () => {
  const mkExam = (over = {}) => ({
    id: 'exam_local', name: 'Kiểm tra 15 phút', className: '11A1', sheetKind: 'bgd-2025',
    tolerance: 0, codes: ['0001'], keys: { '0001': { part1: ['A'], part2: ['DSDS'], part3: ['1,5'] } },
    sections: cloneSections('bgd-2025'),
    createdAt: '2026-12-24T01:00:00.000Z', updatedAt: '2026-12-24T01:00:00.000Z', ...over,
  });
  const mkResult = (over = {}) => ({
    id: 'r1', examId: 'exam_local', sbd: '001', code: '0001',
    answers: { part1: ['A'], part2: [['D', 'S', 'D', 'S']], part3: ['1,5'] },
    score: 10, max: 10,
    createdAt: '2026-12-24T01:00:00.000Z', updatedAt: '2026-12-24T01:00:00.000Z', ...over,
  });
  const exam = mkExam();
  const local = mkResult();
  const remoteResult = mkResult({ id: 'r_phone', sbd: '002', score: 8, updatedAt: '2026-12-24T01:05:00.000Z', createdAt: '2026-12-24T01:05:00.000Z' });
  const remote = {
    examKey: 'sk_abc', exam: examContent(exam), updatedAt: '2026-12-24T01:05:00.000Z',
    results: [{ ...remoteResult }], deleted: {}, photos: [],
  };
  const merged = mergeSyncDoc({ base: null, localExam: exam, localResults: [local], remote });
  assert.equal(merged.conflicts.length, 0);
  assert.deepEqual(merged.results.map((r) => r.sbd).sort(), ['001', '002']);
  assert.equal(merged.results.find((r) => r.sbd === '001').score, 10);
  assert.equal(merged.results.find((r) => r.sbd === '002').score, 8);
  assert.equal(merged.examTakeRemote, false);
  assert.equal(merged.remoteChanged, true);
  // hash ổn định bất kể thứ tự khóa
  assert.equal(hashExam(exam), hashExam({ ...exam, keys: { ...exam.keys } }));
  assert.equal(stableStringify({ b: 1, a: { d: 2, c: 3 } }), stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
});

test('Đồng bộ 2 chiều: Drive sửa kỳ thi còn máy không sửa thì lấy bản Drive', () => {
  const base = { id: 'e', name: 'Tên cũ', sheetKind: 'bgd-2025', tolerance: 0, codes: ['0001'], keys: { '0001': { part1: ['A'] } }, sections: cloneSections('bgd-2025'), updatedAt: '2026-12-24T01:00:00.000Z' };
  const local = { ...base };
  const remoteExam = { ...examContent(base), name: 'Tên mới trên Drive', updatedAt: '2026-12-24T02:00:00.000Z' };
  const merged = mergeSyncDoc({
    base: { examHash: hashExam(base), results: {}, deleted: {} },
    localExam: local, localResults: [],
    remote: { examKey: 'sk1', exam: remoteExam, results: [], deleted: {}, updatedAt: '2026-12-24T02:00:00.000Z' },
  });
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.examTakeRemote, true);
  assert.equal(merged.exam.name, 'Tên mới trên Drive');
});

test('Đồng bộ 2 chiều: cùng sửa một bài thành hai bản khác nhau thì báo xung đột, không ghi đè âm thầm', () => {
  const mkResult = (over = {}) => ({
    id: 'r1', examId: 'e', sbd: '001', code: '0001',
    answers: { part1: ['A'], part2: [['D', 'S', 'D', 'S']], part3: ['1,5'] },
    score: 10, max: 10,
    createdAt: '2026-12-24T01:00:00.000Z', updatedAt: '2026-12-24T01:00:00.000Z', ...over,
  });
  const origin = mkResult();
  const localEdited = mkResult({ score: 8, updatedAt: '2026-12-24T02:00:00.000Z' });
  const remoteEdited = mkResult({ id: 'r_phone', score: 9, updatedAt: '2026-12-24T03:00:00.000Z' });
  const merged = mergeSyncDoc({
    base: { examHash: null, results: { '001': hashResult(origin) }, deleted: {} },
    localExam: null, localResults: [localEdited],
    remote: { examKey: 'sk', exam: null, results: [remoteEdited], deleted: {}, photos: [] },
  });
  assert.equal(merged.conflicts.length, 1);
  assert.equal(merged.conflicts[0].type, 'result');
  assert.equal(merged.conflicts[0].sbd, '001');
  assert.equal(merged.results.find((r) => r.sbd === '001').score, 8, 'giữ bản máy, chờ người dùng chọn');
  assert.equal(merged.remoteChanged, true);
});

test('Đồng bộ 2 chiều: kỳ thi cùng sửa hai phía báo xung đột loại exam', () => {
  const base = { id: 'e', name: 'Gốc', sheetKind: 'bgd-2025', tolerance: 0, codes: ['0001'], keys: { '0001': { part1: ['A'] } }, sections: cloneSections('bgd-2025'), updatedAt: '2026-12-24T01:00:00.000Z' };
  const local = { ...base, name: 'Máy sửa', updatedAt: '2026-12-24T02:00:00.000Z' };
  const remoteExam = { ...examContent(base), name: 'Drive sửa', updatedAt: '2026-12-24T03:00:00.000Z' };
  const merged = mergeSyncDoc({
    base: { examHash: hashExam(base), results: {}, deleted: {} },
    localExam: local, localResults: [],
    remote: { examKey: 'sk', exam: remoteExam, results: [], deleted: {}, updatedAt: '2026-12-24T03:00:00.000Z' },
  });
  assert.equal(merged.conflicts.length, 1);
  assert.equal(merged.conflicts[0].type, 'exam');
  assert.equal(merged.exam.name, 'Máy sửa');
});

test('Đồng bộ 2 chiều: bài đã xoá có bia mộ, bài mới hơn thì hồi sinh', () => {
  const mk = (over = {}) => ({ id: 'r1', sbd: '001', code: '0001', answers: {}, score: 5, max: 10, createdAt: '2026-12-24T01:00:00.000Z', updatedAt: '2026-12-24T01:00:00.000Z', ...over });
  const origin = mk();
  const base = { examHash: null, results: { '001': hashResult(origin) }, deleted: {} };
  const remoteSame = mk();
  const deletedAt = '2026-12-24T02:00:00.000Z';
  const gone = mergeSyncDoc({
    base, localExam: null, localResults: [], localDeleted: { '001': deletedAt },
    remote: { examKey: 'sk', exam: null, results: [remoteSame], deleted: {}, photos: [] },
  });
  assert.deepEqual(gone.results, []);
  assert.equal(gone.deleted['001'], deletedAt);
  assert.equal(gone.conflicts.length, 0);
  const remoteNewer = mk({ updatedAt: '2026-12-24T03:00:00.000Z' });
  const revived = mergeSyncDoc({
    base, localExam: null, localResults: [], localDeleted: { '001': deletedAt },
    remote: { examKey: 'sk', exam: null, results: [remoteNewer], deleted: {}, photos: [] },
  });
  assert.equal(revived.results.length, 1);
  assert.equal(revived.deleted['001'], undefined);
});

function mockDriveServer({ corruptReadBack = false } = {}) {
  const files = new Map();
  const calls = [];
  let seq = 0;
  const json = (status, obj, headers = {}) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...headers } });
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ method, path: u.pathname, search: u.search });
    if (u.hostname === 'upload.mock') {
      if (method === 'PUT') {
        const id = u.pathname.split('/').pop();
        const rec = files.get(id);
        if (!rec) return json(404, { error: { message: 'session unknown' } });
        const body = init.body;
        rec.bytes = body instanceof Uint8Array ? new Uint8Array(body) : new Uint8Array(await new Response(body).arrayBuffer());
        return json(200, { id, name: rec.name, size: rec.bytes.length, mimeType: rec.mimeType });
      }
      return json(404, { error: { message: 'unknown upload' } });
    }
    if (u.hostname === 'www.googleapis.com' && u.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const meta = JSON.parse(init.body);
      const id = `f${++seq}`;
      files.set(id, { id, name: meta.name, mimeType: meta.mimeType, appProperties: meta.appProperties || {}, bytes: new Uint8Array() });
      return new Response('', { status: 200, headers: { Location: `https://upload.mock/session/${id}` } });
    }
    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      return json(200, {
        files: [...files.values()].map((f) => ({
          id: f.id, name: f.name, mimeType: f.mimeType, size: f.bytes.length, appProperties: f.appProperties,
        })),
      });
    }
    const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
    if (m && method === 'GET' && u.searchParams.get('alt') === 'media') {
      const f = files.get(m[1]);
      if (!f) return json(404, { error: { message: 'not found' } });
      let out = f.bytes;
      if (corruptReadBack && f.appProperties?.kind === 'exam-vault') {
        out = new Uint8Array(f.bytes);
        out[out.length - 1] ^= 0x5a;
      }
      return new Response(out, { status: 200 });
    }
    if (m && method === 'DELETE') {
      files.delete(m[1]);
      return new Response(null, { status: 204 });
    }
    return json(404, { error: { message: `unknown ${method} ${u.pathname}` } });
  };
  return { files, calls };
}

const originalFetch = globalThis.fetch;

await testAsync('KIM Vault lên Drive: tải tệp mới, đọc lại so SHA-256 rồi mới xoá bản cũ', async () => {
  const server = mockDriveServer();
  try {
    driveApi.__setTestStateForTest({
      token: 'test-token',
      conn: { email: 'gv@example.com', displayName: 'GV', folderId: 'folder1', connectedAt: '2026-12-24T01:00:00.000Z' },
    });
    server.files.set('old-vault', {
      id: 'old-vault', name: 'kim-vault-cu.zip', mimeType: 'application/zip',
      appProperties: { app: 'kim-grade', kind: 'exam-vault', examKey: 'sk_vault' },
      bytes: new TextEncoder().encode('old-zip'),
    });
    const payload = new TextEncoder().encode('PK\u0003\u0004new-vault-bytes');
    const res = await driveApi.replaceExamVault({ examKey: 'sk_vault', name: 'kim-vault-moi.zip', blob: new Blob([payload]) });
    assert.equal(res.verified, true);
    assert.equal(res.removed, 1);
    assert.equal(server.files.has('old-vault'), false, 'bản cũ chỉ bị xoá sau khi xác minh');
    assert.equal(server.files.size, 1);
    const fresh = [...server.files.values()][0];
    assert.equal(fresh.name, 'kim-vault-moi.zip');
    assert.equal(fresh.appProperties.kind, 'exam-vault');
    assert.equal(fresh.appProperties.examKey, 'sk_vault');
    assert.deepEqual(Array.from(fresh.bytes), Array.from(payload));
    const readIndex = server.calls.findIndex((c) => c.method === 'GET' && c.path === `/drive/v3/files/${fresh.id}`);
    const deleteOldIndex = server.calls.findIndex((c) => c.method === 'DELETE' && c.path === '/drive/v3/files/old-vault');
    assert.ok(readIndex > 0 && deleteOldIndex > readIndex, 'phải đọc lại xác minh trước khi xoá tệp cũ');
    assert.equal(server.calls.some((c) => c.method === 'DELETE' && c.path === `/drive/v3/files/${fresh.id}`), false);
  } finally {
    driveApi.__setTestStateForTest({ token: null, conn: null });
    globalThis.fetch = originalFetch;
  }
});

await testAsync('KIM Vault lên Drive: đọc lại lệch SHA-256 thì giữ nguyên bản cũ, xoá tệp mới', async () => {
  const server = mockDriveServer({ corruptReadBack: true });
  try {
    driveApi.__setTestStateForTest({
      token: 'test-token',
      conn: { email: 'gv@example.com', displayName: 'GV', folderId: 'folder1', connectedAt: '2026-12-24T01:00:00.000Z' },
    });
    server.files.set('old-vault', {
      id: 'old-vault', name: 'kim-vault-cu.zip', mimeType: 'application/zip',
      appProperties: { app: 'kim-grade', kind: 'exam-vault', examKey: 'sk_vault' },
      bytes: new TextEncoder().encode('old-zip'),
    });
    const payload = new TextEncoder().encode('new-vault-bytes');
    await assert.rejects(
      () => driveApi.replaceExamVault({ examKey: 'sk_vault', name: 'kim-vault-moi.zip', blob: new Blob([payload]) }),
      (err) => err.code === 'VERIFY' && /SHA-256/.test(err.message)
    );
    assert.equal(server.files.has('old-vault'), true, 'bản cũ còn nguyên khi xác minh thất bại');
    assert.equal(server.files.size, 1, 'tệp mới hỏng đã bị xoá');
    assert.equal(server.calls.some((c) => c.method === 'DELETE' && c.path === '/drive/v3/files/old-vault'), false);
  } finally {
    driveApi.__setTestStateForTest({ token: null, conn: null });
    globalThis.fetch = originalFetch;
  }
});

await testAsync('Drive Android: phản hồi bridge đúng yêu cầu, không đổi tài khoản âm thầm', async () => {
  const saved = {
    fetch: globalThis.fetch,
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
    CPNative: globalThis.CPNative,
  };
  const messages = new Set();
  const folder = { id: 'existing-root', mimeType: 'application/vnd.google-apps.folder',
    appProperties: { app: 'kim-grade', kind: 'root' } };
  globalThis.addEventListener = (type, cb) => { assert.equal(type, 'message'); messages.add(cb); };
  globalThis.removeEventListener = (type, cb) => { assert.equal(type, 'message'); messages.delete(cb); };
  globalThis.CPNative = { authorizeDrive(id) {
    assert.match(id, /^[0-9a-f]{32}$/);
    const reply = { type: 'kim-grade-drive-oauth', id, access_token: 'native-token', expires_in: 3600 };
    for (const receive of [...messages]) {
      receive({ isTrusted: false, source: null, data: JSON.stringify({ ...reply, error: 'synthetic' }) });
      receive({ isTrusted: true, source: {}, data: JSON.stringify({ ...reply, error: 'window' }) });
      receive({ isTrusted: true, source: null, data: JSON.stringify({ ...reply, id: 'other', error: 'old' }) });
      receive({ isTrusted: true, source: null, data: JSON.stringify(reply) });
    }
  } };
  globalThis.fetch = async (url, options) => {
    const u = new URL(url);
    assert.equal(u.hostname, 'www.googleapis.com');
    assert.equal(options.headers.Authorization, 'Bearer native-token');
    assert.ok(!options.method, 'không tạo thư mục mới khi đã có thư mục Drive');
    return Response.json(u.pathname.endsWith('/about')
      ? { user: { emailAddress: 'teacher@example.com' } } : { files: [folder] });
  };
  try {
    driveApi.__setTestStateForTest({ token: null, conn: null });
    assert.equal((await driveApi.connect()).folderId, 'existing-root');
    assert.equal(await driveApi.ensureToken(), 'native-token');
    assert.equal(messages.size, 0);
    driveApi.__setTestStateForTest({ token: 'previous', conn: { email: 'old@example.com', folderId: 'old-root' } });
    await assert.rejects(() => driveApi.connect(), /Đổi tài khoản Drive/);
    await assert.rejects(() => driveApi.requestToken(), /Đổi tài khoản Drive/);
    assert.equal(driveApi.getConnection().folderId, 'old-root');
    assert.equal(await driveApi.ensureToken(), 'previous');
    assert.equal((await driveApi.switchAccount()).folderId, 'existing-root');
    globalThis.CPNative.authorizeDrive = undefined;
    await assert.rejects(() => driveApi.requestToken(), /APK này chưa hỗ trợ/);
    assert.equal(messages.size, 0);
  } finally {
    driveApi.__setTestStateForTest({ token: null, conn: null });
    for (const [key, val] of Object.entries(saved)) {
      if (val === undefined) delete globalThis[key];
      else globalThis[key] = val;
    }
  }
});

test('Camera: bắt phiếu lệch khung nhưng không nhận phiếu quá nhỏ, thiếu hoặc đảo mốc', () => {
  for (const kind of ['bgd-2025', 'tnm-tn-2025-3md']) {
    const { markers } = buildSheet(kind);
    const shifted = markers.map(({ x, y }) => ({
      x: (0.13 + 0.80 * x / PAGE.w) * 600,
      y: (0.17 + 0.72 * y / PAGE.h + 0.03 * x / PAGE.w) * 850,
    }));
    assert.ok(shifted.some((p, i) => Math.abs(p.y / 850 - markers[i].y / PAGE.h) > 0.08));
    assert.equal(markersAligned(shifted, markers, 600, 850), true, kind);
    assert.equal(markersAligned(shifted.slice(0, 3), markers, 600, 850), false);
    assert.equal(markersAligned([shifted[0], shifted[2], shifted[1], shifted[3]], markers, 600, 850), false);
    assert.equal(markersAligned(shifted.map(({ x, y }) => ({ x: 150 + x / 3, y: 200 + y / 3 })),
      markers, 600, 850), false);
  }
  const guide = cameraCrop(390, 520, 1920, 1080);
  const capture = cameraCrop(390, 520, 1920, 1080, 1.2);
  assert.equal(capture.w, guide.w);
  assert.ok(capture.sw > guide.sw && capture.sh > guide.sh);
  assert.ok(capture.sx >= 0 && capture.sy >= 0);
});

console.log(`\n${passed} test đạt, ${failures.length} lỗi`);
if (failures.length) {
  for (const f of failures) {
    console.error(`\n--- ${f.name}\n${f.err.stack || f.err.message}`);
  }
  process.exit(1);
}
