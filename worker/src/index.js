/**
 * KIM Grade — Cloudflare Worker proxy cho tính năng Đánh giá bằng AI.
 *
 * Mục đích: giấu API key của giáo viên ở phía máy chủ Cloudflare thay vì lưu
 * trong trình duyệt. App gọi Worker này (định dạng OpenAI-compatible
 * /v1/chat/completions như các provider hiện tại), Worker chọn provider theo
 * secret đã đặt trong Cloudflare rồi chuyển tiếp:
 *   1. Workers AI (binding AI, không cần key ngoài) — nếu được chỉ định/đặt cuối
 *   2. Groq   (secret GROQ_API_KEY)
 *   3. Gemini (secret GEMINI_API_KEY, endpoint tương thích OpenAI của Google)
 *   4. OpenRouter (secret OPENROUTER_API_KEY)
 *   5. Meta   (secret META_API_KEY)
 * Đặt biến AI_PROVIDER = groq | gemini | openrouter | meta | workers-ai để ép provider.
 *
 * Bảo vệ kèm theo: CORS theo danh sách ALLOWED_ORIGINS, token tùy chọn
 * (WORKER_TOKEN), giới hạn tốc độ cơ bản trong bộ nhớ theo IP, giới hạn dung lượng body.
 * Worker không lưu nội dung hội thoại, không ghi log key.
 */

const DEFAULT_ORIGINS = [
  'https://kimkenpkl.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:5199',
  'http://127.0.0.1:5199',
  'http://localhost:5218',
  'http://127.0.0.1:5218',
].join(',');

const MAX_BODY_BYTES = 256 * 1024;
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;

const PROVIDERS = {
  groq: {
    key: 'GROQ_API_KEY',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    defModel: 'llama-3.3-70b-versatile',
    label: 'Groq',
  },
  gemini: {
    key: 'GEMINI_API_KEY',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defModel: 'gemini-2.0-flash',
    label: 'Gemini',
  },
  openrouter: {
    key: 'OPENROUTER_API_KEY',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    defModel: 'meta-llama/llama-3.3-70b-instruct:free',
    label: 'OpenRouter',
  },
  meta: {
    key: 'META_API_KEY',
    url: 'https://api.meta.ai/v1/chat/completions',
    defModel: 'muse-spark-1.3',
    label: 'Meta',
  },
};

// Giới hạn tốc độ trong bộ nhớ của isolate — chống lạm dụng cơ bản.
// Lưu ý: bộ nhớ isolate không dùng chung giữa các máy chủ Cloudflare,
// giới hạn thật sự vẫn là quota của từng provider.
const hits = new Map();

function rateLimited(key) {
  const now = Date.now();
  let rec = hits.get(key);
  if (!rec || now - rec.start >= RATE_WINDOW_MS) {
    rec = { start: now, count: 0 };
    hits.set(key, rec);
  }
  rec.count += 1;
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (now - v.start >= RATE_WINDOW_MS) hits.delete(k);
    }
  }
  return rec.count > RATE_LIMIT;
}

function allowedOrigins(env) {
  return String(env?.ALLOWED_ORIGINS || DEFAULT_ORIGINS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const headers = {
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Kim-Token',
    'Access-Control-Max-Age': '86400',
  };
  if (origin && allowedOrigins(env).includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(request, env, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(request, env),
      ...extra,
    },
  });
}

function providerStatus(env) {
  return {
    groq: Boolean(env?.GROQ_API_KEY),
    gemini: Boolean(env?.GEMINI_API_KEY),
    openrouter: Boolean(env?.OPENROUTER_API_KEY),
    meta: Boolean(env?.META_API_KEY),
    workersAi: Boolean(env?.AI),
  };
}

function pickProvider(env) {
  const want = String(env?.AI_PROVIDER || '').trim().toLowerCase();
  if (want === 'workers-ai' || want === 'workers_ai' || want === 'ai') {
    return env?.AI ? { id: 'workers-ai' } : null;
  }
  if (want && PROVIDERS[want]) {
    return env?.[PROVIDERS[want].key] ? { id: want } : null;
  }
  for (const id of ['groq', 'gemini', 'openrouter', 'meta']) {
    if (env?.[PROVIDERS[id].key]) return { id };
  }
  if (env?.AI) return { id: 'workers-ai' };
  return null;
}

function tokenOk(request, env) {
  if (!env?.WORKER_TOKEN) return true;
  const auth = request.headers.get('Authorization') || '';
  const headerToken = request.headers.get('X-Kim-Token') || '';
  return auth === `Bearer ${env.WORKER_TOKEN}` || headerToken === env.WORKER_TOKEN;
}

async function runWorkersAi(request, env, payload) {
  const wanted = String(payload.model || '').trim();
  const model = wanted.startsWith('@cf/')
    ? wanted
    : String(env.WORKERS_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  const result = await env.AI.run(model, {
    messages: Array.isArray(payload.messages) ? payload.messages : [],
    temperature: payload.temperature,
    max_tokens: payload.max_tokens || payload.maxTokens,
  });
  const content = typeof result === 'string'
    ? result
    : (result?.response ?? result?.choices?.[0]?.message?.content ?? '');
  return jsonResponse(request, env, {
    id: 'kim-grade-workers-ai',
    object: 'chat.completion',
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: String(content ?? '') },
      finish_reason: 'stop',
    }],
    ...(result && typeof result === 'object' && result.usage ? { usage: result.usage } : {}),
  }, 200, { 'X-Kim-Worker': 'workers-ai' });
}

export async function handleFetch(request, env = {}) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (request.method === 'OPTIONS') {
    const origin = request.headers.get('Origin') || '';
    if (origin && !allowedOrigins(env).includes(origin)) {
      return jsonResponse(request, env, { error: { message: 'Origin không được phép gọi Worker này.' } }, 403);
    }
    return new Response(null, { status: 204, headers: corsHeaders(request, env) });
  }

  if (path === '/' || path === '/health') {
    const picked = pickProvider(env);
    return jsonResponse(request, env, {
      ok: true,
      app: 'kim-grade-ai-worker',
      provider: picked ? picked.id : null,
      providers: providerStatus(env),
      routes: ['GET /health', 'POST /v1/chat/completions'],
    });
  }

  if (path !== '/v1/chat/completions') {
    return jsonResponse(request, env, {
      error: { message: 'Đường dẫn không tồn tại. Worker này chỉ có GET /health và POST /v1/chat/completions.' },
    }, 404);
  }

  if (request.method !== 'POST') {
    return jsonResponse(request, env, { error: { message: 'Chỉ hỗ trợ POST /v1/chat/completions.' } }, 405);
  }

  if (!tokenOk(request, env)) {
    return jsonResponse(request, env, {
      error: { message: 'Worker yêu cầu token. Điền WORKER_TOKEN vào ô API key trong Cài đặt kết nối AI của KIM Grade.' },
    }, 401);
  }

  const ip = request.headers.get('CF-Connecting-IP')
    || (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim()
    || 'unknown';
  if (rateLimited(ip)) {
    return jsonResponse(request, env, {
      error: { message: 'Quá nhiều yêu cầu trong một phút. Vui lòng chờ giây lát rồi thử lại.' },
    }, 429);
  }

  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.includes('application/json')) {
    return jsonResponse(request, env, { error: { message: 'Content-Type phải là application/json.' } }, 415);
  }

  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    return jsonResponse(request, env, { error: { message: 'Nội dung gửi quá lớn (tối đa 256 KB).' } }, 413);
  }

  let payload;
  try {
    payload = JSON.parse(text || '{}');
  } catch {
    return jsonResponse(request, env, { error: { message: 'Body không phải JSON hợp lệ.' } }, 400);
  }

  const picked = pickProvider(env);
  if (!picked) {
    return jsonResponse(request, env, {
      error: {
        message: 'Worker chưa có provider nào: hãy đặt secret GROQ_API_KEY / GEMINI_API_KEY / OPENROUTER_API_KEY / META_API_KEY '
          + 'bằng wrangler secret put, hoặc bật binding Workers AI (AI) trong wrangler.toml rồi deploy lại.',
      },
    }, 503);
  }

  try {
    if (picked.id === 'workers-ai') {
      return await runWorkersAi(request, env, payload);
    }
    const provider = PROVIDERS[picked.id];
    let model = String(payload.model || '').trim();
    if (!model || model === 'muse-chat') model = provider.defModel;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env[provider.key]}`,
    };
    if (picked.id === 'openrouter') {
      headers['HTTP-Referer'] = 'https://kimkenpkl.github.io/kim-grade/';
      headers['X-Title'] = 'KIM Grade';
    }
    const upstream = await fetch(provider.url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...payload, model }),
    });
    const upstreamText = await upstream.text();
    return new Response(upstreamText, {
      status: upstream.status,
      headers: {
        ...corsHeaders(request, env),
        'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
        'X-Kim-Worker': picked.id,
      },
    });
  } catch (err) {
    return jsonResponse(request, env, {
      error: { message: `Gọi AI thất bại: ${err?.message || err}` },
    }, 502);
  }
}

export default { fetch: handleFetch };
