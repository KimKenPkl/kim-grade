/**
 * Đồng bộ hai chiều qua Google Drive cá nhân (scope drive.file).
 *
 * Cấu trúc trên Drive (thư mục "KIM Grade" do app tạo):
 *   - exam-<examKey>.json : đề + đáp án + bảng điểm + danh sách ảnh (nhỏ, hay đồng bộ)
 *   - photo-<photoKey>.jpg : từng ảnh phiếu, tải lười khi mở chi tiết bài
 *   - kim-vault-....zip    : gói KIM Vault (Excel + ảnh + PDF), thay bản cũ sau khi xác minh
 *
 * Nguyên tắc:
 *   - Mất mạng vẫn chấm bình thường; thay đổi xếp hàng "Chờ đồng bộ", có mạng tự gửi.
 *   - Gộp 3 chiều (base / máy này / Drive) theo dấu vân tay nội dung.
 *   - Hai bên cùng sửa một bản ghi mà khác nhau -> báo xung đột, KHÔNG ghi đè âm thầm.
 *   - Ảnh chỉ tải về khi người dùng mở chi tiết bài; blob lưu IndexedDB lúc đó.
 */

import { dbBulkPut, dbDel, dbGet, dbPut, STORES } from './store.js';
import {
  getPhoto,
  notify,
  resultsFor,
  setDataChangeHook,
  state,
  uid,
} from './state.js';
import { buildExamArchive } from './backup.js';
import * as drive from './drive.js';
import { APP_TAG } from './drive.js';

const STORE_KEY = 'kim-grade-sync';
const DEVICE_KEY = 'kim-grade-device';
const DOC_FORMAT = 1;

// ------------------------------------------------------------------ tiện ích thuần

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

/** JSON ổn định (sắp thứ tự khóa) để băm nội dung không phụ thuộc thứ tự field. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value === undefined ? null : value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** Băm nhanh 64-bit (FNV-1a hai nửa) - đồng bộ, đủ phân biệt nội dung để gộp. */
export function hashText(text) {
  const s = String(text ?? '');
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

const EXAM_FIELDS = [
  'name',
  'className',
  'sheetKind',
  'tolerance',
  'sections',
  'codes',
  'keys',
  'central',
  'codeSections',
  'subjectNames',
  'essay',
];

/** Phần nội dung của kỳ thi được đồng bộ & so sánh (bỏ id máy, syncKey, mốc thời gian). */
export function examContent(exam) {
  if (!exam || typeof exam !== 'object') return null;
  const out = {};
  for (const key of EXAM_FIELDS) {
    if (exam[key] !== undefined) out[key] = exam[key];
  }
  if (!Array.isArray(out.codes)) out.codes = [];
  if (out.tolerance === undefined) out.tolerance = 0;
  if (out.central !== true) {
    delete out.codeSections;
    delete out.subjectNames;
    delete out.central;
  }
  if (out.essay !== true) delete out.essay;
  return out;
}

export function hashExam(exam) {
  return hashText(stableStringify(examContent(exam)));
}

export function photoKeyOf(r) {
  if (!r) return null;
  return r.photoKey || r.photoId || null;
}

/** Phần nội dung của một bài chấm dùng để gộp / báo xung đột. */
export function resultContent(r) {
  return {
    sbd: String(r?.sbd ?? ''),
    code: String(r?.code ?? ''),
    answers: r?.answers ?? null,
    score: Number(r?.score) || 0,
    max: Number(r?.max) || 0,
    detail: r?.detail ?? null,
    correct: r?.correct ?? null,
    flags: Array.isArray(r?.flags) ? r.flags : [],
    note: String(r?.note || ''),
    source: String(r?.source || ''),
    photoKey: photoKeyOf(r),
    updatedAt: String(r?.updatedAt || r?.createdAt || ''),
  };
}

export function hashResult(r) {
  return hashText(stableStringify(resultContent(r)));
}

/** Bản ghi bài chấm đưa vào tài liệu đồng bộ trên Drive. */
export function remoteResult(r) {
  return {
    ...resultContent(r),
    name: String(r?.name || ''),
    className: String(r?.className || ''),
    room: String(r?.room || ''),
    createdAt: String(r?.createdAt || r?.updatedAt || ''),
  };
}

/** Bản ghi kỳ thi đưa vào tài liệu đồng bộ trên Drive. */
export function remoteExam(exam, examKey) {
  return {
    ...examContent(exam),
    syncKey: examKey || exam?.syncKey || '',
    createdAt: String(exam?.createdAt || ''),
    updatedAt: String(exam?.updatedAt || ''),
  };
}

export function snapshotBase(exam, results, deleted = {}) {
  const map = {};
  const del = {};
  for (const r of results || []) {
    const sbd = String(r?.sbd ?? '').trim();
    if (sbd) map[sbd] = hashResult(r);
  }
  for (const [sbd, iso] of Object.entries(deleted || {})) {
    if (iso) del[sbd] = iso;
  }
  return { examHash: exam ? hashExam(exam) : null, results: map, deleted: del };
}

function isoTime(value) {
  return String(value || '');
}

function maxIso(a, b) {
  const x = isoTime(a);
  const y = isoTime(b);
  if (!x) return y || '';
  if (!y) return x;
  return x >= y ? x : y;
}

// ------------------------------------------------------------------ hàm gộp thuần (test được)

/**
 * Gộp ba chiều: base (lần đồng bộ trước) / local (máy này) / remote (Drive).
 * Không đụng I/O. Trả về danh sách kết quả đã gộp và cờ thay đổi.
 */
export function mergeSyncDoc({
  base = null,
  localExam = null,
  localResults = [],
  localDeleted = {},
  remote = null,
} = {}) {
  const conflicts = [];
  const baseExamHash = base?.examHash || null;
  const baseResults = base?.results || {};
  const remoteResults = Array.isArray(remote?.results) ? remote.results : [];
  const remoteDeleted =
    remote?.deleted && typeof remote.deleted === 'object' ? remote.deleted : {};

  const localBySbd = new Map();
  for (const r of localResults || []) {
    const sbd = String(r?.sbd ?? '').trim();
    if (sbd) localBySbd.set(sbd, r);
  }
  const remoteBySbd = new Map();
  for (const r of remoteResults) {
    const sbd = String(r?.sbd ?? '').trim();
    if (sbd) remoteBySbd.set(sbd, r);
  }

  // ---- kỳ thi: tên, lớp, đáp án, cấu trúc...
  let exam = localExam ? { ...localExam } : null;
  let examTakeRemote = false;
  const remoteExamObj = remote?.exam && typeof remote.exam === 'object' ? remote.exam : null;
  if (remoteExamObj && localExam) {
    const lHash = hashExam(localExam);
    const rHash = hashExam(remoteExamObj);
    if (lHash !== rHash) {
      if (base && baseExamHash) {
        const localChanged = lHash !== baseExamHash;
        const remoteChanged = rHash !== baseExamHash;
        if (localChanged && remoteChanged) {
          conflicts.push({
            type: 'exam',
            message: 'Kỳ thi (tên/đáp án) đã sửa ở cả máy này và trên Drive thành hai bản khác nhau.',
            localHash: lHash,
            remoteHash: rHash,
            localUpdatedAt: isoTime(localExam.updatedAt),
            remoteUpdatedAt: isoTime(remoteExamObj.updatedAt || remote?.updatedAt),
          });
        } else if (remoteChanged && !localChanged) {
          examTakeRemote = true;
        }
        // localChanged && !remoteChanged: giữ bản máy này để đẩy lên
      } else {
        const lTime = isoTime(localExam.updatedAt);
        const rTime = isoTime(remoteExamObj.updatedAt || remote?.updatedAt);
        if (rTime > lTime) examTakeRemote = true;
        else if (lTime === rTime) {
          conflicts.push({
            type: 'exam',
            message: 'Kỳ thi khác nhau giữa máy này và Drive nhưng cùng mốc thời gian.',
            localHash: lHash,
            remoteHash: rHash,
            localUpdatedAt: lTime,
            remoteUpdatedAt: rTime,
          });
        }
      }
    }
  }
  if (examTakeRemote && localExam) {
    const fields = examContent(remoteExamObj);
    const nextExam = {
      ...localExam,
      ...fields,
      syncKey: remote?.examKey || localExam.syncKey,
      updatedAt: isoTime(remoteExamObj.updatedAt || remote?.updatedAt || localExam.updatedAt),
    };
    for (const key of EXAM_FIELDS) {
      if (!(key in fields)) delete nextExam[key];
    }
    exam = nextExam;
  }

  // ---- từng bài chấm (định danh theo SBD) + bia mộ bài đã xoá
  const mergedResults = [];
  const resultsDelete = [];
  const mergedDeleted = {};
  for (const [sbd, iso] of Object.entries(remoteDeleted)) {
    if (iso) mergedDeleted[sbd] = iso;
  }
  for (const [sbd, iso] of Object.entries(localDeleted || {})) {
    if (iso && (!mergedDeleted[sbd] || iso > mergedDeleted[sbd])) mergedDeleted[sbd] = iso;
  }

  const allSbds = new Set([...localBySbd.keys(), ...remoteBySbd.keys()]);
  for (const sbd of allSbds) {
    const L = localBySbd.get(sbd) || null;
    const R = remoteBySbd.get(sbd) || null;
    const bl = baseResults[sbd];
    const lh = L ? hashResult(L) : null;
    const rh = R ? hashResult(R) : null;
    const lTime = L ? isoTime(L.updatedAt || L.createdAt) : '';
    const rTime = R ? isoTime(R.updatedAt || R.createdAt) : '';
    const delAt = maxIso(localDeleted?.[sbd], remoteDeleted[sbd]);

    if (delAt) {
      const lAlive = L && lTime > delAt;
      const rAlive = R && rTime > delAt;
      if (!lAlive && !rAlive) {
        // bia mộ thắng: xoá cả hai phía
        if (L) resultsDelete.push(sbd);
        mergedDeleted[sbd] = delAt;
        continue;
      }
      // một bản được sửa sau khi xoá -> coi như hồi sinh, bỏ bia mộ
      delete mergedDeleted[sbd];
    }

    let choice = null;
    if (L && R) {
      if (lh === rh) {
        choice = 'local';
      } else if (base && bl) {
        const localChanged = lh !== bl;
        const remoteChanged = rh !== bl;
        if (localChanged && remoteChanged) {
          conflicts.push({
            type: 'result',
            sbd,
            message: `Bài SBD ${sbd} đã sửa ở cả máy này và trên Drive thành hai bản khác nhau.`,
            localHash: lh,
            remoteHash: rh,
            localUpdatedAt: lTime,
            remoteUpdatedAt: rTime,
          });
          choice = 'local';
        } else if (localChanged) {
          choice = 'local';
        } else if (remoteChanged) {
          choice = 'remote';
        } else {
          choice = 'local';
        }
      } else if (lTime > rTime) {
        choice = 'local';
      } else if (rTime > lTime) {
        choice = 'remote';
      } else {
        conflicts.push({
          type: 'result',
          sbd,
          message: `Bài SBD ${sbd} khác nhau giữa máy này và Drive nhưng cùng mốc thời gian.`,
          localHash: lh,
          remoteHash: rh,
          localUpdatedAt: lTime,
          remoteUpdatedAt: rTime,
        });
        choice = 'local';
      }
    } else if (L) {
      choice = 'local';
    } else if (R) {
      choice = 'remote';
    }

    if (choice === 'remote' && R) {
      mergedResults.push({
        ...R,
        photoKey: R.photoKey || null,
        photoId: R.photoKey || null,
      });
    } else if (L) {
      mergedResults.push(L);
    }
  }

  // dọn bia mộ cho bài đã hồi sinh / còn giữ
  for (const r of mergedResults) {
    const sbd = String(r.sbd ?? '').trim();
    if (sbd && mergedDeleted[sbd]) delete mergedDeleted[sbd];
  }

  // ---- so với remote để biết có phải đẩy lên không
  const finalExamHash = exam ? hashExam(exam) : null;
  let remoteChanged = false;
  if (!remote) {
    remoteChanged = !!(exam || mergedResults.length);
  } else {
    const remoteExamHash = remote?.exam ? hashExam(remote.exam) : null;
    if (finalExamHash !== remoteExamHash) remoteChanged = true;
    if (mergedResults.length !== remoteResults.length) {
      remoteChanged = true;
    } else {
      for (const r of mergedResults) {
        const rr = remoteBySbd.get(String(r.sbd));
        if (!rr || hashResult(r) !== hashResult(rr)) {
          remoteChanged = true;
          break;
        }
      }
    }
    const delKeys = new Set([...Object.keys(remoteDeleted), ...Object.keys(mergedDeleted)]);
    for (const sbd of delKeys) {
      if ((mergedDeleted[sbd] || '') !== (remoteDeleted[sbd] || '')) {
        remoteChanged = true;
        break;
      }
    }
  }

  return {
    exam,
    examTakeRemote,
    examConflict: conflicts.some((c) => c.type === 'exam'),
    results: mergedResults,
    resultsDelete,
    deleted: mergedDeleted,
    conflicts,
    remoteChanged,
    baseCandidate: {
      examHash: finalExamHash,
      results: Object.fromEntries(
        mergedResults.map((r) => [String(r.sbd ?? '').trim(), hashResult(r)])
      ),
      deleted: mergedDeleted,
    },
  };
}

// ------------------------------------------------------------------ kho trạng thái đồng bộ

let store = null;
let runtime = { state: 'idle', message: '', error: '' };
let syncing = false;
let connectingDrive = false;
let resyncAfter = false; // có thay đổi/thao tác trong lúc đang đồng bộ -> chạy tiếp khi xong
let changeGeneration = 0; // tăng mỗi khi dữ liệu đổi, để không xoá mất thay đổi giữa chừng
let timer = null;
const statusListeners = new Set();
let initialized = false;

function emptyStore() {
  return {
    version: 1,
    exams: {}, // examKey -> { base, conflicts, deleted, photos, lastSyncAt }
    pending: [], // examId cần đẩy
    localDeleted: {}, // examId -> { sbd: iso }
    deletedExams: {}, // examKey -> iso (kỳ thi đã xoá trên máy này)
    vaults: {}, // examKey -> { id, sha256, uploadedAt, removed }
    lastSyncAt: '',
  };
}

function loadStore() {
  if (store) return store;
  store = emptyStore();
  const ls = storage();
  if (!ls) return store;
  try {
    const raw = JSON.parse(ls.getItem(STORE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      store = {
        ...emptyStore(),
        ...raw,
        exams: raw.exams && typeof raw.exams === 'object' ? raw.exams : {},
        pending: Array.isArray(raw.pending) ? raw.pending : [],
        localDeleted: raw.localDeleted && typeof raw.localDeleted === 'object' ? raw.localDeleted : {},
        deletedExams: raw.deletedExams && typeof raw.deletedExams === 'object' ? raw.deletedExams : {},
        vaults: raw.vaults && typeof raw.vaults === 'object' ? raw.vaults : {},
      };
    }
  } catch {
    store = emptyStore();
  }
  return store;
}

function saveStore() {
  if (!store) return;
  const ls = storage();
  if (!ls) return;
  try {
    ls.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    /* localStorage đầy: vẫn chạy trong phiên, lần sau đồng bộ lại */
  }
}

function getDeviceId() {
  const ls = storage();
  if (!ls) return 'device';
  try {
    let id = ls.getItem(DEVICE_KEY);
    if (!id) {
      id = uid('dev');
      ls.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return 'device';
  }
}

function markPending(examId) {
  if (!examId) return;
  const s = loadStore();
  if (!s.pending.includes(examId)) s.pending.push(examId);
  saveStore();
}

function unmarkPending(examId) {
  const s = loadStore();
  const next = s.pending.filter((id) => id !== examId);
  if (next.length !== s.pending.length) {
    s.pending = next;
    saveStore();
  }
}

// ------------------------------------------------------------------ trạng thái cho UI

function conflictList() {
  const s = loadStore();
  const list = [];
  for (const [examKey, rec] of Object.entries(s.exams || {})) {
    for (const c of rec?.conflicts || []) {
      const local = state.exams.find((e) => e.syncKey === examKey);
      list.push({
        ...c,
        examKey,
        examId: local?.id || '',
        examName: local?.name || c.examName || examKey,
      });
    }
  }
  return list;
}

export function getSyncStatus() {
  loadStore();
  const conn = drive.getConnection();
  const connected = !!conn?.folderId;
  const live = drive.hasLiveToken();
  const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  const conflicts = conflictList();
  const pending = store?.pending?.length || 0;
  const lastSyncAt = store?.lastSyncAt || '';
  let stateName = 'idle';
  let message = '';
  if (syncing) {
    stateName = 'syncing';
    message = 'Đang đồng bộ Google Drive…';
  } else if (conflicts.length) {
    stateName = 'conflict';
    message = `${conflicts.length} xung đột: chọn giữ bản trên máy hay lấy bản trên Drive.`;
  } else if (!online && (pending > 0 || connected)) {
    stateName = 'offline';
    message = pending > 0
      ? `Chờ đồng bộ ${pending} kỳ thi — đang không có mạng, có mạng sẽ tự gửi.`
      : 'Đang không có mạng. Bài đã chấm vẫn lưu trên máy.';
  } else if (connected && !live) {
    stateName = 'reconnect';
    message = pending > 0
      ? `Chờ đồng bộ ${pending} kỳ thi — cần kết nối lại Google Drive để gửi.`
      : 'Cần kết nối lại Google Drive để tiếp tục đồng bộ.';
  } else if (pending > 0) {
    stateName = 'pending';
    message = connected
      ? `Chờ đồng bộ ${pending} kỳ thi…`
      : `Chờ đồng bộ ${pending} kỳ thi — chưa kết nối Google Drive.`;
  } else if (runtime.state === 'error' && runtime.error) {
    stateName = 'error';
    message = runtime.error;
  } else if (connected && lastSyncAt) {
    stateName = 'synced';
    message = 'Đã đồng bộ';
  } else if (connected) {
    stateName = 'synced';
    message = 'Đã kết nối Google Drive. Chưa có gì cần đồng bộ.';
  } else {
    stateName = 'idle';
    message = runtime.error || 'Chưa kết nối Google Drive. Dữ liệu vẫn nằm hoàn toàn trên máy này.';
  }
  return {
    state: stateName,
    message,
    connected,
    live,
    needsReconnect: connected && !live,
    online,
    email: conn?.email || '',
    displayName: conn?.displayName || '',
    lastSyncAt,
    pending,
    conflicts,
    vaults: store?.vaults || {},
    error: runtime.error || '',
  };
}

export function subscribeSyncStatus(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

function emitStatus() {
  const status = getSyncStatus();
  for (const fn of [...statusListeners]) {
    try {
      fn(status);
    } catch (err) {
      console.error(err);
    }
  }
}

// ------------------------------------------------------------------ ghi local an toàn

async function ensureSyncKey(exam) {
  if (exam?.syncKey) return exam.syncKey;
  const next = { ...exam, syncKey: uid('sk') };
  await dbPut(STORES.exams, next);
  const i = state.exams.findIndex((e) => e.id === exam.id);
  if (i >= 0) state.exams[i] = next;
  return next.syncKey;
}

function sortExams() {
  state.exams.sort((a, b) =>
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  );
}

function sortResults() {
  state.results.sort((a, b) =>
    String(a.sbd || '').localeCompare(String(b.sbd || ''), 'vi', { numeric: true })
  );
}

/** Áp kết quả gộp vào IndexedDB + state. Trả về true nếu local có thay đổi. */
async function applyMergedExam(exam, localResults, merge) {
  let changed = false;

  if (merge.examTakeRemote && merge.exam) {
    const content = examContent(merge.exam);
    const next = {
      ...exam,
      ...content,
      id: exam.id,
      createdAt: exam.createdAt || merge.exam.createdAt || new Date().toISOString(),
      syncKey: exam.syncKey,
      updatedAt: merge.exam.updatedAt || exam.updatedAt || new Date().toISOString(),
    };
    for (const key of EXAM_FIELDS) {
      if (!(key in content)) delete next[key];
    }
    await dbPut(STORES.exams, next);
    const i = state.exams.findIndex((e) => e.id === exam.id);
    if (i >= 0) state.exams[i] = next;
    sortExams();
    changed = true;
  }

  const existingBySbd = new Map(localResults.map((r) => [String(r.sbd), r]));
  const nextResults = [];
  const toPut = [];
  for (const r of merge.results) {
    const sbd = String(r.sbd);
    const prev = existingBySbd.get(sbd) || null;
    const key = photoKeyOf(r);
    const rec = {
      ...r,
      id: prev?.id || r.id || uid('res'),
      examId: exam.id,
      photoId: key,
      photoKey: key || null,
      createdAt: r.createdAt || prev?.createdAt || new Date().toISOString(),
      updatedAt: r.updatedAt || prev?.updatedAt || r.createdAt || new Date().toISOString(),
    };
    nextResults.push(rec);
    if (!prev || prev.examId !== exam.id || prev.id !== rec.id || hashResult(prev) !== hashResult(rec)) {
      toPut.push(rec);
    }
  }
  const keep = new Set(nextResults.map((r) => String(r.sbd)));
  const removed = localResults.filter((r) => !keep.has(String(r.sbd)));
  for (const r of removed) {
    await dbDel(STORES.results, r.id);
    changed = true;
    if (r.photoId) {
      const stillUsed = nextResults.some((x) => x.photoId === r.photoId);
      if (!stillUsed) {
        try {
          await dbDel(STORES.photos, r.photoId);
        } catch {
          /* bỏ qua */
        }
      }
    }
  }
  if (toPut.length) {
    await dbBulkPut(STORES.results, toPut);
    changed = true;
  }
  if (changed) {
    const rest = state.results.filter((r) => r.examId !== exam.id);
    state.results = rest.concat(nextResults);
    sortResults();
  }
  return { changed, localResults: nextResults };
}

// ------------------------------------------------------------------ tải / đẩy một kỳ thi

function parseRemoteDoc(bytes, examKey) {
  let doc;
  try {
    doc = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error(`Tệp đồng bộ của kỳ thi ${examKey} trên Drive bị hỏng (không đọc được JSON).`);
  }
  if (!doc || doc.format !== DOC_FORMAT || doc.examKey !== examKey || !doc.exam || !Array.isArray(doc.results)) {
    throw new Error(`Tệp đồng bộ của kỳ thi ${examKey} trên Drive sai định dạng.`);
  }
  if (doc.deleted !== undefined && (typeof doc.deleted !== 'object' || Array.isArray(doc.deleted))) {
    throw new Error(`Tệp đồng bộ của kỳ thi ${examKey} trên Drive sai danh sách đã xoá.`);
  }
  return doc;
}

function remotePhotoMapFrom(remote) {
  const map = new Map();
  for (const p of Array.isArray(remote?.photos) ? remote.photos : []) {
    if (p && p.key) map.set(String(p.key), p);
  }
  return map;
}

async function syncLocalExam({ exam, files }) {
  const s = loadStore();
  let cur = exam;
  if (!cur.syncKey) {
    const key = await ensureSyncKey(cur);
    cur = state.exams.find((e) => e.id === exam.id) || { ...cur, syncKey: key };
  }
  const examKey = cur.syncKey;
  const rec = s.exams[examKey] || { base: null, conflicts: [], deleted: {}, photos: [], lastSyncAt: '' };

  const docFile = files.find((f) => drive.isAppFile(f, 'exam-sync', examKey)) || null;
  const remote = docFile ? parseRemoteDoc(await drive.downloadFile(docFile.id), examKey) : null;

  const localResults = resultsFor(cur.id).slice();
  const localDeleted = { ...(s.localDeleted[cur.id] || {}) };
  const genAtStart = changeGeneration;
  const merge = mergeSyncDoc({
    base: rec.base || null,
    localExam: cur,
    localResults,
    localDeleted,
    remote,
  });

  const applied = await applyMergedExam(cur, localResults, merge);
  if (applied.changed) {
    // cập nhật lại bản exam trong state nếu merge vừa thay đổi
    const fresh = state.exams.find((e) => e.id === cur.id) || cur;
    cur = fresh;
  }
  const mergedResults = applied.localResults;

  if (merge.conflicts.length) {
    s.exams[examKey] = {
      ...rec,
      conflicts: merge.conflicts,
      deleted: merge.deleted || {},
      lastSyncAt: rec.lastSyncAt || '',
    };
    saveStore();
    return { conflicts: merge.conflicts, changed: applied.changed };
  }

  const now = new Date().toISOString();
  const remotePhotos = remotePhotoMapFrom(remote);
  const drivePhotoFiles = new Map();
  for (const f of files) {
    if (drive.isAppFile(f, 'exam-photo', examKey) && f.appProperties?.photoKey) {
      drivePhotoFiles.set(String(f.appProperties.photoKey), f);
    }
  }

  const photoList = [];
  const photosToPush = [];
  const neededKeys = new Set();
  for (const r of mergedResults) {
    const key = photoKeyOf(r);
    if (key) neededKeys.add(String(key));
  }
  for (const key of neededKeys) {
    if (remotePhotos.has(key)) {
      photoList.push(remotePhotos.get(key));
      continue;
    }
    const localPhoto = await dbGet(STORES.photos, key);
    if (!localPhoto?.blob) continue; // ảnh chưa có trên máy này (hoặc đã mất) - không tạo metadata rỗng
    const existingFile = drivePhotoFiles.get(key);
    if (existingFile) {
      // ảnh đã tải lên ở lần trước nhưng tệp JSON chưa kịp cập nhật
      const bytes = new Uint8Array(await localPhoto.blob.arrayBuffer());
      photoList.push({
        key,
        sbd: String(localPhoto.sbd || ''),
        w: localPhoto.w || 0,
        h: localPhoto.h || 0,
        mime: localPhoto.mime || 'image/jpeg',
        size: bytes.length,
        sha256: existingFile.appProperties?.sha256 || (await drive.sha256Hex(bytes)),
        createdAt: localPhoto.createdAt || now,
      });
      continue;
    }
    photosToPush.push({ key, photo: localPhoto });
  }

  for (const item of photosToPush) {
    const photo = item.photo;
    const bytes = new Uint8Array(await photo.blob.arrayBuffer());
    const sha256 = await drive.sha256Hex(bytes);
    await drive.uploadFile({
      name: `photo-${item.key}.jpg`,
      mimeType: photo.mime || 'image/jpeg',
      blob: bytes,
      appProperties: {
        app: APP_TAG,
        kind: 'exam-photo',
        examKey,
        photoKey: item.key,
        sha256,
      },
    });
    photoList.push({
      key: item.key,
      sbd: String(photo.sbd || ''),
      w: photo.w || 0,
      h: photo.h || 0,
      mime: photo.mime || 'image/jpeg',
      size: bytes.length,
      sha256,
      createdAt: photo.createdAt || now,
    });
  }

  const doc = {
    format: DOC_FORMAT,
    app: APP_TAG,
    examKey,
    exam: remoteExam(cur, examKey),
    results: mergedResults.map(remoteResult),
    photos: photoList,
    deleted: merge.deleted || {},
    updatedAt: now,
    deviceId: getDeviceId(),
  };

  const needPush = !remote || merge.remoteChanged || photosToPush.length > 0 || photoList.length !== (remote?.photos?.length || 0);
  if (needPush) {
    const bytes = new TextEncoder().encode(JSON.stringify(doc));
    const expected = await drive.sha256Hex(bytes);
    const uploaded = await drive.uploadFile({
      fileId: docFile?.id || null,
      name: `exam-${examKey}.json`,
      mimeType: 'application/json',
      blob: bytes,
      appProperties: { app: APP_TAG, kind: 'exam-sync', examKey },
    });
    if (!uploaded?.id) throw new Error('Google Drive không xác nhận tệp đồng bộ vừa tải lên.');
    const back = await drive.downloadFile(uploaded.id);
    if ((await drive.sha256Hex(back)) !== expected) {
      throw new Error('Tệp đồng bộ vừa tải lên Drive không khớp khi đọc lại. Sẽ thử lại lần sau.');
    }
    if (!docFile) {
      files.push({
        id: uploaded.id,
        name: `exam-${examKey}.json`,
        mimeType: 'application/json',
        appProperties: { app: APP_TAG, kind: 'exam-sync', examKey },
      });
    }
  }

  s.exams[examKey] = {
    base: merge.baseCandidate,
    conflicts: [],
    deleted: merge.deleted || {},
    photos: photoList,
    lastSyncAt: now,
  };
  // Nếu người dùng vừa thêm/sửa/xoá bài trong lúc đang đồng bộ thì KHÔNG xoá dấu
  // pending / localDeleted: thay đổi đó phải được đẩy tiếp ở lần đồng bộ sau.
  const changedMidway = changeGeneration !== genAtStart;
  const wasPending = s.pending.includes(cur.id);
  if (!changedMidway) {
    delete s.localDeleted[cur.id];
    s.pending = s.pending.filter((id) => id !== cur.id);
  } else if (!wasPending) {
    s.pending.push(cur.id);
  }
  s.lastSyncAt = now;
  saveStore();
  if (applied.changed || wasPending) notify();
  return { conflicts: [], changed: applied.changed || needPush };
}

async function adoptRemoteExam({ examKey, doc, files }) {
  const s = loadStore();
  if (s.deletedExams[examKey]) {
    const deletedAt = isoTime(s.deletedExams[examKey]);
    const updatedAt = isoTime(doc.updatedAt || doc.exam?.updatedAt);
    if (!updatedAt || updatedAt <= deletedAt) return null;
  }
  const now = new Date().toISOString();
  const examId = uid('exam');
  const exam = {
    ...examContent(doc.exam),
    id: examId,
    syncKey: examKey,
    createdAt: doc.exam?.createdAt || doc.updatedAt || now,
    updatedAt: doc.exam?.updatedAt || doc.updatedAt || now,
  };
  const results = [];
  for (const r of doc.results) {
    if (!r || String(r.sbd ?? '').trim() === '') continue;
    const key = r.photoKey || null;
    results.push({
      ...r,
      id: uid('res'),
      examId,
      photoId: key,
      photoKey: key,
      createdAt: r.createdAt || r.updatedAt || now,
      updatedAt: r.updatedAt || r.createdAt || now,
    });
  }
  await dbPut(STORES.exams, exam);
  if (results.length) await dbBulkPut(STORES.results, results);
  state.exams.push(exam);
  sortExams();
  state.results.push(...results);
  sortResults();
  s.exams[examKey] = {
    base: snapshotBase(exam, results, doc.deleted || {}),
    conflicts: [],
    deleted: doc.deleted || {},
    photos: Array.isArray(doc.photos) ? doc.photos : [],
    lastSyncAt: now,
  };
  s.lastSyncAt = now;
  saveStore();
  return { exam, results: results.length };
}

/** Đồng bộ ngay (kéo + đẩy). `interactive: true` cho phép xin lại token Google. */
export async function syncNow({ interactive = false } = {}) {
  loadStore();
  if (syncing || connectingDrive) return { skipped: true, conflicts: conflictList().length };
  if (!drive.isConnected()) {
    runtime = { state: 'error', message: '', error: 'Chưa kết nối Google Drive. Hãy bấm Kết nối Google Drive.' };
    emitStatus();
    throw new Error(runtime.error);
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    runtime = { state: 'offline', message: '', error: '' };
    emitStatus();
    const err = new Error('Đang không có mạng. Thay đổi vẫn được xếp hàng chờ đồng bộ.');
    err.code = 'OFFLINE';
    throw err;
  }
  syncing = true;
  runtime = { state: 'syncing', message: '', error: '' };
  emitStatus();

  let firstError = null;
  try {
    await drive.ensureToken({ interactive });
    const files = await drive.listFiles();
    const localKeys = new Set();
    const examList = state.exams.slice();
    for (const exam of examList) {
      try {
        const current = state.exams.find((e) => e.id === exam.id) || exam;
        const result = await syncLocalExam({ exam: current, files });
        if (current.syncKey) localKeys.add(current.syncKey);
        // có thể vừa được gán syncKey sau khi xử lý
        const after = state.exams.find((e) => e.id === exam.id);
        if (after?.syncKey) localKeys.add(after.syncKey);
        if (result.changed) emitStatus();
      } catch (err) {
        if (err?.code === 'AUTH') throw err;
        if (!firstError) firstError = err;
      }
    }
    // kỳ thi mới trên Drive (máy kia vừa tạo) -> nhận về
    let adopted = 0;
    for (const f of files) {
      if (!drive.isAppFile(f, 'exam-sync')) continue;
      const key = String(f.appProperties?.examKey || '');
      if (!key || localKeys.has(key)) continue;
      try {
        const doc = parseRemoteDoc(await drive.downloadFile(f.id), key);
        const got = await adoptRemoteExam({ examKey: key, doc, files });
        if (got) adopted += 1;
        localKeys.add(key);
      } catch (err) {
        if (!firstError) firstError = err;
      }
    }

    if (conflictList().length) {
      runtime = { state: 'conflict', message: '', error: '' };
    } else if (firstError) {
      runtime = { state: 'error', message: '', error: firstError.message || String(firstError) };
    } else {
      runtime = { state: 'synced', message: '', error: '' };
    }
    return {
      ok: !firstError && conflictList().length === 0,
      adopted,
      conflicts: conflictList().length,
      error: firstError?.message || '',
    };
  } catch (err) {
    if (err?.code === 'AUTH') {
      runtime = { state: 'reconnect', message: '', error: err.message || 'Cần kết nối lại Google Drive.' };
    } else if (err?.code === 'OFFLINE') {
      runtime = { state: 'offline', message: '', error: '' };
    } else {
      runtime = { state: 'error', message: '', error: err?.message || String(err) };
    }
    throw err;
  } finally {
    syncing = false;
    if (state.ready) notify();
    emitStatus();
    if (resyncAfter) {
      resyncAfter = false;
      scheduleSync(300);
    }
  }
}

async function autoSync() {
  if (!initialized) return;
  if (syncing) {
    resyncAfter = true;
    return;
  }
  loadStore();
  if (!drive.isConnected()) {
    emitStatus();
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    emitStatus();
    return;
  }
  if (!drive.hasLiveToken()) {
    emitStatus();
    return;
  }
  const hasPending = loadStore().pending.length > 0;
  if (!hasPending) {
    emitStatus();
    return;
  }
  try {
    await syncNow({ interactive: false });
  } catch {
    /* trạng thái đã cập nhật trong syncNow */
  }
}

function scheduleSync(ms = 1400) {
  if (syncing) {
    resyncAfter = true;
    return;
  }
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void autoSync();
  }, ms);
}

// ------------------------------------------------------------------ kết nối / ngắt / xử lý xung đột

export async function connectDrive({ selectAccount = false } = {}) {
  if (syncing || connectingDrive) {
    throw new Error('Đang kết nối hoặc đồng bộ Drive. Hãy thử lại khi thao tác kết thúc.');
  }
  connectingDrive = true;
  let conn;
  try {
    conn = await drive.connect({ selectAccount: !!selectAccount });
  } finally {
    connectingDrive = false;
  }
  emitStatus();
  try {
    await syncNow({ interactive: false });
  } catch (err) {
    runtime = {
      state: err?.code === 'OFFLINE' ? 'offline' : 'error',
      message: '',
      error: err?.message || String(err),
    };
    emitStatus();
  }
  return conn;
}

/** Xin lại token Google (mở cửa sổ đăng nhập) khi phiên hết hạn. Gọi sau thao tác người dùng. */
export async function refreshDriveToken() {
  await drive.ensureToken({ interactive: true });
  emitStatus();
}

export async function disconnectDrive() {
  await drive.disconnect();
  runtime = { state: 'idle', message: '', error: '' };
  emitStatus();
}

/**
 * Giải quyết xung đột đã báo: 'local' = giữ bản trên máy rồi đẩy lên;
 * 'remote' = lấy bản trên Drive (ghi đè bản máy của đúng bài/kỳ thi đó).
 */
export async function resolveConflict(examKey, choice = 'local') {
  const s = loadStore();
  const rec = s.exams[examKey];
  if (!rec?.conflicts?.length) return;
  const base = rec.base
    ? { ...rec.base, results: { ...(rec.base.results || {}) } }
    : { examHash: null, results: {}, deleted: { ...(rec.deleted || {}) } };
  for (const c of rec.conflicts) {
    if (c.type === 'exam') {
      base.examHash = choice === 'local' ? c.remoteHash : c.localHash;
    } else if (c.type === 'result' && c.sbd) {
      base.results[c.sbd] = choice === 'local' ? c.remoteHash : c.localHash;
    }
  }
  rec.base = base;
  rec.conflicts = [];
  const exam = state.exams.find((e) => e.syncKey === examKey);
  if (exam) markPending(exam.id);
  saveStore();
  emitStatus();
  return syncNow({ interactive: true });
}

// ------------------------------------------------------------------ ảnh tải lười

/** Tải ảnh phiếu của một bài từ Drive về máy (chỉ khi cần xem). */
export async function ensureRemotePhoto(exam, result) {
  const key = photoKeyOf(result);
  if (!key) return null;
  const local = await dbGet(STORES.photos, key);
  if (local?.blob) return local;
  if (!drive.isConnected()) {
    const err = new Error('Ảnh phiếu nằm trên Google Drive. Bấm Kết nối Google Drive rồi mở lại bài để tải ảnh.');
    err.code = 'AUTH';
    throw err;
  }
  if (!drive.hasLiveToken()) {
    const err = new Error('Cần kết nối lại Google Drive để tải ảnh phiếu.');
    err.code = 'AUTH';
    throw err;
  }
  const examKey = exam?.syncKey || '';
  const s = loadStore();
  const meta = (s.exams[examKey]?.photos || []).find((p) => String(p.key) === String(key)) || null;
  const files = await drive.listFiles();
  const file = files.find(
    (f) => drive.isAppFile(f, 'exam-photo', examKey) && String(f.appProperties?.photoKey) === String(key)
  );
  if (!file) {
    const err = new Error('Ảnh phiếu chưa có trên Google Drive (có thể chưa đồng bộ xong).');
    err.code = 'NOTFOUND';
    throw err;
  }
  const bytes = await drive.downloadFile(file.id);
  if (meta?.sha256) {
    const sha = await drive.sha256Hex(bytes);
    if (sha !== meta.sha256) {
      const err = new Error('Ảnh phiếu trên Drive không khớp mã kiểm tra SHA-256.');
      err.code = 'VERIFY';
      throw err;
    }
  }
  const mime = meta?.mime || 'image/jpeg';
  const photo = {
    id: key,
    examId: exam.id,
    sbd: String(result.sbd || ''),
    w: meta?.w || 0,
    h: meta?.h || 0,
    mime,
    blob: new Blob([bytes], { type: mime }),
    createdAt: meta?.createdAt || result.createdAt || new Date().toISOString(),
  };
  await dbPut(STORES.photos, photo);
  emitStatus();
  return photo;
}

/** Dùng trong chi tiết bài: ảnh trên máy, nếu thiếu thì tải từ Drive. */
export async function resolveResultPhoto(exam, result) {
  if (!exam || !result) return null;
  const key = photoKeyOf(result);
  if (!key) return null;
  const local = await getPhoto(key);
  if (local?.blob) return local;
  return ensureRemotePhoto(exam, result);
}

/** Tải sẵn mọi ảnh còn thiếu của một kỳ thi (trước khi xuất KIM Vault). */
export async function ensureExamPhotos(exam) {
  let downloaded = 0;
  let missing = 0;
  let firstError = '';
  for (const r of resultsFor(exam.id)) {
    const key = photoKeyOf(r);
    if (!key) continue;
    const local = await dbGet(STORES.photos, key);
    if (local?.blob) continue;
    try {
      await ensureRemotePhoto(exam, r);
      downloaded += 1;
    } catch (err) {
      missing += 1;
      if (!firstError) firstError = err.message || String(err);
    }
  }
  return { downloaded, missing, firstError };
}

// ------------------------------------------------------------------ KIM Vault lên Drive

/** Đóng gói KIM Vault ZIP và tải lên Drive, thay bản cũ sau khi đã xác minh SHA-256. */
export async function uploadExamVault(exam, results, workbook) {
  if (!drive.isConnected()) throw new Error('Chưa kết nối Google Drive.');
  await drive.ensureToken({ interactive: false });
  const current = state.exams.find((e) => e.id === exam.id) || exam;
  if (!current.syncKey) await ensureSyncKey(current);
  const withKey = state.exams.find((e) => e.id === exam.id) || current;
  // Ảnh được tải lười: trước khi đóng gói phải có đủ ảnh trong máy.
  const photos = await ensureExamPhotos(withKey);
  if (photos.missing > 0) {
    throw new Error(
      `${photos.missing} ảnh phiếu chưa có trên máy này và chưa tải được từ Google Drive. ${photos.firstError || ''}`.trim()
    );
  }
  const archive = await buildExamArchive(withKey, results, workbook);
  const uploaded = await drive.replaceExamVault({
    examKey: withKey.syncKey,
    name: archive.filename,
    blob: archive.blob,
  });
  const s = loadStore();
  s.vaults[withKey.syncKey] = {
    id: uploaded.id,
    sha256: uploaded.sha256,
    uploadedAt: new Date().toISOString(),
    removed: uploaded.removed,
    filename: archive.filename,
  };
  saveStore();
  emitStatus();
  return { ...uploaded, filename: archive.filename, manifest: archive.manifest };
}

// ------------------------------------------------------------------ móc nối thay đổi dữ liệu

function onDataChange(kind, payload = {}) {
  loadStore();
  if (kind === 'exam' || kind === 'result' || kind === 'result-deleted' || kind === 'all') {
    changeGeneration += 1;
  }
  try {
    if (kind === 'exam') {
      const exam = payload.exam || payload;
      if (exam?.id) markPending(exam.id);
      scheduleSync();
    } else if (kind === 'result') {
      if (payload.examId) markPending(payload.examId);
      scheduleSync();
    } else if (kind === 'result-deleted') {
      const { examId, sbd } = payload;
      if (examId && sbd) {
        const sieve = (store.localDeleted[examId] ||= {});
        sieve[String(sbd)] = new Date().toISOString();
        markPending(examId);
      }
      scheduleSync();
    } else if (kind === 'exam-deleted') {
      const { examId, syncKey } = payload;
      if (examId) {
        store.pending = store.pending.filter((id) => id !== examId);
        delete store.localDeleted[examId];
      }
      if (syncKey) {
        store.deletedExams[syncKey] = new Date().toISOString();
        delete store.exams[syncKey];
      }
      saveStore();
    } else if (kind === 'all') {
      const now = new Date().toISOString();
      const liveKeys = new Set(state.exams.map((e) => e.syncKey).filter(Boolean));
      for (const key of Object.keys(store.exams || {})) {
        if (!liveKeys.has(key)) {
          store.deletedExams[key] = now;
          delete store.exams[key];
        }
      }
      store.localDeleted = {};
      for (const exam of state.exams) markPending(exam.id);
      saveStore();
      scheduleSync();
    } else if (kind === 'cleared') {
      // Người dùng chủ động xoá hết dữ liệu máy: đừng tự kéo lại từ Drive cũ.
      const now = new Date().toISOString();
      for (const key of Object.keys(store.exams || {})) store.deletedExams[key] = now;
      for (const exam of payload.exams || []) {
        if (exam.syncKey) store.deletedExams[exam.syncKey] = now;
      }
      store.pending = [];
      store.localDeleted = {};
      store.exams = {};
      store.lastSyncAt = '';
      saveStore();
    }
  } catch (err) {
    console.error(err);
  }
  emitStatus();
}

/** Gọi một lần khi app khởi động (sau initState). */
export function initSync() {
  if (initialized) return;
  initialized = true;
  loadStore();
  setDataChangeHook(onDataChange);
  drive.subscribeDrive(emitStatus);
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      emitStatus();
      scheduleSync(400);
    });
    window.addEventListener('offline', () => emitStatus());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        emitStatus();
        if (loadStore().pending.length) scheduleSync(600);
      }
    });
  }
  emitStatus();
  if (drive.isConnected() && drive.hasLiveToken() && loadStore().pending.length) {
    scheduleSync(800);
  }
}

/** Chỉ dùng cho test/debug: nạp lại kho trạng thái từ localStorage. */
export function __resetSyncForTest() {
  store = null;
  runtime = { state: 'idle', message: '', error: '' };
  syncing = false;
  resyncAfter = false;
  changeGeneration = 0;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
