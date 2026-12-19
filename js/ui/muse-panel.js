/**
 * KIM Grade — hộp thoại “Đánh giá bằng Muse AI” ở màn Thống kê.
 *
 * Luồng chính: xem trước phạm vi → gọi Muse API (ẩn danh hoặc kèm họ tên/SBD
 * nếu giáo viên tích chọn) → hiển thị báo cáo Markdown đã escape an toàn.
 * Luồng dự phòng: chép lời nhắc sang Muse.ai rồi dán câu trả lời trở lại.
 * Cài đặt kết nối (endpoint/model/API key) chỉ nằm trong localStorage máy này.
 */

import { el, icon, toast, openModal, field } from './common.js';
import {
  buildMuseMessages,
  messagesToManualPrompt,
  parseMuseResponse,
  renderMarkdown,
} from '../ai-report.js';
import {
  MUSE_PROFILES,
  MUSE_TIMEOUT_MS,
  MUSE_PING_TIMEOUT_MS,
  loadMuseSettings,
  saveMuseSettings,
  normalizeMuseSettings,
  chatCompletion,
  testMuseConnection,
} from '../muse-client.js';

async function copyText(value) {
  const text = String(value ?? '');
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* thử cách dự phòng */
  }
  try {
    const area = el('textarea', {
      value: text,
      readonly: true,
      'aria-hidden': 'true',
      tabindex: '-1',
      style: { position: 'fixed', top: '-1000px', left: '-1000px', opacity: '0' },
    });
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function parsePastedAnswer(raw) {
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('Chưa dán câu trả lời của Muse.');
  if (text.startsWith('{')) {
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      if (Array.isArray(data.choices)) return parseMuseResponse(data);
      const apiMessage =
        typeof data.error === 'string' ? data.error : data.error?.message || data.message || '';
      if (apiMessage && !data.content) throw new Error(`Phản hồi lỗi từ API: ${apiMessage}`);
    }
  }
  let content = text;
  let threadUrl = '';
  const match = /\s*Thread:\s*(https?:\/\/muse\.ai\/\S+)\s*$/i.exec(content);
  if (match) {
    threadUrl = match[1];
    content = content.slice(0, match.index);
  }
  content = content.trim();
  if (!content) throw new Error('Câu trả lời dán vào không có nội dung báo cáo.');
  return { content, threadUrl, model: 'Câu trả lời dán', usage: null };
}

/**
 * Mở hộp thoại đánh giá bằng Muse AI cho một kỳ thi (hoặc phần đã lọc).
 *
 * @param {object} opts
 * @param {object} opts.exam
 * @param {object[]} [opts.results]  các bài đã lọc (cần ít nhất một bài có điểm)
 * @param {object[]} [opts.students]
 * @param {string} [opts.scopeLabel]  mô tả phạm vi, ví dụ “Lọc: Lớp 12A1”
 * @param {() => void} [opts.onClose]
 */
export function openMusePanel({ exam, results = [], students = [], scopeLabel = '', onClose } = {}) {
  const hasScored = results.some((r) => Number(r.max) > 0);
  let includeNames = false;
  let settings = loadMuseSettings();
  let lastProfile = settings.profile;
  let activeController = null;
  let loading = false;
  let lastReport = '';
  let pasteOpen = false;
  let pingBusy = false;

  // ------------------------------------------------------------- phạm vi dữ liệu
  const scopeInfo = el('div', { class: 'muse-scope-main' });
  const warningsBox = el('div', { class: 'muse-warnings', hidden: true });

  const namesCheck = el('input', {
    type: 'checkbox',
    'aria-label': 'Gửi kèm họ tên và SBD học sinh',
  });
  namesCheck.checked = false;
  const namesRow = el(
    'label',
    { class: 'muse-check' },
    namesCheck,
    el(
      'span',
      {},
      el('strong', { text: 'Gửi kèm họ tên và SBD học sinh' }),
      el('small', {
        text: 'Mặc định tắt: Muse chỉ thấy mã ẩn danh HS01, HS02… Khi bật, họ tên và SBD sẽ được gửi cho nhà cung cấp AI đã chọn.',
      })
    )
  );
  namesCheck.addEventListener('change', () => {
    includeNames = namesCheck.checked;
    refreshPreview();
  });

  const scopeBox = el('div', { class: 'muse-scope' }, scopeInfo, warningsBox, namesRow);

  // ------------------------------------------------------------- cài đặt kết nối
  const profileSel = el(
    'select',
    { 'aria-label': 'Mẫu kết nối Muse' },
    ...Object.entries(MUSE_PROFILES).map(([id, profile]) => el('option', { value: id, text: profile.label }))
  );
  const endpointInput = el('input', {
    type: 'text',
    'aria-label': 'Địa chỉ API Muse',
    placeholder: 'https://api.meta.ai/v1',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const modelInput = el('input', {
    type: 'text',
    'aria-label': 'Model Muse',
    placeholder: 'muse-spark-1.3',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const keyInput = el('input', {
    type: 'password',
    'aria-label': 'API key Muse',
    placeholder: 'Dán API key của bạn',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const profileNote = el('p', { class: 'hint-box muse-profile-note' });
  const settingsStatus = el('p', { class: 'muse-settings-status', role: 'status' });
  const pingBtn = el('button', {
    type: 'button',
    class: 'btn btn-sm',
    html: icon('check', 15) + '<span>Lưu & kiểm tra kết nối</span>',
    onclick: () => pingConnection(),
  });

  const settingsDetails = el(
    'details',
    { class: 'muse-settings' },
    el('summary', {}, icon('edit', 15), el('span', { text: 'Cài đặt kết nối Muse AI' })),
    el(
      'div',
      { class: 'muse-settings-body' },
      el(
        'div',
        { class: 'form-grid cols-2' },
        field('Mẫu kết nối', profileSel),
        field('Địa chỉ API', endpointInput, 'Thường kết thúc bằng /v1.'),
        field('Model', modelInput),
        field('API key', keyInput, 'Chỉ lưu localStorage của máy này; không vào sao lưu ZIP.')
      ),
      profileNote,
      el('div', { class: 'muse-settings-actions' }, pingBtn, settingsStatus)
    )
  );

  profileSel.addEventListener('change', () => {
    const preset = MUSE_PROFILES[profileSel.value] || MUSE_PROFILES.custom;
    endpointInput.value = preset.endpoint;
    modelInput.value = preset.model;
    profileNote.textContent = preset.note;
    if (profileSel.value !== lastProfile) {
      keyInput.value = '';
      lastProfile = profileSel.value;
    }
    settingsStatus.textContent = '';
  });

  // ------------------------------------------------------------- thông báo
  const notice = el('div', { class: 'muse-notice', role: 'status', 'aria-live': 'polite', hidden: true });

  // ------------------------------------------------------------- kết quả
  const metaLine = el('div', { class: 'muse-result-meta' });
  const reportHost = el('article', {
    class: 'muse-report',
    'aria-label': 'Báo cáo đánh giá của Muse AI',
  });
  const copyReportBtn = el('button', {
    type: 'button',
    class: 'btn btn-sm',
    html: icon('copy', 15) + '<span>Chép báo cáo</span>',
    onclick: async () => {
      if (!lastReport) return;
      const ok = await copyText(lastReport);
      toast(
        ok ? 'Đã chép báo cáo (Markdown)' : 'Trình duyệt không cho chép — bôi đen báo cáo để chép',
        ok ? 'ok' : 'warn'
      );
    },
  });
  const resultSection = el(
    'section',
    { class: 'muse-result', hidden: true },
    el('div', { class: 'muse-result-head' }, metaLine, copyReportBtn),
    reportHost
  );

  let promptFallbackArea = null;
  const promptFallback = el('div', { class: 'muse-prompt-fallback', hidden: true });
  {
    const area = el('textarea', {
      class: 'textarea',
      rows: 6,
      readonly: true,
      'aria-label': 'Lời nhắc Muse để chép thủ công',
      spellcheck: 'false',
    });
    promptFallbackArea = area;
    promptFallback.append(
      el('p', {
        class: 'field-hint',
        text: 'Trình duyệt không cho chép tự động — bôi đen lời nhắc dưới đây rồi sao chép (Ctrl+C).',
      }),
      area
    );
  }

  // ------------------------------------------------------------- dán câu trả lời
  const pasteArea = el('textarea', {
    class: 'textarea',
    rows: 6,
    'aria-label': 'Câu trả lời Muse',
    placeholder: 'Dán câu trả lời Markdown (hoặc JSON của API) vào đây rồi bấm “Hiển thị báo cáo”…',
    spellcheck: 'false',
  });
  const pasteBlock = el(
    'div',
    { class: 'muse-paste', hidden: true },
    el('p', {
      text: 'Không gọi API trực tiếp? Bấm “Chép lời nhắc”, dán vào Muse.ai, rồi dán câu trả lời của Muse vào đây.',
    }),
    pasteArea,
    el(
      'div',
      { class: 'btn-row' },
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        html: icon('check', 16) + '<span>Hiển thị báo cáo</span>',
        onclick: () => showPasted(),
      })
    )
  );

  // ------------------------------------------------------------- nút hành động
  const promptBtn = el('button', {
    type: 'button',
    class: 'btn',
    html: icon('copy', 16) + '<span>Chép lời nhắc</span>',
    onclick: () => copyPrompt(),
  });
  const pasteToggleBtn = el('button', {
    type: 'button',
    class: 'btn',
    'aria-expanded': 'false',
    html: icon('upload', 16) + '<span>Dán câu trả lời</span>',
    onclick: () => togglePaste(),
  });
  const analyzeBtn = el('button', {
    type: 'button',
    class: 'btn btn-primary',
    html: icon('spark', 17) + '<span>Phân tích bằng Muse</span>',
    onclick: () => runAnalyze(),
  });
  analyzeBtn.disabled = !hasScored;

  const actions = el('div', { class: 'btn-row muse-actions' }, promptBtn, pasteToggleBtn, analyzeBtn);

  // ------------------------------------------------------------- hàm phụ
  function setNotice(tone, message, hint = '') {
    if (!message) {
      notice.hidden = true;
      notice.replaceChildren();
      notice.className = 'muse-notice';
      return;
    }
    notice.hidden = false;
    notice.className = `muse-notice${tone ? ` ${tone}` : ''}`;
    notice.replaceChildren(
      el('strong', { text: message }),
      ...(hint ? [el('span', { text: hint })] : [])
    );
  }

  function fillSettingsFields(value) {
    const clean = normalizeMuseSettings(value);
    profileSel.value = clean.profile;
    endpointInput.value = clean.endpoint;
    modelInput.value = clean.model;
    keyInput.value = clean.apiKey;
    profileNote.textContent = MUSE_PROFILES[clean.profile]?.note || '';
    lastProfile = clean.profile;
  }

  function readSettings() {
    return normalizeMuseSettings({
      profile: profileSel.value,
      endpoint: endpointInput.value,
      model: modelInput.value,
      apiKey: keyInput.value,
    });
  }

  function rememberSettings(clean) {
    try {
      saveMuseSettings(clean);
      settingsStatus.textContent = '';
      return true;
    } catch (err) {
      settingsStatus.textContent =
        err?.message || 'Không lưu được cài đặt vào trình duyệt cho lần sau.';
      return false;
    }
  }

  function missingKeyMessage(clean) {
    const preset = MUSE_PROFILES[clean.profile];
    if (!preset?.needsKey || clean.apiKey) return '';
    return `Cần nhập API key cho ${preset.label}.`;
  }

  function refreshPreview() {
    try {
      const built = buildMuseMessages({
        exam,
        results,
        students,
        scopeLabel,
        includeNames,
        generatedAt: new Date().toISOString(),
      });
      const { analysis } = built;
      scopeInfo.replaceChildren(
        el(
          'div',
          { class: 'muse-scope-title' },
          el('strong', { text: exam?.name || 'Kỳ thi' }),
          el('span', { class: 'pill', text: `${analysis.n} bài có điểm` })
        ),
        el('p', { class: 'muse-scope-line', text: `Phạm vi: ${scopeLabel || 'Toàn bộ bài đã chấm'}` }),
        el('p', {
          class: 'muse-scope-line',
          text: includeNames
            ? 'Chế độ: gửi kèm họ tên và SBD học sinh cho Muse.'
            : 'Chế độ: ẩn danh — chỉ gửi mã HS01, HS02… Bảng đối chiếu mã ở lại máy này.',
        })
      );
      warningsBox.hidden = !analysis.warnings.length;
      warningsBox.replaceChildren(
        ...analysis.warnings.map((warning) => el('p', { text: `Lưu ý: ${warning}` }))
      );
    } catch (err) {
      scopeInfo.replaceChildren(
        el('p', { class: 'muse-scope-line', text: err?.message || 'Chưa dựng được dữ liệu phân tích.' })
      );
      warningsBox.hidden = true;
    }
  }

  function showResult(result, elapsedMs = 0) {
    const content = String(result?.content || '').trim();
    if (!content) return;
    lastReport = content;
    reportHost.innerHTML = renderMarkdown(content);
    const meta = [`Model: ${result.model || settings.model || 'Muse'}`];
    const tokens = Number(result.usage?.total_tokens);
    if (Number.isFinite(tokens) && tokens > 0) meta.push(`${Math.round(tokens).toLocaleString('vi-VN')} token`);
    if (Number.isFinite(elapsedMs) && elapsedMs > 0) {
      meta.push(`${(elapsedMs / 1000).toFixed(1).replace('.', ',')} giây`);
    }
    metaLine.replaceChildren(...meta.map((text) => el('span', { text })));
    if (result.threadUrl && /^https?:\/\//i.test(result.threadUrl)) {
      metaLine.append(
        el('a', {
          href: result.threadUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Mở thread trên Muse.ai',
        })
      );
    }
    resultSection.hidden = false;
    resultSection.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  function currentPrompt() {
    const built = buildMuseMessages({
      exam,
      results,
      students,
      scopeLabel,
      includeNames,
      generatedAt: new Date().toISOString(),
    });
    return messagesToManualPrompt(built.messages);
  }

  async function copyPrompt() {
    let text;
    try {
      text = currentPrompt();
    } catch (err) {
      setNotice('error', err?.message || 'Chưa dựng được lời nhắc cho Muse.', '');
      return;
    }
    const ok = await copyText(text);
    if (ok) {
      promptFallback.hidden = true;
      setNotice(
        'info',
        'Đã chép lời nhắc Muse.',
        'Dán vào một cuộc trò chuyện mới trên Muse.ai, rồi bấm “Dán câu trả lời” để đưa kết quả trở lại đây.'
      );
      toast('Đã chép lời nhắc Muse', 'ok');
    } else {
      promptFallbackArea.value = text;
      promptFallback.hidden = false;
      promptFallbackArea.focus();
      promptFallbackArea.select();
      setNotice(
        'warn',
        'Trình duyệt không cho chép tự động.',
        'Lời nhắc đã hiện bên dưới — bôi đen rồi sao chép thủ công (Ctrl+C).'
      );
    }
  }

  function togglePaste() {
    pasteOpen = !pasteOpen;
    pasteBlock.hidden = !pasteOpen;
    pasteToggleBtn.setAttribute('aria-expanded', pasteOpen ? 'true' : 'false');
    if (pasteOpen) {
      pasteArea.focus();
      pasteBlock.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function showPasted() {
    try {
      const parsed = parsePastedAnswer(pasteArea.value);
      setNotice('', '');
      showResult(parsed, 0);
      toast('Đã hiển thị báo cáo từ câu trả lời dán', 'ok');
    } catch (err) {
      setNotice(
        'error',
        err?.message || 'Không đọc được câu trả lời đã dán.',
        'Kiểm tra nội dung Markdown/JSON của Muse rồi thử lại.'
      );
      pasteArea.focus();
    }
  }

  async function pingConnection() {
    if (pingBusy) return;
    const clean = readSettings();
    settings = clean;
    rememberSettings(clean);
    const missing = missingKeyMessage(clean);
    if (missing) {
      settingsDetails.open = true;
      settingsStatus.textContent = missing;
      keyInput.focus();
      return;
    }
    pingBusy = true;
    pingBtn.disabled = true;
    const original = pingBtn.innerHTML;
    pingBtn.innerHTML = '<span class="muse-spinner" aria-hidden="true"></span><span>Đang kiểm tra…</span>';
    settingsStatus.textContent = '';
    try {
      const res = await testMuseConnection({ settings: clean, timeoutMs: MUSE_PING_TIMEOUT_MS });
      const reply = String(res.content || '').trim().slice(0, 60);
      settingsStatus.textContent = `Kết nối OK · ${res.model || clean.model}${reply ? ` · trả lời: ${reply}` : ''}`;
      toast('Kết nối Muse OK', 'ok');
    } catch (err) {
      settingsStatus.textContent =
        [err?.message, err?.hint].filter(Boolean).join(' ') || 'Không kết nối được Muse.';
      if (['config', 'auth', 'not-found', 'network'].includes(err?.code)) {
        settingsDetails.open = true;
        if (!clean.apiKey) keyInput.focus();
      }
      toast(err?.message || 'Không kết nối được Muse', 'err', 4500);
    } finally {
      pingBusy = false;
      pingBtn.disabled = false;
      pingBtn.innerHTML = original;
    }
  }

  function setLoading(on) {
    loading = on;
    analyzeBtn.disabled = on || !hasScored;
    analyzeBtn.setAttribute('aria-busy', on ? 'true' : 'false');
    analyzeBtn.innerHTML = on
      ? '<span class="muse-spinner" aria-hidden="true"></span><span>Đang phân tích…</span>'
      : icon('spark', 17) + '<span>Phân tích bằng Muse</span>';
  }

  async function runAnalyze() {
    if (loading || !hasScored) return;
    const clean = readSettings();
    settings = clean;
    if (!rememberSettings(clean)) {
      setNotice(
        'warn',
        'Không lưu được cài đặt vào trình duyệt cho lần sau.',
        'Lần này vẫn có thể phân tích; kiểm tra chế độ riêng tư hoặc quyền lưu trữ nếu muốn giữ cài đặt.'
      );
    } else {
      setNotice('', '');
    }
    const missing = missingKeyMessage(clean);
    if (missing) {
      settingsDetails.open = true;
      setNotice(
        'error',
        missing,
        'Mở “Cài đặt kết nối Muse AI” và dán khóa — khóa chỉ lưu trên máy này. Hoặc dùng “Chép lời nhắc” để làm thủ công.'
      );
      keyInput.focus();
      return;
    }

    let messages;
    try {
      messages = buildMuseMessages({
        exam,
        results,
        students,
        scopeLabel,
        includeNames,
        generatedAt: new Date().toISOString(),
      }).messages;
    } catch (err) {
      setNotice('error', err?.message || 'Chưa dựng được dữ liệu phân tích.', '');
      return;
    }

    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    setNotice(
      'info',
      `Đang gửi số liệu ${includeNames ? 'kèm họ tên/SBD' : 'ẩn danh'} tới Muse…`,
      'Có thể mất 15–90 giây tùy model; giữ trang mở đến khi có báo cáo.'
    );
    setLoading(true);
    const started = performance.now();
    try {
      const res = await chatCompletion({
        settings: clean,
        messages,
        signal: controller.signal,
        timeoutMs: MUSE_TIMEOUT_MS,
      });
      if (controller.signal.aborted) return;
      showResult(res, performance.now() - started);
      setNotice('', '');
      toast('Muse đã trả báo cáo đánh giá', 'ok');
    } catch (err) {
      if (controller.signal.aborted || err?.code === 'aborted') return;
      setNotice(
        'error',
        err?.message || 'Không gọi được Muse AI.',
        err?.hint || 'Kiểm tra cài đặt kết nối, hoặc dùng “Chép lời nhắc”.'
      );
      toast(err?.message || 'Không gọi được Muse AI', 'err', 5000);
    } finally {
      if (activeController === controller) {
        activeController = null;
        setLoading(false);
      }
    }
  }

  // ------------------------------------------------------------- dựng hộp thoại
  const intro = el(
    'div',
    { class: 'muse-intro' },
    el('p', {
      text: 'Gửi số liệu kết quả đã chấm để Muse AI viết báo cáo: phổ điểm, điểm mạnh, câu cần chữa, nhóm học sinh cần quan tâm và gợi ý dạy bù.',
    }),
    el('p', {
      class: 'muse-privacy',
      text: 'Chỉ khi bấm “Phân tích bằng Muse” hoặc “Lưu & kiểm tra kết nối” thì dữ liệu mới rời máy này. Mặc định số liệu học sinh được ẩn danh bằng mã HS01, HS02…; bảng đối chiếu mã ở lại máy. API key chỉ lưu trong trình duyệt này, không nằm trong tệp sao lưu ZIP.',
    })
  );

  const body = el(
    'div',
    { class: 'muse-panel' },
    intro,
    scopeBox,
    settingsDetails,
    notice,
    pasteBlock,
    promptFallback,
    resultSection
  );

  fillSettingsFields(settings);
  settingsDetails.open = !settings.apiKey;
  refreshPreview();
  if (!hasScored) {
    setNotice(
      'warn',
      'Chưa có bài nào được chấm điểm để đánh giá.',
      'Hãy chấm ít nhất một bài rồi mở lại hộp thoại này.'
    );
  }

  openModal({
    title: 'Đánh giá bằng Muse AI',
    subtitle: `Phân tích kết quả “${exam?.name || 'kỳ thi'}” — chỉ gọi mạng khi bạn bấm Phân tích hoặc Kiểm tra kết nối.`,
    wide: true,
    body,
    footer: actions,
    onClose: () => {
      activeController?.abort();
      activeController = null;
      onClose?.();
    },
  });
}
