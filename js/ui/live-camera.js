import { el, openModal, closeModal } from './common.js';
import { detectMarkers } from '../omr.js';
import { PAGE } from '../layout.js';
import { detectDeviceProfile } from '../device.js';

const CONFIRM_FRAME_MS = 80;

// Map a centered A4 guide over an object-fit: cover video back to sensor pixels.
export function cameraCrop(viewWidth, viewHeight, width, height, margin = 1) {
  const ratio = PAGE.w / PAGE.h;
  const h = Math.min(viewHeight * 0.88, viewWidth * 0.88 / ratio);
  const w = h * ratio;
  const scale = Math.max(viewWidth / width, viewHeight / height);
  const grow = Math.min(margin, viewWidth / w, viewHeight / h);
  const sw = w * grow / scale;
  const sh = h * grow / scale;
  return { w, h, sw, sh, sx: (width - sw) / 2, sy: (height - sh) / 2, grow };
}

export function markersAligned(points, expected, width, height) {
  if (points.length !== 4 || expected.length !== 4 || !(width > 0 && height > 0)) return false;
  const p = points.map(({ x, y }) => ({ x: x / width, y: y / height }));
  if (p.some(({ x, y }) => !(x > 0.015 && x < 0.985 && y > 0.015 && y < 0.985))) return false;
  // Keep the expected corner order, but accept an off-center or tilted sheet.
  // A tiny quadrilateral has too few pixels for reading the bubbles.
  const minW = 0.62 * Math.min(expected[1].x - expected[0].x, expected[2].x - expected[3].x) / PAGE.w;
  const minH = 0.62 * Math.min(expected[3].y - expected[0].y, expected[2].y - expected[1].y) / PAGE.h;
  if (p[1].x - p[0].x < minW || p[2].x - p[3].x < minW ||
      p[3].y - p[0].y < minH || p[2].y - p[1].y < minH) return false;
  return p.every((a, i) => {
    const b = p[(i + 1) % 4], c = p[(i + 2) % 4];
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0;
  });
}

export function openLiveCamera({ sheet, onCapture, onFallback }) {
  const profile = detectDeviceProfile();
  const video = el('video', { autoplay: true, playsinline: true, muted: true });
  video.muted = true;
  const frame = el('div', { class: 'camera-frame', 'aria-hidden': 'true' },
    ...Array.from({ length: 4 }, () => el('i')));
  const stage = el('div', { class: 'camera-stage' }, video, frame);
  const status = el('p', { class: 'camera-status', role: 'status', text: 'Đang mở camera…' });
  const shutter = el('button', { type: 'button', class: 'btn btn-primary', text: 'Chụp ngay', disabled: true });
  const fallback = el('button', { type: 'button', class: 'btn', text: 'Dùng máy ảnh của điện thoại', onclick: () => {
    closeModal();
    onFallback();
  } });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let stream, timeout, observer;
  let closed = false;
  let capturing = false;
  let previous = null;
  let stable = 0;
  let lastFrameTime = -1;
  let misses = 0;
  let interval = profile.cameraInterval;
  const stop = () => {
    closed = true;
    clearTimeout(timeout);
    observer?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    window.removeEventListener('hashchange', closeModal);
    window.removeEventListener('pagehide', closeModal);
  };
  const dialog = openModal({
    title: 'Quét phiếu',
    className: 'camera-modal',
    body: el('div', {}, stage, status),
    footer: el('div', { class: 'btn-row' }, shutter, fallback),
    onClose: stop,
  });
  dialog.card.querySelector('[aria-label="Đóng"]').focus();
  window.addEventListener('hashchange', closeModal);
  window.addEventListener('pagehide', closeModal);

  function geometry() {
    if (!video.videoWidth || !stage.clientWidth || !stage.clientHeight) return null;
    const crop = cameraCrop(stage.clientWidth, stage.clientHeight, video.videoWidth, video.videoHeight, 1.2);
    frame.style.width = `${crop.w}px`;
    frame.style.height = `${crop.h}px`;
    return crop;
  }

  function draw(crop, limit) {
    const scale = Math.min(1, limit * crop.grow / crop.sh);
    const width = Math.max(1, Math.round(crop.sw * scale));
    const height = Math.max(1, Math.round(crop.sh * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
  }

  function capture(automatic = false) {
    const crop = geometry();
    if (!crop || capturing || closed) return;
    draw(crop, profile.cameraCapture);
    if (automatic) {
      // The saved frame can differ from the low-res preview. Verify its
      // markers before closing the camera, then encode that same canvas.
      if (!hasCaptureLock()) {
        previous = null;
        stable = 0;
        frame.classList.remove('is-locked');
        status.textContent = 'Phiếu vừa lệch hoặc ảnh bị nhòe. Giữ yên để chụp lại.';
        timeout = setTimeout(tick, CONFIRM_FRAME_MS);
        return;
      }
    }
    capturing = true;
    clearTimeout(timeout);
    shutter.disabled = true;
    canvas.toBlob((blob) => {
      if (closed) return;
      if (!blob) {
        capturing = false;
        previous = null;
        stable = 0;
        shutter.disabled = false;
        status.textContent = 'Không tạo được ảnh. Thử chụp lại.';
        tick();
        return;
      }
      closeModal();
      onCapture(new File([blob], `phieu-${Date.now()}.jpg`, { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.94);
  }
  shutter.onclick = () => capture();

  function readFrameMarkers(image, maxWidth, fastOnly = true) {
    try {
      return detectMarkers(image, sheet, { fastOnly, maxWidth });
    } catch {
      return [];
    }
  }

  function hasCaptureLock() {
    const maxWidth = Math.min(canvas.width, profile.scanMaxWidth);
    const scaledHeight = Math.max(1, Math.round(canvas.height * maxWidth / canvas.width));
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return markersAligned(readFrameMarkers(image, maxWidth, false), sheet.markers, maxWidth, scaledHeight);
  }

  function tick() {
    if (closed || capturing) return;
    const crop = geometry();
    if (crop && video.readyState >= 2 && video.currentTime !== lastFrameTime) {
      lastFrameTime = video.currentTime;
      shutter.disabled = false;
      draw(crop, profile.cameraDecodeHeight);
      const started = performance.now();
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let points = readFrameMarkers(image, canvas.width);
      let aligned = markersAligned(points, sheet.markers, canvas.width, canvas.height);
      // Try the photo reader's contrast correction after consecutive misses.
      // Also use it to confirm a lock that required the fallback.
      if (!aligned && (previous || ++misses >= 3)) {
        misses = 0;
        points = readFrameMarkers(image, canvas.width, false);
        aligned = markersAligned(points, sheet.markers, canvas.width, canvas.height);
      }
      if (aligned) misses = 0;
      const spent = performance.now() - started;
      // Máy chậm thực tế: giãn nhịp quét để không chiếm hết CPU; máy đủ nhanh: về nhịp gốc.
      if (spent > profile.slowMs) interval = Math.min(700, Math.round(interval * 1.25));
      else if (spent < profile.slowMs / 3) interval = Math.max(profile.cameraInterval, Math.round(interval * 0.95));
      const still = aligned && previous?.every((p, i) => Math.hypot(points[i].x - p.x, points[i].y - p.y) <= canvas.width * 0.018);
      stable = aligned ? (still ? stable + 1 : 1) : 0;
      previous = aligned ? points : null;
      frame.classList.toggle('is-locked', aligned);
      const message = aligned ? 'Đã nhận phiếu · giữ yên…' : 'Đưa đủ bốn ô đen vào vùng sáng. Không cần canh sát góc.';
      if (status.textContent !== message) status.textContent = message;
      if (stable >= 2) { capture(true); return; }
    }
    // A locked sheet only needs the next distinct frame. Keep the slower,
    // adaptive interval when searching so the camera preview stays responsive.
    timeout = setTimeout(tick, previous ? CONFIRM_FRAME_MS : interval);
  }

  (async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia || !ctx) throw new Error('unsupported');
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: profile.cameraStream.width },
        height: { ideal: profile.cameraStream.height },
      } });
      if (closed) { stream.getTracks().forEach((track) => track.stop()); return; }
      video.srcObject = stream;
      await video.play();
      if (closed) return;
      observer = new ResizeObserver(() => { previous = null; stable = 0; geometry(); });
      observer.observe(stage);
      tick();
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      if (!closed) status.textContent = 'Không mở được camera trực tiếp. Kiểm tra quyền camera hoặc dùng máy ảnh của điện thoại.';
    }
  })();
}
