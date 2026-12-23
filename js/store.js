/**
 * Lưu trữ IndexedDB — thay cho localStorage của bản gốc.
 * Mỗi bản ghi là một object riêng, không ghi lại toàn bộ dữ liệu mỗi lần chấm.
 */

// Tên IndexedDB cũ được giữ nguyên để bản web mới đọc tiếp dữ liệu đã lưu.
const DB_NAME = 'cham-phieu';
const DB_VERSION = 1;

export const STORES = Object.freeze({
  exams: 'exams',
  students: 'students',
  results: 'results',
  photos: 'photos',
  meta: 'meta',
});

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.exams)) {
        db.createObjectStore(STORES.exams, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.students)) {
        const s = db.createObjectStore(STORES.students, { keyPath: 'id' });
        s.createIndex('sbd', 'sbd', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.results)) {
        const s = db.createObjectStore(STORES.results, { keyPath: 'id' });
        s.createIndex('examId', 'examId', { unique: false });
        s.createIndex('sbd', 'sbd', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.photos)) {
        db.createObjectStore(STORES.photos, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Không mở được IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB bị chặn bởi tab khác'));
  });
  return dbPromise;
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    try {
      result = fn(s);
    } catch (e) {
      reject(e);
      return;
    }
    t.oncomplete = () => resolve(result && result.__value !== undefined ? result.__value : result);
    t.onerror = () => reject(t.error || new Error('Lỗi IndexedDB'));
    t.onabort = () => reject(t.error || new Error('Giao dịch IndexedDB bị hủy'));
  });
}

function wrap(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function dbAll(store) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const req = t.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function dbGet(store, key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readonly');
    const req = t.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function dbPut(store, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(value);
    t.oncomplete = () => resolve(value);
    t.onerror = () => reject(t.error);
  });
}

export async function dbBulkPut(store, values) {
  if (!values.length) return 0;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v);
    t.oncomplete = () => resolve(values.length);
    t.onerror = () => reject(t.error);
  });
}

export async function dbSaveExamAndResults(exam, results) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction([STORES.exams, STORES.results], 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('Không ghi được bài kiểm tra và điểm.'));
    try {
      transaction.objectStore(STORES.exams).put(exam);
      const store = transaction.objectStore(STORES.results);
      for (const result of results) store.put(result);
    } catch (error) {
      transaction.abort();
      reject(error);
    }
  });
}

export async function dbSaveResultAndPhoto(result, photo, oldPhotoId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORES.results, STORES.photos], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('Không lưu được bài và ảnh phiếu.'));
    try {
      tx.objectStore(STORES.results).put(result);
      const photos = tx.objectStore(STORES.photos);
      if (photo) photos.put(photo);
      if (oldPhotoId && oldPhotoId !== photo?.id) photos.delete(oldPhotoId);
    } catch (err) {
      tx.abort();
      reject(err);
    }
  });
}

export async function dbDel(store, key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).delete(key);
    t.oncomplete = () => resolve(true);
    t.onerror = () => reject(t.error);
  });
}

export async function dbClear(store) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).clear();
    t.oncomplete = () => resolve(true);
    t.onerror = () => reject(t.error);
  });
}

/** Xoá sạch toàn bộ dữ liệu ứng dụng (dùng khi người dùng chọn "Xoá tất cả"). */
export async function dbClearAll() {
  const db = await openDB();
  const names = Object.values(STORES);
  return new Promise((resolve, reject) => {
    const t = db.transaction(names, 'readwrite');
    for (const n of names) t.objectStore(n).clear();
    t.oncomplete = () => resolve(true);
    t.onerror = () => reject(t.error);
  });
}

export { wrap, tx };
