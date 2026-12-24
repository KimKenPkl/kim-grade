/**
 * Trạng thái ứng dụng: nạp/ghi IndexedDB, không có tài khoản, không có máy chủ.
 */

import { dbAll, dbGet, dbPut, dbDel, dbBulkPut, dbClearAll, dbSaveExamAndResults, dbSaveResultAndPhoto, STORES } from './store.js';
import { gradeResult } from './grader.js';

export const uid = (prefix = 'x') =>
  `${prefix}_${(globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 16)}`;

export const DEFAULT_SETTINGS = Object.freeze({
  teacher: '',
  school: '',
  defaultCopies: 40,
  theme: 'auto',
  glassTransparency: 50,
  glassIntensity: 100,
  glassContrast: false,
  scanMaxWidth: 1100,
  fillThreshold: 42,
  faintThreshold: 24,
  autoCrop: true,
});

const THEME_KEY = 'kim-grade-theme';
const GLASS_KEY = 'kim-grade-glass';

export function normalizeGlassSettings(settings = {}) {
  const percent = (value, fallback) => Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value))) : fallback;
  return {
    glassTransparency: percent(settings.glassTransparency, DEFAULT_SETTINGS.glassTransparency),
    glassIntensity: percent(settings.glassIntensity, DEFAULT_SETTINGS.glassIntensity),
    glassContrast: settings.glassContrast === true,
  };
}

export function applyGlass(settings, { remember = false } = {}) {
  const clean = normalizeGlassSettings(settings);
  if (remember) {
    try { globalThis.localStorage?.setItem(GLASS_KEY, JSON.stringify(clean)); }
    catch { /* IndexedDB remains the source of truth. */ }
  }
  const root = globalThis.document?.documentElement;
  if (!root) return;
  root.style.setProperty('--glass-transparency', clean.glassTransparency / 50);
  root.style.setProperty('--glass-intensity', clean.glassIntensity / 100);
  root.dataset.glassContrast = String(clean.glassContrast);
  root.dataset.glassSolid = String(clean.glassTransparency === 0);
}
export const THEMES = Object.freeze(['light', 'dark', 'auto']);

/** Quyết định giao diện thực dùng: 'auto' theo cài đặt hệ điều hành. */
export function resolveTheme(theme, prefersDark = false) {
  if (theme === 'dark' || theme === 'light') return theme;
  return prefersDark ? 'dark' : 'light';
}

/**
 * Áp giao diện lên tài liệu và ghi nhớ vào localStorage (để script đầu trang
 * trong index.html đọc được trước khi CSS tải xong). An toàn khi chạy trong Node.
 */
export function applyTheme(theme = 'auto') {
  const value = THEMES.includes(theme) ? theme : 'auto';
  const prefersDark =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false;
  const resolved = resolveTheme(value, prefersDark);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_KEY, value);
  } catch {
    /* chế độ riêng tư chặn localStorage — vẫn đổi giao diện bình thường */
  }
  if (typeof document === 'undefined') return resolved;
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#121214' : '#f04e23');
  return resolved;
}

if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  const scheme = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if ((state.settings.theme || 'auto') === 'auto') applyTheme('auto');
  };
  if (typeof scheme.addEventListener === 'function') scheme.addEventListener('change', onChange);
  else if (typeof scheme.addListener === 'function') scheme.addListener(onChange);
}

export const state = {
  ready: false,
  exams: [],
  students: [],
  results: [],
  settings: { ...DEFAULT_SETTINGS },
  activeExamId: null,
};

const listeners = new Set();
let dataChangeHook = null;

/** Đăng ký nhận thông báo thay đổi dữ liệu (dùng cho đồng bộ Google Drive). */
export function setDataChangeHook(fn) {
  dataChangeHook = typeof fn === 'function' ? fn : null;
}

/** Báo cho lớp đồng bộ biết dữ liệu vừa đổi (không chặn luồng chính). */
export function emitDataChange(kind, payload = {}) {
  if (!dataChangeHook) return;
  try {
    dataChangeHook(kind, payload);
  } catch (err) {
    console.error(err);
  }
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify() {
  for (const fn of [...listeners]) {
    try {
      fn(state);
    } catch (err) {
      console.error(err);
    }
  }
}

export async function initState() {
  const [exams, students, results, settingsRec, activeRec] = await Promise.all([
    dbAll(STORES.exams),
    dbAll(STORES.students),
    dbAll(STORES.results),
    dbGet(STORES.meta, 'settings'),
    dbGet(STORES.meta, 'activeExamId'),
  ]);

  state.exams = exams.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  state.students = students.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'vi'));
  state.results = results.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  state.settings = { ...DEFAULT_SETTINGS, ...(settingsRec?.value || {}) };
  applyTheme(state.settings.theme);
  applyGlass(state.settings, { remember: true });
  state.activeExamId = activeRec?.value || state.exams[0]?.id || null;
  state.ready = true;
  notify();
  return state;
}

export const examById = (id) => state.exams.find((e) => e.id === id) || null;

export const studentBySbd = (sbd) =>
  state.students.find((s) => String(s.sbd) === String(sbd)) || null;

export const resultsFor = (examId) => state.results.filter((r) => r.examId === examId);

export async function saveExam(exam, { regrade = false } = {}) {
  const now = new Date().toISOString();
  const record = {
    ...exam,
    id: exam.id || uid('exam'),
    createdAt: exam.createdAt || now,
    updatedAt: now,
  };
  const updates = regrade ? planRegrade(record, resultsFor(record.id), now).updates : [];
  if (updates.length) {
    await dbSaveExamAndResults(record, updates);
    const byId = new Map(updates.map((result) => [result.id, result]));
    state.results = state.results.map((result) => byId.get(result.id) || result);
  } else await dbPut(STORES.exams, record);
  const i = state.exams.findIndex((e) => e.id === record.id);
  if (i >= 0) state.exams[i] = record;
  else state.exams.unshift(record);
  state.exams.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  notify();
  emitDataChange('exam', { exam: record });
  return record;
}

/**
 * Tạo bản sao của một kỳ thi để lưu bằng saveExam (kiểu Duplicate của Gradescope):
 * sao sâu cấu trúc/đáp án/chủ đề, bỏ id và mốc thời gian gốc để saveExam cấp
 * id + createdAt mới; bài đã chấm không được sao chép theo.
 */
export function duplicateExamRecord(exam) {
  const src = exam && typeof exam === 'object' ? exam : {};
  const copy = typeof structuredClone === 'function'
    ? structuredClone(src)
    : JSON.parse(JSON.stringify(src));
  delete copy.id;
  delete copy.createdAt;
  delete copy.updatedAt;
  const base = String(copy.name || '').trim() || 'Chưa đặt tên bài';
  copy.name = base.endsWith('(bản sao)') ? `${base} 2` : `${base} (bản sao)`;
  return copy;
}

export async function deleteExam(examId) {
  const doomed = examById(examId);
  const doomedSyncKey = doomed?.syncKey || '';
  const results = resultsFor(examId);
  for (const r of results) await dbDel(STORES.results, r.id);
  const photos = (await dbAll(STORES.photos)).filter((p) => p.examId === examId);
  for (const p of photos) await dbDel(STORES.photos, p.id);
  await dbDel(STORES.exams, examId);

  state.results = state.results.filter((r) => r.examId !== examId);
  state.exams = state.exams.filter((e) => e.id !== examId);
  if (state.activeExamId === examId) {
    state.activeExamId = state.exams[0]?.id || null;
    await dbPut(STORES.meta, { key: 'activeExamId', value: state.activeExamId });
  }
  notify();
  emitDataChange('exam-deleted', { examId, syncKey: doomedSyncKey });
}

/** Thêm hoặc thay thế bài theo (examId, sbd). Trả về { record, replaced }. */
export async function upsertResult(result, { scanPhoto } = {}) {
  const existing =
    result.sbd && result.examId
      ? state.results.find((r) => r.examId === result.examId && String(r.sbd) === String(result.sbd))
      : null;

  const now = new Date().toISOString();
  const record = {
    ...result,
    id: existing?.id || result.id || uid('res'),
    createdAt: existing?.createdAt || result.createdAt || now,
    updatedAt: now,
  };

  if (scanPhoto !== undefined) {
    const photo = scanPhoto ? { ...scanPhoto, id: uid('photo') } : null;
    record.photoId = photo?.id ?? null;
    await dbSaveResultAndPhoto(record, photo, existing?.photoId);
  } else {
    await dbPut(STORES.results, record);
  }
  if (existing) {
    const i = state.results.findIndex((r) => r.id === existing.id);
    if (i >= 0) state.results[i] = record;
    else state.results.unshift(record);
  } else {
    state.results.unshift(record);
  }
  state.results.sort((a, b) => String(a.sbd || '').localeCompare(String(b.sbd || ''), 'vi'));
  notify();
  if (record.examId) emitDataChange('result', { examId: record.examId, result: record });
  return { record, replaced: !!existing };
}

export async function deleteResult(resultId) {
  const rec = state.results.find((r) => r.id === resultId);
  await dbDel(STORES.results, resultId);
  state.results = state.results.filter((r) => r.id !== resultId);
  if (rec?.photoId) {
    const stillUsed = state.results.some((r) => r.photoId === rec.photoId);
    if (!stillUsed) await dbDel(STORES.photos, rec.photoId);
  }
  notify();
  if (rec?.examId) emitDataChange('result-deleted', { examId: rec.examId, sbd: rec.sbd });
}

export async function savePhoto(photo) {
  const record = { ...photo, id: photo.id || uid('photo') };
  await dbPut(STORES.photos, record);
  return record;
}

export const getPhoto = (id) => dbGet(STORES.photos, id);

/** Xoá ảnh nếu không còn bài nào dùng tới. */
export async function removePhoto(photoId) {
  if (!photoId) return false;
  const stillUsed = state.results.some((r) => r.photoId === photoId);
  if (stillUsed) return false;
  await dbDel(STORES.photos, photoId);
  return true;
}

export async function saveStudent(student) {
  const record = {
    ...student,
    id: student.id || uid('stu'),
    updatedAt: new Date().toISOString(),
  };
  await dbPut(STORES.students, record);
  const i = state.students.findIndex((s) => s.id === record.id);
  if (i >= 0) state.students[i] = record;
  else state.students.push(record);
  state.students.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'vi'));
  notify();
  return record;
}

export async function deleteStudent(id) {
  await dbDel(STORES.students, id);
  state.students = state.students.filter((s) => s.id !== id);
  notify();
}

/**
 * Nhập danh sách học sinh. Có SBD thì cập nhật bản ghi cũ (upsert theo SBD),
 * không nhân đôi danh bạ. Trả về số bản ghi đã thêm/cập nhật.
 */
export async function importStudents(rows) {
  const now = new Date().toISOString();
  const bySbd = new Map();
  const byId = new Map();
  for (const s of state.students) {
    byId.set(s.id, s);
    if (s.sbd) bySbd.set(String(s.sbd), s);
  }
  const pending = new Map();
  let added = 0;
  let updated = 0;
  let skipped = 0;

  for (const r of rows || []) {
    const name = String(r.name || '').trim();
    const sbd = String(r.sbd || '').trim();
    const className = String(r.className || '').trim();
    const room = String(r.room ?? '').trim();
    if (!name && !sbd) continue;

    const existing = sbd ? bySbd.get(sbd) : null;
    if (existing) {
      const cur = pending.get(existing.id) || { ...existing };
      const next = {
        ...cur,
        name: name || cur.name || '',
        sbd,
        className: className || cur.className || '',
        room: room || cur.room || '',
      };
      if (next.name === cur.name && next.className === cur.className && next.room === cur.room) {
        skipped += 1;
        continue;
      }
      next.updatedAt = now;
      if (!pending.has(existing.id)) updated += 1;
      pending.set(existing.id, next);
    } else {
      const rec = { id: uid('stu'), name, sbd, className, room, updatedAt: now };
      if (sbd) bySbd.set(sbd, rec);
      byId.set(rec.id, rec);
      pending.set(rec.id, rec);
      added += 1;
    }
  }

  const clean = [...pending.values()];
  if (clean.length) await dbBulkPut(STORES.students, clean);
  for (const rec of clean) {
    const i = state.students.findIndex((s) => s.id === rec.id);
    if (i >= 0) state.students[i] = rec;
    else state.students.push(rec);
  }
  state.students.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'vi'));
  notify();
  return { added, updated, skipped, total: added + updated };
}

export async function saveSettings(patch) {
  const next = { ...state.settings, ...patch };
  Object.assign(next, normalizeGlassSettings(next));
  await dbPut(STORES.meta, { key: 'settings', value: next });
  state.settings = next;
  applyTheme(state.settings.theme);
  applyGlass(state.settings, { remember: true });
  notify();
  return state.settings;
}

export async function setActiveExam(examId) {
  state.activeExamId = examId;
  await dbPut(STORES.meta, { key: 'activeExamId', value: examId });
  notify();
}

/** Tính trước kết quả chấm lại; hàm thuần để kiểm thử không cần IndexedDB. */
export function planRegrade(exam, results, now = new Date().toISOString()) {
  let changed = 0;
  const updates = [];
  for (const r of results) {
    if (!r.code || !exam.keys?.[r.code] || !r.answers) continue;
    const g = gradeResult(exam, r.code, r.answers);
    if (Math.abs((Number(r.score) || 0) - g.score) > 1e-9 || r.max !== g.max) changed += 1;
    updates.push({ ...r, score: g.score, max: g.max, detail: g.detail, correct: g.correct, updatedAt: now });
  }
  return { changed, updates };
}

/** Chấm lại toàn bộ bài của một kỳ theo đáp án hiện tại. */
export async function regradeExam(examId) {
  const exam = examById(examId);
  if (!exam) return 0;
  const { changed, updates } = planRegrade(exam, resultsFor(examId));
  if (updates.length) await dbBulkPut(STORES.results, updates);
  for (const u of updates) {
    const i = state.results.findIndex((r) => r.id === u.id);
    if (i >= 0) state.results[i] = u;
  }
  notify();
  if (changed) emitDataChange('exam', { exam });
  return changed;
}

export async function clearAllData() {
  const oldExams = state.exams.slice();
  await dbClearAll();
  state.exams = [];
  state.students = [];
  state.results = [];
  state.activeExamId = null;
  state.settings = { ...DEFAULT_SETTINGS };
  applyTheme(state.settings.theme);
  applyGlass(state.settings, { remember: true });
  notify();
  emitDataChange('cleared', { exams: oldExams });
}

/** Ghi đè toàn bộ dữ liệu (dùng khi khôi phục sao lưu). */
export async function replaceAllData({ exams = [], students = [], results = [], photos = [], settings }) {
  // Kiểm tra khóa chính trước khi xoá: dữ liệu khôi phục hỏng không được
  // làm mất dữ liệu hiện có rồi mới báo lỗi giữa chừng.
  for (const [name, records] of [['kỳ thi', exams], ['học sinh', students], ['bài chấm', results], ['ảnh phiếu', photos]]) {
    if (!Array.isArray(records)) throw new Error(`Dữ liệu khôi phục hỏng: ${name} không phải danh sách.`);
    const ids = new Set();
    for (const record of records) {
      const id = String(record?.id || '').trim();
      if (!id || ids.has(id)) throw new Error(`Dữ liệu khôi phục hỏng: ${name} thiếu hoặc trùng mã định danh.`);
      ids.add(id);
    }
  }
  await dbClearAll();
  if (exams.length) await dbBulkPut(STORES.exams, exams);
  if (students.length) await dbBulkPut(STORES.students, students);
  if (results.length) await dbBulkPut(STORES.results, results);
  if (photos.length) await dbBulkPut(STORES.photos, photos);
  if (settings) await dbPut(STORES.meta, { key: 'settings', value: settings });

  state.exams = exams.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  state.students = students.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'vi'));
  state.results = results.slice().sort((a, b) => String(b.sbd || '').localeCompare(String(a.sbd || ''), 'vi'));
  state.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  applyTheme(state.settings.theme);
  applyGlass(state.settings, { remember: true });
  state.activeExamId = state.exams[0]?.id || null;
  await dbPut(STORES.meta, { key: 'activeExamId', value: state.activeExamId });
  notify();
  emitDataChange('all', {});
}
