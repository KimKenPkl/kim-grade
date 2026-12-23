import { el, field } from './common.js';
import { qrImage, readQrFrame } from '../qr.js';
import { detectDeviceProfile } from '../device.js';

export function openQrTools({ title, getPayload, onRead, hint = '', startCamera = false, chooseImage = false }) {
  const profile = detectDeviceProfile();
  const status = el('p', { role: 'status' });
  const imageHost = el('div');
  const video = el('video', { playsinline: true, muted: true, hidden: true, style: { width: '100%', maxHeight: '50vh' } });
  const file = el('input', { type: 'file', accept: 'image/*' });
  const close = el('button', { type: 'button', class: 'btn', text: 'Đóng', onclick: () => dialog.close() });
  const actions = el('div', { class: 'btn-row' });
  const dialog = el('dialog', { class: 'kg-create', 'aria-label': title },
    el('header', { class: 'kg-dialog-head' }, el('h2', { text: title })),
    el('div', { class: 'kg-dialog-body form-grid' }, ...(hint ? [el('p', { class: 'muted small', text: hint })] : []),
      actions, imageHost, onRead && field('Chọn ảnh chứa mã QR', file), video, status),
    el('footer', { class: 'kg-dialog-foot' }, close));
  let stream = null;
  let timer = null;
  let generation = 0;
  let scanButton;
  function stop() {
    generation++;
    clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    video.hidden = true;
  }
  function accept(payload) {
    if (!payload) return false;
    stop();
    if (onRead(payload) !== false) dialog.close();
    else status.textContent = 'Đã hủy nhập mã QR.';
    return true;
  }
  const fail = (error) => { status.textContent = error.message || 'Không đọc được mã QR.'; };
  if (getPayload) actions.append(el('button', {
    type: 'button', class: 'btn btn-primary', text: 'Tạo mã QR',
    onclick: () => {
      status.textContent = '';
      imageHost.replaceChildren();
      try {
        const payload = getPayload();
        const src = qrImage(payload);
        imageHost.append(el('img', { src, alt: `QR mã đề ${payload.code}`, style: { display: 'block', width: 'min(100%, 340px)' } }),
          el('a', { class: 'btn', href: src, download: `KIM-${payload.type}-${payload.code}.png`, text: 'Tải PNG' }),
          el('p', { class: 'muted small', text: payload.type === 'key'
            ? 'QR chứa đáp án. Chỉ chia sẻ với người phụ trách chấm.'
            : 'QR chứa số báo danh và đáp án đã chọn. Chỉ chia sẻ khi cần chấm.' }));
      } catch (error) { fail(error); }
    },
  }));
  if (onRead) {
    scanButton = el('button', {
      type: 'button', class: 'btn', text: 'Quét bằng camera',
      onclick: async () => {
        stop();
        const token = generation;
        status.textContent = 'Đang mở camera…';
        try {
          if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera cần HTTPS hoặc localhost. Có thể chọn ảnh QR thay thế.');
          const next = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
          if (!dialog.open || token !== generation) { next.getTracks().forEach((track) => track.stop()); return; }
          stream = next;
          video.srcObject = stream;
          video.hidden = false;
          await video.play();
          if (!dialog.open || token !== generation) return;
          status.textContent = 'Đưa mã QR vào giữa khung hình.';
          let attempts = 0;
          timer = setInterval(() => {
            try {
              attempts += 1;
              // Phần lớn khung quét ở độ phân giải nhẹ; thỉnh thoảng thử nét hơn
              // để vẫn đọc được QR dày đặc trên máy yếu.
              const maxSide = attempts % 4 === 0 ? profile.qrFallbackDim : profile.qrScanDim;
              accept(readQrFrame(video, { maxSide }));
            } catch (error) { stop(); fail(error); }
          }, profile.qrInterval);
        } catch (error) {
          if (token === generation) {
            stop();
            status.textContent = error.name === 'NotAllowedError'
              ? 'Hãy cấp quyền camera, hoặc chọn ảnh QR từ thư viện.'
              : 'Không mở được camera. Hãy thử lại hoặc chọn ảnh QR từ thư viện.';
          }
        }
      },
    });
    actions.append(scanButton);
    file.addEventListener('change', async () => {
      const image = file.files?.[0];
      if (!image) return;
      stop();
      const token = generation;
      let url;
      try {
        if (image.size > 16 * 1024 ** 2) throw new Error('Chọn ảnh QR không quá 16 MB.');
        url = URL.createObjectURL(image);
        const source = new Image();
        source.src = url;
        await source.decode();
        if (!dialog.open || token !== generation) return;
        const hit = readQrFrame(source, { maxSide: profile.qrScanDim }) ||
          readQrFrame(source, { maxSide: profile.qrFallbackDim });
        if (!accept(hit)) status.textContent = 'Không tìm thấy mã QR trong ảnh. Hãy thử ảnh rõ hơn.';
      } catch (error) {
        if (dialog.open && token === generation) fail(error);
      } finally {
        if (url) URL.revokeObjectURL(url);
        file.value = '';
      }
    });
  }
  const onHashChange = (event) => { if (event.oldURL !== event.newURL && dialog.open) dialog.close(); };
  dialog.addEventListener('close', () => {
    stop();
    window.removeEventListener('pagehide', stop);
    window.removeEventListener('hashchange', onHashChange);
    dialog.remove();
  }, { once: true });
  window.addEventListener('pagehide', stop);
  window.addEventListener('hashchange', onHashChange);
  document.getElementById('modal-root').append(dialog);
  dialog.showModal();
  if (startCamera) scanButton?.click();
  if (chooseImage && onRead) file.click();
}
