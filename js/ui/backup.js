import { el, icon, confirmDialog, toast, field, fmtNum, fmtDateTime } from './common.js';
import { state, saveSettings, clearAllData } from '../state.js';
import { downloadBackup, importBackup } from '../backup.js';
import { STORES, dbAll } from '../store.js';

const VERSION = '1.2.0';
const REPO = 'https://github.com/KimKenPkl/kim-grade';

function mb(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export function renderBackup(root, ctx) {
  const head = el('div', { class: 'page-head' });
  head.append(
    el('div', {}, el('h1', { text: 'Sao lưu & cài đặt' }), el('p', { class: 'page-sub', text: 'Toàn bộ dữ liệu nằm trên máy này. Xuất ZIP định kỳ để không mất khi xoá dữ liệu trình duyệt hoặc đổi máy.' }))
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
    el('p', { class: 'muted', text: 'Xoá mọi kỳ thi, học sinh, bài chấm và ảnh trên trình duyệt này. Không thể hoàn tác nếu chưa có bản sao lưu ZIP.' }),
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
    el('p', {}, el('strong', { text: `KIM Grade v${VERSION}` }), ' · mã nguồn mở MIT · không đăng nhập, không máy chủ.'),
    el('p', { class: 'muted small', text: `Dữ liệu không rời khỏi trình duyệt. Mọi thao tác chấm điểm chạy bằng JavaScript thuần, không gọi API ngoài. Mã nguồn: ${REPO}` }),
    el('p', { class: 'muted small', text: 'Phiếu in và bộ đọc dùng chung một mô tả layout milimét, nên không có chuyện “bản in khác bản đọc”.' })
  );

  root.append(head, exportCard, importCard, settingsCard, storageCard, dangerCard, aboutCard);
  root.append(fileInput);
}
