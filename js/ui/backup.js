import { el, icon, confirmDialog, toast, field, fmtNum, fmtDateTime } from './common.js';
import { state, saveSettings, clearAllData, applyTheme, normalizeGlassSettings, DEFAULT_SETTINGS } from '../state.js';
import { downloadBackup, importBackup, importExamArchive } from '../backup.js';
import { STORES, dbAll } from '../store.js';
import {
  getSyncStatus,
  subscribeSyncStatus,
  connectDrive,
  disconnectDrive,
  syncNow,
  resolveConflict,
  refreshDriveToken,
} from '../sync.js';

const VERSION = '1.11.0';
const REPO = 'https://github.com/KimKenPkl/kim-grade';
let stopDrive = null;

function mb(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export function renderBackup(root, ctx) {
  if (stopDrive) {
    stopDrive();
    stopDrive = null;
  }
  const head = el('div', { class: 'page-head' });
  head.append(
    el('div', {}, el('h1', { text: 'Sao lưu & cài đặt' }), el('p', { class: 'page-sub', text: 'Dữ liệu nằm trên máy này; xuất ZIP định kỳ hoặc kết nối Google Drive cá nhân để đồng bộ giữa máy tính và điện thoại.' }))
  );

  const counts = el('div', { class: 'chips' });
  counts.append(
    el('span', { class: 'chip', text: `${state.exams.length} kỳ thi` }),
    el('span', { class: 'chip', text: `${state.students.length} học sinh` }),
    el('span', { class: 'chip', text: `${state.results.length} bài chấm` })
  );

  // ---------------------------------------------------------------- export
  const exportCard = el('section', { class: 'card' });
  exportCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Xuất bản sao lưu' }), el('span', { class: 'pill pill-teal', text: 'ZIP' })),
    el('p', {
      class: 'muted',
      text: 'Tệp ZIP gồm data.json, manifest.json có mã kiểm tra SHA-256 và toàn bộ ảnh phiếu. Khôi phục được trên máy khác, không cần tài khoản.',
    }),
    counts
  );

  const exportBtn = el('button', {
    type: 'button',
    class: 'btn btn-primary',
    html: icon('download', 18) + '<span>Xuất ZIP</span>',
    onclick: async () => {
      exportBtn.disabled = true;
      try {
        const { filename, manifest } = await downloadBackup();
        toast(
          `Đã xuất ${filename} · ${manifest.counts.results} bài, ${manifest.counts.photos} ảnh`,
          'ok',
          5200
        );
      } catch (err) {
        toast(`Xuất sao lưu lỗi: ${err.message}`, 'err', 6000);
      } finally {
        exportBtn.disabled = false;
      }
    },
  });
  exportCard.append(el('div', { class: 'btn-row' }, exportBtn));

  // ---------------------------------------------------------------- import
  const importCard = el('section', { class: 'card' });
  const fileInput = el('input', { type: 'file', accept: '.zip,application/zip', style: { display: 'none' } });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const ok = await confirmDialog({
      title: 'Khôi phục bản sao lưu',
      message:
        'Khôi phục sẽ XOÁ toàn bộ kỳ thi, học sinh, bài chấm và ảnh đang có trên máy này, rồi thay bằng dữ liệu trong tệp ZIP. Nên xuất bản sao lưu hiện tại trước. Tiếp tục?',
      okText: 'Khôi phục',
      danger: true,
    });
    if (!ok) {
      fileInput.value = '';
      return;
    }
    try {
      const r = await importBackup(file);
      toast(`Đã khôi phục: ${r.exams} kỳ thi · ${r.students} học sinh · ${r.results} bài · ${r.photos} ảnh`, 'ok', 6000);
      ctx.refresh();
    } catch (err) {
      toast(`Khôi phục lỗi: ${err.message}`, 'err', 7000);
    } finally {
      fileInput.value = '';
    }
  });

  importCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Khôi phục' })),
    el('p', { class: 'muted', text: 'Chọn tệp ZIP đã xuất từ ứng dụng này. Nếu manifest có SHA-256, ứng dụng kiểm tra toàn vẹn trước khi ghi.' }),
    el('div', { class: 'btn-row' }, el('button', {
      type: 'button',
      class: 'btn',
      html: icon('upload', 18) + '<span>Chọn tệp ZIP…</span>',
      onclick: () => fileInput.click(),
    }))
  );
  const vaultFile = el('input', { type: 'file', accept: '.zip,application/zip', hidden: true,
    'aria-label': 'Chọn gói KIM Vault' });
  const vaultRestore = el('button', { type: 'button', class: 'btn', text: 'Mở gói KIM Vault',
    onclick: () => vaultFile.click() });
  vaultFile.addEventListener('change', async () => {
    const file = vaultFile.files?.[0];
    vaultFile.value = '';
    if (!file) return;
    vaultRestore.disabled = true;
    try {
      const result = await importExamArchive(file);
      toast(`Đã khôi phục kỳ thi riêng: ${result.results} bài, ${result.photos} ảnh.`, 'ok');
      ctx.refresh();
    } catch (error) {
      toast(`Không mở được gói: ${error.message}`, 'err', 6000);
    } finally { vaultRestore.disabled = false; }
  });
  importCard.append(el('p', { class: 'muted', text: 'KIM Vault mở thành một kỳ thi mới, không ghi đè kỳ thi đang có.' }), vaultRestore, vaultFile);

  // ---------------------------------------------------------------- Google Drive
  const driveCard = el('section', { class: 'card' });
  const drivePill = el('span', { class: 'pill', text: 'Chưa kết nối' });
  const driveStatus = el('p', { class: 'muted', role: 'status', 'aria-live': 'polite', text: 'Chưa kết nối Google Drive.' });
  const driveWho = el('p', { class: 'muted small' });
  const driveConflicts = el('div', { class: 'hint-box warn-box', hidden: true });

  const connectBtn = el('button', {
    type: 'button',
    class: 'btn btn-primary',
    html: icon('cloud', 17) + '<span>Kết nối Google Drive</span>',
    onclick: async () => {
      connectBtn.disabled = true;
      driveStatus.textContent = 'Đang mở cửa sổ đăng nhập Google…';
      try {
        await connectDrive({ selectAccount: false });
        const s = getSyncStatus();
        if (s.conflicts.length) toast(`Đồng bộ xong nhưng có ${s.conflicts.length} xung đột cần chọn bản giữ.`, 'warn', 6000);
        else toast(s.message || 'Đã kết nối Google Drive', 'ok', 4200);
        ctx.refresh();
      } catch (err) {
        driveStatus.textContent = err?.message || String(err);
        toast(`Chưa kết nối được Google Drive: ${err?.message || err}`, 'err', 7000);
      } finally {
        connectBtn.disabled = false;
      }
    },
  });

  const switchBtn = el('button', {
    type: 'button',
    class: 'btn',
    text: 'Đổi tài khoản Drive',
    onclick: async () => {
      const ok = await confirmDialog({
        title: 'Đổi tài khoản Google Drive',
        message:
          'Chuyển sang đồng bộ bằng một tài khoản Google khác. Dữ liệu đã tải lên Drive của tài khoản cũ vẫn nằm nguyên, không bị chuyển hay xoá; dữ liệu trên máy giữ nguyên.',
        okText: 'Đổi tài khoản',
      });
      if (!ok) return;
      switchBtn.disabled = true;
      driveStatus.textContent = 'Đang mở cửa sổ chọn tài khoản Google…';
      try {
        await connectDrive({ selectAccount: true });
        toast(getSyncStatus().message || 'Đã đổi tài khoản Google Drive', 'ok', 4500);
        ctx.refresh();
      } catch (err) {
        driveStatus.textContent = err?.message || String(err);
        toast(`Chưa đổi được tài khoản: ${err?.message || err}`, 'err', 7000);
      } finally {
        switchBtn.disabled = false;
      }
    },
  });

  const syncBtn = el('button', {
    type: 'button',
    class: 'btn',
    html: icon('backup', 17) + '<span>Đồng bộ ngay</span>',
    onclick: async () => {
      syncBtn.disabled = true;
      try {
        if (!getSyncStatus().live) await refreshDriveToken();
        const r = await syncNow({ interactive: true });
        if (r.conflicts) toast(`Có ${r.conflicts} xung đột cần chọn giữ bản nào.`, 'warn', 6000);
        else toast(r.error ? `Đồng bộ chưa trọn vẹn: ${r.error}` : 'Đã đồng bộ Google Drive', r.error ? 'warn' : 'ok', 4500);
      } catch (err) {
        const offline = err?.code === 'OFFLINE';
        toast(err?.message || String(err), offline ? 'warn' : 'err', 6000);
      } finally {
        syncBtn.disabled = false;
        paintDrive();
      }
    },
  });

  const disconnectBtn = el('button', {
    type: 'button',
    class: 'btn btn-danger-ghost',
    text: 'Ngắt kết nối',
    onclick: async () => {
      const ok = await confirmDialog({
        title: 'Ngắt kết nối Google Drive',
        message:
          'Ngắt kết nối trên máy này? Dữ liệu đã tải lên Drive vẫn còn nguyên, dữ liệu trên máy không bị xoá. Muốn đồng bộ tiếp chỉ cần kết nối lại.',
        okText: 'Ngắt kết nối',
        danger: true,
      });
      if (!ok) return;
      await disconnectDrive();
      toast('Đã ngắt kết nối Google Drive trên máy này', 'ok');
      ctx.refresh();
    },
  });

  const driveRow = el('div', { class: 'btn-row' }, connectBtn, syncBtn, switchBtn, disconnectBtn);
  driveCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Đồng bộ Google Drive cá nhân' }), drivePill),
    el('p', {
      class: 'muted',
      text: 'Tùy chọn: dùng Google Drive của chính thầy để chuyển bài chấm, đáp án và đề giữa máy tính và điện thoại. Không bắt buộc — không kết nối vẫn chấm bài và lưu ZIP bình thường.',
    }),
    driveStatus,
    driveWho,
    driveConflicts,
    driveRow,
    el('p', {
      class: 'muted small',
      text: 'Quyền tối thiểu drive.file: ứng dụng chỉ thấy tệp và thư mục “KIM Grade” do chính nó tạo, không đọc phần còn lại của Drive. Phiên đăng nhập chỉ giữ trong tab này; mất mạng vẫn chấm, có mạng sẽ tự gửi. Không tự xoá ảnh trên máy.',
    })
  );

  function paintDrive() {
    if (!driveCard.isConnected) {
      stopDrive?.();
      stopDrive = null;
      return;
    }
    const s = getSyncStatus();
    let pill = 'Chưa kết nối';
    let tone = '';
    if (s.conflicts.length) {
      pill = `Xung đột ${s.conflicts.length}`;
      tone = ' pill-amber';
    } else if (s.connected && s.live && s.pending) {
      pill = `Chờ đồng bộ ${s.pending}`;
      tone = ' pill-amber';
    } else if (s.connected && s.live) {
      pill = 'Đã đồng bộ';
      tone = ' pill-teal';
    } else if (s.connected && !s.live) {
      pill = 'Cần kết nối lại';
      tone = ' pill-amber';
    } else if (s.pending) {
      pill = `Chờ đồng bộ ${s.pending}`;
      tone = ' pill-amber';
    }
    drivePill.textContent = pill;
    drivePill.className = `pill${tone}`;
    driveStatus.textContent = s.message || '';
    driveWho.textContent = s.connected
      ? `Đang dùng: ${s.displayName ? `${s.displayName} · ` : ''}${s.email}${s.lastSyncAt ? ` · lần đồng bộ cuối ${fmtDateTime(s.lastSyncAt)}` : ''}`
      : '';
    connectBtn.hidden = s.connected && s.live;
    connectBtn.querySelector('span').textContent = s.connected ? 'Kết nối lại Google Drive' : 'Kết nối Google Drive';
    syncBtn.hidden = !s.connected;
    syncBtn.disabled = s.state === 'syncing';
    switchBtn.hidden = !s.connected;
    disconnectBtn.hidden = !s.connected;

    if (s.conflicts.length) {
      driveConflicts.hidden = false;
      driveConflicts.replaceChildren(el('strong', { text: 'Có thay đổi khác nhau ở cả hai phía — chọn bản muốn giữ:' }));
      for (const c of s.conflicts) {
        const item = el('div', { class: 'conflict-row', style: { marginTop: '8px' } });
        item.append(
          el('p', { text: `${c.examName || ''}${c.sbd ? ` · SBD ${c.sbd}` : ''}: ${c.message}` }),
          el(
            'div',
            { class: 'btn-row' },
            el('button', {
              type: 'button',
              class: 'btn btn-sm btn-primary',
              text: 'Giữ bản trên máy này',
              onclick: async () => {
                try {
                  await resolveConflict(c.examKey, 'local');
                  toast('Đã giữ bản trên máy và đẩy lên Drive.', 'ok');
                } catch (err) {
                  toast(err?.message || String(err), 'err', 6000);
                }
                ctx.refresh();
              },
            }),
            el('button', {
              type: 'button',
              class: 'btn btn-sm',
              text: 'Lấy bản trên Drive',
              onclick: async () => {
                try {
                  await resolveConflict(c.examKey, 'remote');
                  toast('Đã lấy bản trên Drive.', 'ok');
                } catch (err) {
                  toast(err?.message || String(err), 'err', 6000);
                }
                ctx.refresh();
              },
            })
          )
        );
        driveConflicts.append(item);
      }
    } else {
      driveConflicts.hidden = true;
      driveConflicts.replaceChildren();
    }
  }
  // ---------------------------------------------------------------- settings
  const settingsCard = el('section', { class: 'card' });
  const teacherInput = el('input', { type: 'text', value: state.settings.teacher || '', placeholder: 'VD: Thầy Đức', autocomplete: 'off' });
  const schoolInput = el('input', { type: 'text', value: state.settings.school || '', placeholder: 'VD: THPT Chi Lăng, Gia Lai', autocomplete: 'off' });
  const copiesInput = el('input', { type: 'number', min: 1, max: 300, value: state.settings.defaultCopies || 40 });

  const settingsForm = el('div', { class: 'form-grid cols-3' });
  settingsForm.append(field('Giáo viên', teacherInput), field('Trường', schoolInput), field('Số bản in mặc định', copiesInput));

  settingsCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Cài đặt in ấn' })),
    el('p', { class: 'muted', text: 'Tên giáo viên và trường được in nhỏ trên đầu phiếu (nếu có).' }),
    settingsForm,
    el('div', { class: 'btn-row' }, el('button', {
      type: 'button',
      class: 'btn btn-primary',
      html: icon('check', 17) + '<span>Lưu cài đặt</span>',
      onclick: async () => {
        await saveSettings({
          teacher: teacherInput.value.trim(),
          school: schoolInput.value.trim(),
          defaultCopies: Math.max(1, Math.min(300, Number(copiesInput.value) || 40)),
        });
        toast('Đã lưu cài đặt', 'ok');
      },
    }))
  );

  // ---------------------------------------------------------------- theme
  const themeCard = el('section', { class: 'card' });
  const themeGroup = el('div', { class: 'seg seg-group', role: 'group', 'aria-label': 'Giao diện' });
  const themeOptions = [
    ['light', 'Sáng', 'sun'],
    ['dark', 'Tối', 'moon'],
    ['auto', 'Theo điện thoại', 'monitor'],
  ];
  let themeNow = state.settings.theme || 'auto';
  const paintTheme = () => {
    themeGroup.querySelectorAll('button').forEach((btn) => {
      const on = btn.dataset.theme === themeNow;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
    });
  };
  themeOptions.forEach(([value, label, iconName]) => {
    themeGroup.append(el('button', {
      type: 'button',
      class: 'seg-btn',
      dataset: { theme: value },
      'aria-pressed': String(value === themeNow),
      html: icon(iconName, 16) + `<span>${label}</span>`,
      onclick: async () => {
        themeNow = value;
        paintTheme();
        applyTheme(value);
        await saveSettings({ theme: value });
        toast(`Giao diện: ${label}`, 'ok');
      },
    }));
  });
  paintTheme();
  const glass = normalizeGlassSettings(state.settings);
  const glassSlider = (label, value, hint) => {
    const input = el('input', { type: 'range', min: 0, max: 100, step: 5, value, class: 'glass-range' });
    const output = el('span', { class: 'chip', 'aria-hidden': 'true' });
    const refresh = () => {
      output.textContent = `${input.value}%`;
      input.setAttribute('aria-valuetext', `${input.value}%`);
    };
    input.addEventListener('input', refresh);
    refresh();
    return { input, refresh, row: el('div', {}, field(label, input, hint), output) };
  };
  const transparency = glassSlider('Độ trong suốt', glass.glassTransparency, '0% dùng nền đặc; tăng lên để thấy nền phía sau.');
  const intensity = glassSlider('Cường độ hiệu ứng kính', glass.glassIntensity, 'Điều chỉnh độ mờ nền và ánh phản chiếu.');
  const contrast = el('input', { type: 'checkbox', checked: glass.glassContrast });
  function showGlass(values) {
    transparency.input.value = values.glassTransparency;
    intensity.input.value = values.glassIntensity;
    contrast.checked = values.glassContrast;
    transparency.refresh();
    intensity.refresh();
  }
  async function storeGlass(reset = false) {
    for (const control of [glassSave, glassReset, transparency.input, intensity.input, contrast]) control.disabled = true;
    try {
      const saved = await saveSettings(reset ? normalizeGlassSettings() : {
        glassTransparency: transparency.input.valueAsNumber,
        glassIntensity: intensity.input.valueAsNumber,
        glassContrast: contrast.checked,
      });
      showGlass(saved);
      toast(reset ? 'Đã khôi phục hiệu ứng mặc định' : 'Đã lưu hiệu ứng giao diện', 'ok');
    } catch {
      toast('Không lưu được hiệu ứng giao diện. Hãy thử lại.', 'err');
    } finally {
      for (const control of [glassSave, glassReset, transparency.input, intensity.input, contrast]) control.disabled = false;
    }
  }
  const glassSave = el('button', { type: 'button', class: 'btn btn-primary', text: 'Lưu hiệu ứng', onclick: () => storeGlass() });
  const glassReset = el('button', { type: 'button', class: 'btn', text: 'Đặt lại hiệu ứng', onclick: () => storeGlass(true) });
  themeCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Giao diện' })),
    el('p', { class: 'muted', text: 'Chọn nền sáng, nền tối hoặc theo cài đặt hệ điều hành của máy.' }),
    themeGroup,
    el('div', { class: 'form-grid' },
      el('h3', { text: 'Hiệu ứng kính' }),
      el('div', { class: 'form-grid cols-2' }, transparency.row, intensity.row),
      field('Tăng tương phản', contrast, 'Làm nền và đường viền rõ hơn. Không ảnh hưởng bản in.'),
      el('div', { class: 'seg' }, glassSave, glassReset))
  );

  // ---------------------------------------------------------------- algorithm
  const algoCard = el('section', { class: 'card' });
  const maxWidthInput = el('input', { type: 'number', min: 700, max: 1600, step: 50, value: state.settings.scanMaxWidth ?? DEFAULT_SETTINGS.scanMaxWidth });
  const fillInput = el('input', { type: 'number', min: 28, max: 60, step: 1, value: state.settings.fillThreshold ?? DEFAULT_SETTINGS.fillThreshold });
  const faintInput = el('input', { type: 'number', min: 12, max: 40, step: 1, value: state.settings.faintThreshold ?? DEFAULT_SETTINGS.faintThreshold });
  const clampNum = (input, min, max, fallback) => {
    const n = Math.round(Number(input.value));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  const cropInput = el('input', { type: 'checkbox', checked: state.settings.autoCrop !== false });
  const algoForm = el('div', { class: 'form-grid cols-3' });
  algoForm.append(
    field('Độ nét ảnh (px)', maxWidthInput, 'Chiều rộng tối đa khi thu nhỏ ảnh quét (700–1600). Càng lớn càng nét nhưng chậm hơn.'),
    field('Ngưỡng nhận dạng ô tô (%)', fillInput, 'Độ đậm tối thiểu để tính là ô đã tô (28–60).'),
    field('Ngưỡng ô tô nhạt (%)', faintInput, 'Dưới ngưỡng này ô coi như trống (12–40).'),
    field('Tự cắt 4 góc phiếu', cropInput, 'Tìm mép tờ phiếu và làm thẳng như máy scan, bỏ phần mặt bàn thừa. Tắt nếu ảnh đã cắt sát phiếu.')
  );
  algoCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Cài đặt thuật toán' }), el('span', { class: 'pill', text: 'OMR' })),
    el('p', { class: 'muted', text: 'Tinh chỉnh cách đọc ô tô khi phiếu chụp thiếu sáng, mờ hoặc tô nhạt. Mặc định phù hợp với hầu hết trường hợp.' }),
    algoForm,
    el('div', { class: 'btn-row' },
      el('button', {
        type: 'button',
        class: 'btn btn-primary',
        html: icon('check', 17) + '<span>Lưu thuật toán</span>',
        onclick: async () => {
          const scanMaxWidth = clampNum(maxWidthInput, 700, 1600, DEFAULT_SETTINGS.scanMaxWidth);
          const fillThreshold = clampNum(fillInput, 28, 60, DEFAULT_SETTINGS.fillThreshold);
          const faintThreshold = clampNum(faintInput, 12, 40, DEFAULT_SETTINGS.faintThreshold);
          if (faintThreshold >= fillThreshold) {
            toast('Ngưỡng ô tô nhạt phải nhỏ hơn ngưỡng nhận dạng ô tô', 'warn', 5000);
            return;
          }
          maxWidthInput.value = scanMaxWidth;
          fillInput.value = fillThreshold;
          faintInput.value = faintThreshold;
          await saveSettings({ scanMaxWidth, fillThreshold, faintThreshold, autoCrop: cropInput.checked });
          toast('Đã lưu cài đặt thuật toán', 'ok');
        },
      }),
      el('button', {
        type: 'button',
        class: 'btn',
        text: 'Đặt lại mặc định',
        onclick: async () => {
          maxWidthInput.value = DEFAULT_SETTINGS.scanMaxWidth;
          fillInput.value = DEFAULT_SETTINGS.fillThreshold;
          faintInput.value = DEFAULT_SETTINGS.faintThreshold;
          cropInput.checked = DEFAULT_SETTINGS.autoCrop !== false;
          await saveSettings({
            scanMaxWidth: DEFAULT_SETTINGS.scanMaxWidth,
            fillThreshold: DEFAULT_SETTINGS.fillThreshold,
            faintThreshold: DEFAULT_SETTINGS.faintThreshold,
            autoCrop: DEFAULT_SETTINGS.autoCrop !== false,
          });
          toast('Đã đặt lại mặc định', 'ok');
        },
      }))
  );

  // ---------------------------------------------------------------- storage
  const storageCard = el('section', { class: 'card' });
  const storageText = el('p', { class: 'muted', text: 'Đang kiểm tra dung lượng…' });
  const persistBtn = el('button', {
    type: 'button',
    class: 'btn btn-sm',
    text: 'Xin lưu trữ bền vững',
    onclick: async () => {
      if (!navigator.storage?.persist) {
        toast('Trình duyệt này không hỗ trợ lưu trữ bền vững', 'warn');
        return;
      }
      const ok = await navigator.storage.persist();
      toast(ok ? 'Đã bật lưu trữ bền vững cho trang này' : 'Trình duyệt chưa cấp quyền lưu trữ bền vững', ok ? 'ok' : 'warn');
      refreshStorage();
    },
  });

  storageCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Dung lượng lưu trữ' }), el('span', { class: 'pill', text: 'IndexedDB' })),
    storageText,
    el('div', { class: 'btn-row' }, persistBtn)
  );

  async function refreshStorage() {
    const photos = await dbAll(STORES.photos).catch(() => []);
    let text = `${photos.length} ảnh phiếu đang lưu.`;
    try {
      const est = await navigator.storage?.estimate?.();
      if (est) text += ` Đã dùng ${mb(est.usage)} trên hạn mức ${mb(est.quota)}.`;
      const persisted = await navigator.storage?.persisted?.();
      if (persisted) text += ' Trình duyệt đã cấp lưu trữ bền vững.';
    } catch {
      /* bỏ qua */
    }
    storageText.textContent = text;
  }
  refreshStorage();

  // ---------------------------------------------------------------- danger
  const dangerCard = el('section', { class: 'card danger-zone' });
  dangerCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Xoá toàn bộ dữ liệu' })),
    el('p', { class: 'muted', text: 'Xoá mọi kỳ thi, học sinh, bài chấm và ảnh trên trình duyệt này. Tệp đã đồng bộ trên Google Drive (nếu có) không bị xoá. Không thể hoàn tác nếu chưa có bản sao lưu ZIP.' }),
    el('div', { class: 'btn-row' }, el('button', {
      type: 'button',
      class: 'btn btn-danger',
      html: icon('trash', 17) + '<span>Xoá tất cả</span>',
      onclick: async () => {
        const ok = await confirmDialog({
          title: 'Xoá toàn bộ dữ liệu',
          message: `Xoá ${state.exams.length} kỳ thi và ${state.results.length} bài chấm? Hành động này không hoàn tác được.`,
          okText: 'Xoá vĩnh viễn',
          danger: true,
        });
        if (!ok) return;
        await clearAllData();
        toast('Đã xoá toàn bộ dữ liệu', 'ok');
        ctx.refresh();
      },
    }))
  );

  // ---------------------------------------------------------------- about
  const aboutCard = el('section', { class: 'card about' });
  aboutCard.append(
    el('div', { class: 'card-head' }, el('h2', { text: 'Về ứng dụng' })),
    el('p', {}, el('strong', { text: `KIM Grade v${VERSION}` }), ' · mã nguồn mở MIT · không bắt buộc đăng nhập, không có máy chủ riêng.'),
    el('p', { class: 'muted small', text: `Mọi thao tác chấm điểm chạy bằng JavaScript thuần trên máy. Đồng bộ Google Drive là tùy chọn, chỉ dùng quyền drive.file. Mã nguồn: ${REPO}` }),
    el('p', { class: 'muted small', text: 'Phiếu in và bộ đọc dùng chung một mô tả layout milimét, nên không có chuyện “bản in khác bản đọc”.' })
  );

  root.append(head, exportCard, importCard, driveCard, settingsCard, themeCard, algoCard, storageCard, dangerCard, aboutCard);
  root.append(fileInput);
  paintDrive();
  stopDrive = subscribeSyncStatus(paintDrive);
}
