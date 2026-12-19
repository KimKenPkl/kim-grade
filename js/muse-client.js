/**
 * KIM Grade — gọi Muse AI qua API tương thích OpenAI từ trình duyệt.
 *
 * Cài đặt (địa chỉ API, model, API key) chỉ nằm trong localStorage của máy này
 * (`kim-grade:muse:v1`), KHÔNG vào state/IndexedDB và KHÔNG vào tệp ZIP sao lưu.
 * Không có khóa nào được nhúng trong mã nguồn.
 */

import { parseMuseResponse } from './ai-report.js';

export const MUSE_SETTINGS_KEY = 'kim-grade:muse:v1';
export const MUSE_TIMEOUT_MS = 180000;
export const MUSE_PING_TIMEOUT_MS = 90000;

export const MUSE_PROFILES = Object.freeze({
  gateway: Object.freeze({
    label: 'Muse Gateway (máy này)',
    endpoint: 'http://127.0.0.1:1412/v1',
    model: 'muse-chat',
    needsKey: true,
    note: 'Chạy qua muse-gateway trên máy bạn. Trang mở bằng HTTPS (GitHub Pages) thường bị trình duyệt chặn gọi localhost — hãy mở app qua localhost, hoặc dùng Meta API / chép lời nhắc.',
  }),
  meta: Object.freeze({
    label: 'Meta API (api.meta.ai)',
    endpoint: 'https://api.meta.ai/v1',
    model: 'muse-spark-1.3',
    needsKey: true,
    note: 'Gọi trực tiếp api.meta.ai từ trình duyệt — dùng được trên GitHub Pages, cần API key Meta của bạn (tính phí theo token của tài khoản Meta).',
  }),
  custom: Object.freeze({
    label: 'Tùy chỉnh (OpenAI-compatible)',
    endpoint: '',
    model: '',
    needsKey: false,
    note: 'Mọi endpoint tương thích OpenAI có bật CORS, ví dụ gateway nội bộ hoặc dịch vụ khác. Nhập đủ địa chỉ API (thường kết thúc bằng /v1) và tên model.',
  }),
});

export class MuseError extends Error {
  constructor(message, { code = 'error', status = 0, hint = '' } = {}) {
    super(message);
    this.name = 'MuseError';
    this.code = code;
    this.status = status;
    this.hint = hint;
  }
}

export function isLocalHostname(hostname) {
  const host = String(hostname ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host === '::1' || host.endsWith('.localhost');
}

/** Cài đặt mặc định: localhost dùng Muse Gateway, trang công khai dùng Meta API. */
export function defaultMuseSettings(locationObj = globalThis.location) {
  const profile = isLocalHostname(locationObj?.hostname) ? 'gateway' : 'meta';
  const preset = MUSE_PROFILES[profile];
  return {
    profile,
    endpoint: preset.endpoint,
    model: preset.model,
    apiKey: '',
  };
}

export function normalizeMuseSettings(value, base = defaultMuseSettings()) {
  const src = value && typeof value === 'object' ? value : {};
  const profile =
    typeof src.profile === 'string' && Object.prototype.hasOwnProperty.call(MUSE_PROFILES, src.profile)
      ? src.profile
      : base.profile;
  const preset = MUSE_PROFILES[profile] || MUSE_PROFILES.meta;
  const pick = (field) => {
    const raw = src[field];
    if (typeof raw === 'string' && raw.trim() !== '') return field === 'endpoint' || field === 'model' ? raw.trim() : raw.trim();
    return preset[field] || '';
  };
  return {
    profile,
    endpoint: pick('endpoint'),
    model: pick('model'),
    apiKey: typeof src.apiKey === 'string' ? src.apiKey.trim() : '',
  };
}

function defaultStorage() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function loadMuseSettings(storage = defaultStorage()) {
  const base = defaultMuseSettings();
  if (!storage) return base;
  try {
    const raw = storage.getItem(MUSE_SETTINGS_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return base;
    return normalizeMuseSettings(parsed, base);
  } catch {
    return base;
  }
}

/** Lưu cài đặt vào localStorage. Ném MuseError nếu trình duyệt chặn bộ nhớ cục bộ. */
export function saveMuseSettings(settings, storage = defaultStorage()) {
  const clean = normalizeMuseSettings(settings);
  if (!storage) {
    throw new MuseError('Trình duyệt không cho lưu cài đặt Muse AI (localStorage bị chặn).', {
      code: 'storage',
      hint: 'Bạn vẫn có thể nhập lại cài đặt mỗi lần dùng, hoặc mở trang bằng cửa sổ thường (không phải chế độ riêng tư).',
    });
  }
  try {
    storage.setItem(MUSE_SETTINGS_KEY, JSON.stringify(clean));
  } catch (err) {
    throw new MuseError('Không lưu được cài đặt Muse AI vào trình duyệt.', {
      code: 'storage',
      hint: String(err?.message || err || ''),
    });
  }
  return clean;
}

export function clearMuseSettings(storage = defaultStorage()) {
  try {
    storage?.removeItem(MUSE_SETTINGS_KEY);
  } catch {
    /* bỏ qua */
  }
}

/** Chuẩn hoá địa chỉ API thành URL /chat/completions. */
export function chatCompletionsUrl(endpoint) {
  const raw = String(endpoint ?? '').trim();
  if (!raw) {
    throw new MuseError('Chưa nhập địa chỉ API của Muse.', {
      code: 'config',
      hint: 'Ví dụ: http://127.0.0.1:1412/v1 (Muse Gateway) hoặc https://api.meta.ai/v1 (Meta API).',
    });
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new MuseError('Địa chỉ API không hợp lệ — cần URL đầy đủ bắt đầu bằng http:// hoặc https://.', {
      code: 'config',
    });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new MuseError('Địa chỉ API chỉ hỗ trợ http:// hoặc https://.', { code: 'config' });
  }
  url.hash = '';
  url.search = '';
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (!/\/chat\/completions$/i.test(url.pathname)) url.pathname += '/chat/completions';
  return url.toString();
}

function originOf(urlText) {
  try {
    return new URL(urlText).origin;
  } catch {
    return 'máy chủ đã chọn';
  }
}

function isLoopbackUrl(urlText) {
  try {
    return isLocalHostname(new URL(urlText).hostname);
  } catch {
    return false;
  }
}

function redact(value, secret) {
  let out = String(value ?? '');
  const key = String(secret ?? '').trim();
  if (key) out = out.split(key).join('***');
  return out;
}

function extractApiError(data, rawText, apiKey) {
  let message = '';
  if (data && typeof data === 'object') {
    const err = data.error;
    if (typeof err === 'string') message = err;
    else if (err && typeof err === 'object') message = err.message || err.detail || '';
    if (!message && typeof data.message === 'string') message = data.message;
    if (!message && typeof data.detail === 'string') message = data.detail;
  }
  if (!message) {
    message = String(rawText || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return redact(message, apiKey).slice(0, 300);
}

/**
 * Gọi POST /chat/completions (không streaming) và trả về nội dung đã tách Thread.
 * Mọi lỗi được chuyển thành MuseError với thông điệp tiếng Việt và gợi ý xử lý.
 */
export async function chatCompletion({
  settings,
  messages,
  fetchImpl = globalThis.fetch,
  timeoutMs = MUSE_TIMEOUT_MS,
  maxTokens = 0,
  signal,
} = {}) {
  const clean = normalizeMuseSettings(settings);
  const url = chatCompletionsUrl(clean.endpoint);
  if (!clean.model) {
    throw new MuseError('Chưa nhập tên model Muse.', {
      code: 'config',
      hint: 'Ví dụ: muse-chat (Muse Gateway) hoặc muse-spark-1.3 (Meta API).',
    });
  }
  if (!Array.isArray(messages) || !messages.length) {
    throw new MuseError('Chưa có nội dung cần gửi cho Muse.', { code: 'config' });
  }
  if (typeof fetchImpl !== 'function') {
    throw new MuseError('Trình duyệt không hỗ trợ gọi mạng (fetch).', { code: 'config' });
  }

  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  if (clean.apiKey) headers.Authorization = `Bearer ${clean.apiKey}`;

  const body = { model: clean.model, messages, stream: false };
  const cap = Number(maxTokens);
  if (Number.isFinite(cap) && cap > 0) body.max_tokens = Math.floor(cap);

  const controller = new AbortController();
  let timedOut = false;
  let externalAborted = false;
  const limit = Math.max(1, Number(timeoutMs) || MUSE_TIMEOUT_MS);
  const seconds = Math.max(1, Math.round(limit / 1000));
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, limit);
  const onAbort = () => {
    externalAborted = true;
    controller.abort();
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const cleanup = () => {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', onAbort);
  };
  const abortError = () => {
    if (timedOut) {
      return new MuseError(`Muse không phản hồi sau ${seconds} giây.`, {
        code: 'timeout',
        hint: 'Thử lại sau, hoặc dùng nút “Chép lời nhắc” để làm thủ công.',
      });
    }
    return new MuseError('Đã dừng phân tích.', { code: 'aborted' });
  };

  try {
    if (controller.signal.aborted) throw abortError();

    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) throw abortError();
      const detail = redact(err?.message || String(err || ''), clean.apiKey);
      if (isLoopbackUrl(url)) {
        throw new MuseError(`Không kết nối được tới Muse Gateway tại ${originOf(url)}.`, {
          code: 'network',
          hint:
            `Kiểm tra muse-gateway đang chạy và API key trong Cài đặt Muse AI. Nếu app mở bằng HTTPS (GitHub Pages), ` +
            'trình duyệt thường chặn gọi localhost — hãy mở app qua localhost, chọn Meta API, hoặc dùng “Chép lời nhắc”.' +
            (detail ? ` (${detail})` : ''),
        });
      }
      throw new MuseError(`Không kết nối được tới máy chủ Muse (${originOf(url)}).`, {
        code: 'network',
        hint:
          'Kiểm tra mạng, địa chỉ API và chính sách CORS của máy chủ; hoặc dùng nút “Chép lời nhắc”.' +
          (detail ? ` (${detail})` : ''),
      });
    }

    let raw = '';
    try {
      raw = await res.text();
    } catch (err) {
      if (controller.signal.aborted) throw abortError();
      throw new MuseError('Kết nối bị ngắt khi đang nhận phản hồi từ Muse.', {
        code: 'network',
        hint: 'Thử lại, hoặc dùng nút “Chép lời nhắc”.',
      });
    }

    let data = null;
    if (raw) {
      try {
        data = JSON.parse(raw);
      } catch {
        data = null;
      }
    }

    const status = Number(res.status) || 0;
    const ok = typeof res.ok === 'boolean' ? res.ok : status >= 200 && status < 300;
    if (!ok) {
      const detail = extractApiError(data, raw, clean.apiKey);
      const suffix = detail ? ` Chi tiết: ${detail}` : '';
      if (status === 401 || status === 403) {
        throw new MuseError(`Muse từ chối xác thực (HTTP ${status}).${suffix}`, {
          code: 'auth',
          status,
          hint:
            'Kiểm tra API key trong Cài đặt Muse AI. Với Muse Gateway, dùng khóa của gateway đang chạy trên máy; ' +
            'với Meta API, dùng khóa Meta của bạn.',
        });
      }
      if (status === 404) {
        throw new MuseError(`Không tìm thấy API hoặc model (HTTP 404).${suffix}`, {
          code: 'not-found',
          status,
          hint: `Kiểm tra địa chỉ API (${originOf(url)}) và tên model “${clean.model}”.`,
        });
      }
      if (status === 429) {
        throw new MuseError(`Muse đang giới hạn tần suất (HTTP 429).${suffix}`, {
          code: 'rate-limit',
          status,
          hint: 'Chờ vài chục giây rồi thử lại.',
        });
      }
      if (status === 400 || status === 422) {
        throw new MuseError(`Muse không nhận yêu cầu (HTTP ${status}).${suffix}`, {
          code: 'bad-request',
          status,
          hint: 'Kiểm tra tên model và địa chỉ API; nếu vẫn lỗi, thử “Chép lời nhắc”.',
        });
      }
      if (status >= 500) {
        throw new MuseError(`Máy chủ Muse đang gặp lỗi (HTTP ${status}).${suffix}`, {
          code: 'server',
          status,
          hint: 'Thử lại sau ít phút, hoặc dùng “Chép lời nhắc”.',
        });
      }
      throw new MuseError(`Muse trả lỗi HTTP ${status}.${suffix}`, {
        code: 'http',
        status,
        hint: 'Kiểm tra địa chỉ API và API key.',
      });
    }

    if (!data) {
      throw new MuseError('Muse trả về dữ liệu không phải JSON hợp lệ.', {
        code: 'parse',
        status,
        hint: 'Kiểm tra địa chỉ API — cần endpoint tương thích OpenAI (thường kết thúc bằng /v1).',
      });
    }

    let parsed;
    try {
      parsed = parseMuseResponse(data);
    } catch (err) {
      throw new MuseError(`Phản hồi Muse không đọc được: ${redact(err?.message || err, clean.apiKey)}`, {
        code: 'parse',
        status,
        hint: 'Thử lại, hoặc dùng “Chép lời nhắc”.',
      });
    }
    return { ...parsed, endpoint: clean.endpoint, requestedModel: clean.model };
  } finally {
    cleanup();
  }
}

/** Gửi một câu ngắn để kiểm tra địa chỉ API, model và API key. */
export function testMuseConnection({
  settings,
  fetchImpl = globalThis.fetch,
  timeoutMs = MUSE_PING_TIMEOUT_MS,
  signal,
} = {}) {
  return chatCompletion({
    settings,
    fetchImpl,
    timeoutMs,
    signal,
    messages: [
      { role: 'system', content: 'Bạn là trợ lý kiểm tra kết nối. Trả lời thật ngắn.' },
      { role: 'user', content: 'Trả lời đúng một từ: OK' },
    ],
  });
}
