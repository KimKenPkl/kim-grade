/**
 * Sao lưu / khôi phục toàn bộ dữ liệu thành một tệp ZIP:
 *   data.json + manifest.json (SHA-256) + photos/*.jpg
 * Không máy chủ, không tài khoản — tệp nằm trong tay giáo viên.
 */

import { dbAll, dbGet, openDB, STORES } from './store.js';
import { zipStore, unzipStore } from './zip.js';
import { downloadBlob, safeName } from './csv.js';
import { emitDataChange, replaceAllData, state, uid, notify } from './state.js';
import { sheetMeta } from './layout.js';
import { buildPhotoPdf } from './vault-pdf.js';

// Định danh định dạng cũ được giữ khi xuất để bản Android 1.1 vẫn khôi phục
// được ZIP tạo từ web mới. Khi nhập, chấp nhận cả định danh mới lẫn cũ.
const APP = 'cham-phieu';
const ACCEPTED_APPS = new Set([APP, 'kim-grade']);
const VERSION = 1;
const VAULT_LIMIT = 96 * 1024 * 1024;

async function sha256Hex(bytes) {
  if (!globalThis.crypto?.subtle) return null;
  try {
    const buf = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

export async function buildBackup() {
  const [exams, students, results, photos] = await Promise.all([
    dbAll(STORES.exams),
    dbAll(STORES.students),
    dbAll(STORES.results),
    dbAll(STORES.photos),
  ]);

  return packBackup({ exams, students, results, photos, settings: state.settings });
}

/** Dựng gói KIM Vault của một kỳ thi trong bộ nhớ (không tự tải xuống). */
export async function buildExamArchive(exam, results, workbook) {
  if (!exam?.id || !results.length || results.some((row) => row.examId !== exam.id)) {
    throw new Error('Chọn kỳ thi có bài đã chấm.');
  }
  const photoIds = [...new Set(results.map((row) => row.photoId).filter(Boolean))];
  const photos = [];
  for (const id of photoIds) {
    const photo = await dbGet(STORES.photos, id);
    if (!photo?.blob || photo.examId !== exam.id) {
      throw new Error('Có ảnh phiếu không còn đọc được. Tệp chưa được xuất.');
    }
    photos.push(photo);
  }
  return packBackup({
    exams: [exam], students: [], results, photos, scope: 'exam',
    extras: [{ name: 'bang-diem.xlsx', data: workbook }],
  });
}

/** Archive one exam without collecting the full student roster or loading other photos. */
export async function downloadExamArchive(exam, results, workbook) {
  const { filename, blob, manifest } = await buildExamArchive(exam, results, workbook);
  downloadBlob(filename, blob);
  return { manifest };
}

async function packBackup({ exams, students, results, photos, settings, scope, extras = [] }) {
  const enc = new TextEncoder();
  const files = [...extras];
  const photoMeta = [];
  let photoSize = 0;

  for (const p of photos) {
    if (!p.blob) continue;
    photoSize += p.blob.size;
    if (scope === 'exam' && photoSize * 2 > VAULT_LIMIT) throw new Error('Ảnh và PDF sẽ vượt giới hạn 96 MB của một gói KIM Vault.');
    const data = new Uint8Array(await p.blob.arrayBuffer());
    const name = `photos/${p.id}.jpg`;
    files.push({ name, data });
    photoMeta.push({
      id: p.id,
      examId: p.examId,
      sbd: p.sbd,
      w: p.w,
      h: p.h,
      mime: p.mime || 'image/jpeg',
      createdAt: p.createdAt,
      file: name,
      ...(scope === 'exam' ? { sha256: await sha256Hex(data) } : {}),
    });
  }
  if (scope === 'exam' && photoMeta.length) {
    const images = photoMeta.map((photo, i) => ({ ...photo, data: files[extras.length + i].data }));
    files.push({ name: 'phieu-da-cham.pdf', data: new Uint8Array(await buildPhotoPdf(images).arrayBuffer()) });
  }

  const data = {
    app: APP,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    settings,
    ...(scope ? { scope } : {}),
    exams,
    students,
    results,
    photos: photoMeta,
  };

  const dataBytes = enc.encode(JSON.stringify(data));
  const checksum = await sha256Hex(dataBytes);
  if (scope === 'exam' && (!checksum || photoMeta.some((photo) => !photo.sha256))) {
    throw new Error('Không kiểm tra được toàn vẹn dữ liệu. Hãy mở ứng dụng qua HTTPS.');
  }
  const manifest = {
    app: APP,
    version: VERSION,
    ...(scope ? { scope } : {}),
    createdAt: data.exportedAt,
    counts: {
      exams: exams.length,
      students: students.length,
      results: results.length,
      photos: photoMeta.length,
    },
    sha256: checksum || 'unsupported',
  };

  files.unshift(
    // Older full-restore clients must also reject a single-exam archive.
    { name: scope === 'exam' ? 'vault-data.json' : 'data.json', data: dataBytes },
    { name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 2)) }
  );

  const zip = zipStore(files);
  if (scope === 'exam' && zip.byteLength > VAULT_LIMIT) throw new Error('Gói KIM Vault vượt giới hạn 96 MB.');
  return {
    filename: scope === 'exam'
      ? `kim-vault-${safeName(exams[0].name)}-${stamp()}.zip`
      : `kim-grade-backup-${stamp()}.zip`,
    blob: new Blob([zip], { type: 'application/zip' }),
    manifest,
  };
}

/** Restore as a new exam; never overwrite existing IDs, classes, or settings. */
export async function importExamArchive(file) {
  if (file.size > VAULT_LIMIT) throw new Error('Gói KIM Vault vượt giới hạn 96 MB.');
  const entries = unzipStore(new Uint8Array(await file.arrayBuffer()));
  const files = new Map(entries.map(({ name, data }) => [name, data]));
  if (files.size !== entries.length) throw new Error('Gói có tệp trùng tên.');
  const raw = files.get('vault-data.json');
  if (!raw) throw new Error('Chọn đúng gói ZIP KIM Vault.');
  const decoder = new TextDecoder();
  const data = JSON.parse(decoder.decode(raw));
  const manifest = JSON.parse(decoder.decode(files.get('manifest.json')));
  const checksum = await sha256Hex(raw);
  if (!checksum || checksum !== manifest?.sha256 || data?.scope !== 'exam') throw new Error('Không xác minh được gói KIM Vault.');
  const checked = validateBackupData(data, new Set(files.keys()));
  const [original] = checked.exams;
  const parts = ['part1', 'part2', 'part3'];
  if (checked.exams.length !== 1 || !sheetMeta(original.sheetKind) || typeof original.name !== 'string' ||
      !parts.every((p) => Number.isInteger(original.sections?.[p]?.count) && original.sections[p].count >= 0 && original.sections[p].count <= 200) ||
      !Array.isArray(original.codes) || !original.keys || typeof original.keys !== 'object' ||
      checked.results.some((r) => r.examId !== original.id || typeof r.sbd !== 'string' || !parts.every((p) => Array.isArray(r.answers?.[p]))) ||
      checked.photos.some((p) => p.examId !== original.id || p.file !== `photos/${p.id}.jpg`)) {
    throw new Error('Dữ liệu không thuộc một kỳ thi hợp lệ.');
  }
  const exam = { ...original, id: uid('exam'), name: `${original.name} (khôi phục)` };
  for (const photo of checked.photos) {
    if (!photo.sha256 || await sha256Hex(files.get(photo.file)) !== photo.sha256) {
      throw new Error('Ảnh trong gói KIM Vault bị hỏng hoặc không khớp.');
    }
  }
  const photoIds = new Map();
  const photos = checked.photos.map((photo) => {
    const id = uid('photo');
    photoIds.set(photo.id, id);
    return { ...photo, id, examId: exam.id, blob: new Blob([files.get(photo.file)], { type: 'image/jpeg' }) };
  });
  const results = checked.results.map((row) => {
    if (row.photoId && !photoIds.has(row.photoId)) throw new Error('Gói thiếu ảnh liên kết với bài chấm.');
    return { ...row, id: uid('result'), examId: exam.id, photoId: photoIds.get(row.photoId) ?? null };
  });
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction([STORES.exams, STORES.results, STORES.photos], 'readwrite');
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('Không khôi phục được kỳ thi.'));
    try {
      tx.objectStore(STORES.exams).add(exam);
      for (const row of results) tx.objectStore(STORES.results).add(row);
      for (const photo of photos) tx.objectStore(STORES.photos).add(photo);
    } catch (error) { tx.abort(); reject(error); }
  });
  state.exams.unshift(exam);
  state.results.push(...results);
  notify();
  emitDataChange('exam', { exam });
  return { exam, results: results.length, photos: photos.length };
}

export async function downloadBackup() {
  const { blob, filename, manifest } = await buildBackup();
  downloadBlob(filename, blob);
  return { filename, manifest };
}


function validateRecords(name, records) {
  if (!Array.isArray(records)) throw new Error(`Bản sao lưu hỏng: ${name} không phải danh sách.`);
  const ids = new Set();
  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record) || !String(record.id || '').trim()) {
      throw new Error(`Bản sao lưu hỏng: một bản ghi trong ${name} thiếu mã định danh.`);
    }
    const id = String(record.id);
    if (ids.has(id)) throw new Error(`Bản sao lưu hỏng: ${name} có mã định danh bị trùng (${id}).`);
    ids.add(id);
  }
  return records;
}

/**
 * Kiểm tra toàn bộ dữ liệu sao lưu trước khi ghi đè IndexedDB.
 * Hàm thuần để test hồi quy chạy được trong Node.
 */
export function validateBackupData(data, fileNames = null) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Bản sao lưu hỏng: data.json không phải đối tượng dữ liệu.');
  }
  if (!ACCEPTED_APPS.has(data.app)) throw new Error('Tệp sao lưu thuộc ứng dụng khác, không khôi phục.');
  if (!Number.isFinite(Number(data.version)) || Number(data.version) < 1) {
    throw new Error('Bản sao lưu hỏng: thiếu phiên bản định dạng.');
  }
  if (Number(data.version) > VERSION) {
    throw new Error(`Bản sao lưu dùng định dạng v${data.version}, ứng dụng chỉ hiểu tới v${VERSION}.`);
  }
  const exams = validateRecords('kỳ thi', data.exams ?? []);
  const students = validateRecords('học sinh', data.students ?? []);
  const results = validateRecords('bài chấm', data.results ?? []);
  const photos = validateRecords('ảnh phiếu', data.photos ?? []);
  if (data.settings !== undefined && (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings))) {
    throw new Error('Bản sao lưu hỏng: cài đặt không hợp lệ.');
  }
  if (fileNames) {
    for (const photo of photos) {
      if (!photo.file || !fileNames.has(photo.file)) {
        throw new Error(`Bản sao lưu thiếu tệp ảnh ${photo.file || photo.id}.`);
      }
    }
  }
  return { exams, students, results, photos, settings: data.settings };
}

/**
 * @param {File|Blob} file
 * @returns {Promise<{exams:number,students:number,results:number,photos:number,exportedAt:string}>}
 */
export async function importBackup(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const files = unzipStore(bytes);
  const map = new Map(files.map((f) => [f.name, f.data]));

  const dataBytes = map.get('data.json');
  if (map.has('vault-data.json')) throw new Error('Đây là gói KIM Vault của một kỳ thi. Không thể dùng để ghi đè toàn bộ dữ liệu.');
  if (!dataBytes) throw new Error('Tệp ZIP không có data.json — không phải bản sao lưu KIM Grade.');

  const manifestBytes = map.get('manifest.json');
  if (manifestBytes) {
    let manifest = null;
    try {
      manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
    } catch {
      manifest = null;
    }
    if (manifest?.sha256 && manifest.sha256 !== 'unsupported') {
      const got = await sha256Hex(dataBytes);
      if (got && got !== manifest.sha256) {
        throw new Error('Mã kiểm tra SHA-256 không khớp: tệp sao lưu có thể đã bị sửa hoặc hỏng.');
      }
    }
  }

  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(dataBytes));
  } catch {
    throw new Error('data.json không đọc được (JSON hỏng).');
  }
  const checked = validateBackupData(data, new Set(map.keys()));
  if (data.scope) throw new Error('Đây là gói KIM Vault của một kỳ thi. Không thể dùng để ghi đè toàn bộ dữ liệu.');

  const photos = [];
  for (const p of checked.photos) {
    const raw = map.get(p.file);
    photos.push({
      id: p.id,
      examId: p.examId,
      sbd: p.sbd,
      w: p.w,
      h: p.h,
      mime: p.mime || 'image/jpeg',
      createdAt: p.createdAt,
      blob: new Blob([raw], { type: p.mime || 'image/jpeg' }),
    });
  }

  await replaceAllData({
    exams: checked.exams,
    students: checked.students,
    results: checked.results,
    photos,
    settings: checked.settings,
  });

  return {
    exams: checked.exams.length,
    students: checked.students.length,
    results: checked.results.length,
    photos: photos.length,
    exportedAt: data.exportedAt || '',
  };
}
