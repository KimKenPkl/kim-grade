/**
 * Google Drive cá nhân cho KIM Grade - chỉ dùng scope drive.file.
 *
 * - Đăng nhập bằng Google Identity Services (OAuth Token Model), nạp thư viện
 *   động khi người dùng bấm kết nối nên app vẫn chạy offline bình thường.
 * - Token chỉ giữ trong bộ nhớ của tab; kết nối (email, thư mục) lưu localStorage.
 * - Không lưu client_secret trong app. Không đọc phần còn lại của Drive:
 *   scope drive.file chỉ thấy tệp/thư mục do chính app này tạo.
 */

export const CLIENT_ID =
  '398522852876-fo94rff46tme74c1em3gs4l643run8us.apps.googleusercontent.com';
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const APP_TAG = 'kim-grade';
export const FOLDER_NAME = 'KIM Grade';

const CONN_KEY = 'kim-grade-drive';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CHUNK = 8 * 1024 * 1024;
const FOLDER_MIME = 'application/vnd.google-apps.folder';

let token = null; // { accessToken, expiresAt } - chỉ trong bộ nhớ
let conn = null; // { email, displayName, folderId, connectedAt }
let gisPromise = null;
let loaded = false;
const listeners = new Set();

function storage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function readConn() {
  const ls = storage();
  if (!ls) return null;
  try {
    const raw = JSON.parse(ls.getItem(CONN_KEY) || 'null');
    if (raw && typeof raw.email === 'string' && raw.folderId) return raw;
  } catch {
    /* bỏ qua */
  }
  return null;
}

function saveConn(value) {
  conn = value || null;
  const ls = storage();
  if (!ls) return;
  try {
    if (conn) ls.setItem(CONN_KEY, JSON.stringify(conn));
    else ls.removeItem(CONN_KEY);
  } catch {
    /* bộ nhớ đầy - vẫn dùng được trong phiên */
  }
}

function emit() {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch (err) {
      console.error(err);
    }
  }
}

/** Đăng ký nhận thay đổi trạng thái kết nối / token. Trả về hàm hủy. */
export function subscribeDrive(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getConnection() {
  if (!loaded) {
    conn = readConn();
    loaded = true;
  }
  return conn;
}

export function isConnected() {
  return !!getConnection()?.folderId;
}

export function hasLiveToken() {
  if (!token?.accessToken) return false;
  return Date.now() < token.expiresAt - 60 * 1000;
}

export function needsReconnect() {
  return isConnected() && !hasLiveToken();
}

export function tokenExpiresAt() {
  return token?.expiresAt || 0;
}

// ------------------------------------------------------------------ OAuth GIS

function loadGis() {
  const existing = globalThis.google?.accounts?.oauth2?.initTokenClient;
  if (existing) return Promise.resolve(globalThis.google.accounts.oauth2);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    if (typeof document === 'undefined') {
      gisPromise = null;
      reject(new Error('Không tải được Google Identity trên môi trường này.'));
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const oauth2 = globalThis.google?.accounts?.oauth2;
      if (oauth2?.initTokenClient) resolve(oauth2);
      else {
        gisPromise = null;
        reject(new Error('Google Identity chưa sẵn sàng. Kiểm tra mạng rồi thử lại.'));
      }
    };
    script.onerror = () => {
      gisPromise = null;
      reject(new Error('Không tải được Google Identity. Kiểm tra mạng rồi thử lại.'));
    };
    document.head.append(script);
  });
  return gisPromise;
}

/**
 * Xin token truy cập. `prompt`: '' (im lặng nếu đã đồng ý), 'consent',
 * 'select_account' (đổi tài khoản). Chỉ gọi trực tiếp trong thao tác người dùng.
 */
export async function requestToken({ prompt = '' } = {}) {
  const oauth2 = await loadGis();
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      if (error) reject(error);
      else resolve(value);
    };
    let client;
    try {
      client = oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPE,
        callback: (resp) => {
          if (resp?.access_token) {
            const seconds = Math.max(60, Number(resp.expires_in) || 3600);
            token = {
              accessToken: String(resp.access_token),
              expiresAt: Date.now() + seconds * 1000,
            };
            emit();
            finish(null, token);
          } else if (resp?.error === 'access_denied') {
            finish(new Error('Chưa đồng ý quyền Google Drive cho KIM Grade.'));
          } else {
            finish(new Error(`Google từ chối đăng nhập (${resp?.error || 'không rõ'}).`));
          }
        },
        error_callback: (err) => {
          const type = err?.type || '';
          if (type === 'popup_closed') finish(new Error('Đã đóng cửa sổ đăng nhập Google.'));
          else if (type === 'popup_failed_to_open') finish(new Error('Trình duyệt chặn cửa sổ đăng nhập Google. Hay cho phép popup cho trang này.'));
          else finish(new Error(`Không đăng nhập được Google (${type || 'lỗi'}).`));
        },
      });
    } catch (err) {
      finish(err);
      return;
    }
    try {
      client.requestAccessToken(prompt ? { prompt } : {});
    } catch (err) {
      finish(err);
    }
  });
}

/** Lấy token đang hiệu lực. `interactive: true` mới được mở cửa sổ Google. */
export async function ensureToken({ interactive = false } = {}) {
  if (hasLiveToken()) return token.accessToken;
  if (!interactive) {
    const error = new Error('Cần kết nối lại Google Drive để đồng bộ.');
    error.code = 'AUTH';
    throw error;
  }
  await requestToken();
  return token.accessToken;
}

// ------------------------------------------------------------------ Drive REST

function authError() {
  const error = new Error('Phiên Google đã hết hạn hoặc chưa kết nối. Bấm Kết nối lại Google Drive.');
  error.code = 'AUTH';
  return error;
}

async function readError(res) {
  let message = '';
  let reason = '';
  try {
    const data = await res.json();
    message = String(data?.error?.message || '').trim();
    reason = String(data?.error?.errors?.[0]?.reason || data?.error?.status || '').trim();
  } catch {
    /* không có JSON */
  }
  let friendly = `Google Drive lỗi ${res.status}${reason ? ` (${reason})` : ''}.`;
  if (res.status === 401) friendly = 'Phiên Google đã hết hạn. Bấm Kết nối lại Google Drive.';
  else if (res.status === 403 && /rateLimitExceeded|userRateLimitExceeded/i.test(reason)) {
    friendly = 'Google Drive đang giới hạn tốc độ. Đợi ít phút rồi đồng bộ lại.';
  } else if (res.status === 403 && /storageQuota/i.test(reason)) {
    friendly = 'Tài khoản Google đã hết dung lượng lưu trữ. Bản cũ trên Drive được giữ nguyên.';
  } else if (res.status === 404) friendly = 'Không tìm thấy tệp trên Google Drive (có thể đã bị xoá khỏi Drive).';
  else if (res.status === 429) friendly = 'Google Drive đang bận. Thử đồng bộ lại sau ít phút.';
  else if (message) friendly = `Google Drive: ${message}`;
  const error = new Error(friendly);
  error.status = res.status;
  error.reason = reason;
  if (res.status === 401) error.code = 'AUTH';
  return error;
}

async function authFetch(url, options = {}) {
  const accessToken = await ensureToken({ interactive: false });
  const res = await globalThis.fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {}),
    },
  });
  if (res.status === 401) {
    token = null;
    emit();
    throw authError();
  }
  return res;
}

/** Liệt kê tệp/thư mục do app tạo (drive.file chỉ trả về tệp của app này). */
export async function listFiles() {
  const out = [];
  let pageToken = '';
  for (let page = 0; page < 20; page += 1) {
    const params = new URLSearchParams({
      q: 'trashed = false',
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,appProperties,sha256Checksum)',
      pageSize: '1000',
      spaces: 'drive',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await authFetch(`${API}/files?${params.toString()}`);
    if (!res.ok) throw await readError(res);
    const data = await res.json();
    out.push(...(data.files || []));
    pageToken = data.nextPageToken || '';
    if (!pageToken) break;
  }
  return out;
}

export function isAppFile(file, kind, examKey) {
  const props = file?.appProperties;
  if (!props || props.app !== APP_TAG || props.kind !== kind) return false;
  if (examKey && props.examKey !== examKey) return false;
  return true;
}

/** Tìm hoặc tạo thư mục "KIM Grade" do app sở hữu. */
export async function ensureFolder() {
  const files = await listFiles();
  const found = files.find(
    (f) => isAppFile(f, 'root') && f.mimeType === FOLDER_MIME && !f.trashed
  );
  if (found) return found.id;
  const res = await authFetch(`${API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      name: FOLDER_NAME,
      mimeType: FOLDER_MIME,
      appProperties: { app: APP_TAG, kind: 'root' },
    }),
  });
  if (!res.ok) throw await readError(res);
  const data = await res.json();
  if (!data?.id) throw new Error('Không tạo được thư mục KIM Grade trên Drive.');
  return data.id;
}

/**
 * Kết nối tài khoản Google. `selectAccount: true` để đổi tài khoản Drive.
 * Dữ liệu cũ trên Drive của tài khoản trước không bị chuyển hay xoá.
 */
export async function connect({ selectAccount = false } = {}) {
  await requestToken({ prompt: selectAccount ? 'select_account' : '' });
  const res = await authFetch(`${API}/about?fields=${encodeURIComponent('user(displayName,emailAddress,permissionId)')}`);
  if (!res.ok) throw await readError(res);
  const user = (await res.json())?.user || {};
  const email = String(user.emailAddress || '').trim();
  if (!email) throw new Error('Không đọc được email tài khoản Google.');
  const folderId = await ensureFolder();
  saveConn({
    email,
    displayName: String(user.displayName || ''),
    folderId,
    connectedAt: new Date().toISOString(),
  });
  emit();
  return conn;
}

export function switchAccount() {
  return connect({ selectAccount: true });
}

/** Quên kết nối trên máy này. Không xoá gì trên Drive. */
export async function disconnect() {
  const old = token?.accessToken;
  token = null;
  saveConn(null);
  emit();
  if (old) {
    try {
      await fetch(`${REVOKE_URL}?token=${encodeURIComponent(old)}`, { method: 'POST' });
    } catch {
      /* thu hồi token là phụ; kệ */
    }
  }
}

// ------------------------------------------------------------------ tải lên / tải xuống

export async function sha256Hex(bytes) {
  const data =
    bytes instanceof ArrayBuffer
      ? bytes
      : bytes instanceof Uint8Array
        ? bytes
        : new Uint8Array(bytes);
  const buf = await globalThis.crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Tải một Blob lên Drive bằng resumable upload (chia khối 8 MiB).
 * `fileId` có giá trị thì cập nhật tệp đó (PATCH), không thì tạo mới trong thư mục app.
 */
export async function uploadFile({ fileId = null, name, mimeType, blob, appProperties, folderId }) {
  const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(await blob.arrayBuffer());
  const total = bytes.length;
  const mime = mimeType || 'application/octet-stream';
  const metadata = { name, mimeType: mime, appProperties: { ...(appProperties || {}) } };
  if (!fileId) metadata.parents = [folderId || getConnection()?.folderId];
  if (!metadata.parents && !fileId) throw new Error('Chưa có thư mục KIM Grade trên Drive. Kết nối lại Google Drive.');

  const fields = encodeURIComponent('id,name,size,sha256Checksum,mimeType');
  const initUrl = fileId
    ? `${UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=resumable&supportsAllDrives=true&fields=${fields}`
    : `${UPLOAD_API}/files?uploadType=resumable&supportsAllDrives=true&fields=${fields}`;
  const init = await authFetch(initUrl, {
    method: fileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mime,
      'X-Upload-Content-Length': String(total),
    },
    body: JSON.stringify(metadata),
  });
  if (!init.ok) throw await readError(init);
  const location = init.headers.get('Location') || init.headers.get('location');
  if (!location) throw new Error('Google Drive không trả về địa chỉ tải lên.');

  if (!total) {
    const res = await fetch(location, {
      method: 'PUT',
      headers: { 'Content-Type': mime, 'Content-Length': '0' },
    });
    if (!res.ok) throw await readError(res);
    return res.json();
  }

  let offset = 0;
  let result = null;
  let stuck = 0;
  while (offset < total) {
    const end = Math.min(total, offset + CHUNK);
    const chunk = bytes.subarray(offset, end);
    const res = await fetch(location, {
      method: 'PUT',
      headers: {
        'Content-Type': mime,
        'Content-Range': `bytes ${offset}-${end - 1}/${total}`,
        'Content-Length': String(chunk.length),
      },
      body: chunk,
    });
    if (res.status === 308) {
      const range = res.headers.get('Range') || '';
      const match = /bytes=0-(\d+)/.exec(range);
      const ack = match ? Number(match[1]) + 1 : end;
      const next = Math.min(end, Math.max(offset, ack));
      stuck = next === offset ? stuck + 1 : 0;
      if (stuck > 3) throw new Error('Google Drive chỉ nhận từng phần nhỏ. Kiểm tra kết nối rồi thử lại.');
      offset = next;
      continue;
    }
    if (!res.ok) throw await readError(res);
    result = await res.json();
    offset = end;
  }
  if (!result) throw new Error('Google Drive không xác nhận tệp sau khi tải lên.');
  return result;
}

/** Tải nội dung tệp về dạng Uint8Array. */
export async function downloadFile(fileId) {
  const res = await authFetch(
    `${API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`
  );
  if (!res.ok) throw await readError(res);
  return new Uint8Array(await res.arrayBuffer());
}

export async function deleteFile(fileId) {
  const res = await authFetch(
    `${API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    { method: 'DELETE' }
  );
  if (!res.ok && res.status !== 404) throw await readError(res);
}

/**
 * Tải gói KIM Vault ZIP lên Drive, đọc lại để so SHA-256, CHỈ khi khớp mới
 * xoá bản cũ cùng examKey. Lỗi giữa đường: xoá bản mới (nếu có), giữ bản cũ.
 */
export function __setTestStateForTest({ token: nextToken, conn: nextConn } = {}) {
  if (nextToken !== undefined) {
    token = nextToken
      ? { accessToken: String(nextToken), expiresAt: Date.now() + 3600 * 1000 }
      : null;
  }
  if (nextConn !== undefined) {
    conn = nextConn || null;
    loaded = true;
  }
  emit();
}

/**
 * Tải gói KIM Vault ZIP lên Drive, đọc lại để so SHA-256, CHỈ khi khớp mới
 * xoá bản cũ cùng examKey. Lỗi giữa đường: xoá bản mới (nếu có), giữ bản cũ.
 */
export async function replaceExamVault({ examKey, name, blob }) {
  const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(await blob.arrayBuffer());
  const expected = await sha256Hex(bytes);
  const uploaded = await uploadFile({
    name,
    mimeType: 'application/zip',
    blob: bytes,
    appProperties: { app: APP_TAG, kind: 'exam-vault', examKey, sha256: expected },
  });
  if (!uploaded?.id) throw new Error('Google Drive không trả về mã tệp ZIP vừa tải lên.');
  try {
    const back = await downloadFile(uploaded.id);
    const got = await sha256Hex(back);
    if (got !== expected || back.length !== bytes.length) {
      throw new Error('Tệp ZIP vừa tải lên Drive không khớp mã SHA-256 khi đọc lại.');
    }
  } catch (err) {
    try {
      await deleteFile(uploaded.id);
    } catch {
      /* không xoá được bản mới - vẫn báo lỗi, bản cũ còn nguyên */
    }
    const error = new Error(`${err.message} Bản cũ trên Drive được giữ nguyên.`);
    error.code = 'VERIFY';
    throw error;
  }
  // Đọc lại khớp -> giờ mới xoá các bản ZIP cũ của cùng kỳ thi.
  let removed = 0;
  try {
    const files = await listFiles();
    const old = files.filter(
      (f) => f.id !== uploaded.id && isAppFile(f, 'exam-vault', examKey)
    );
    for (const f of old) {
      try {
        await deleteFile(f.id);
        removed += 1;
      } catch {
        /* lần sau dọn tiếp */
      }
    }
  } catch {
    /* không dọn được bản cũ lúc này - bản mới đã an toàn */
  }
  return {
    id: uploaded.id,
    name: uploaded.name || name,
    sha256: expected,
    size: bytes.length,
    removed,
    verified: true,
  };
}
