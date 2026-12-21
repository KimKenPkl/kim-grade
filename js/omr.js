/**
 * Đọc phiếu trả lời bằng JavaScript thuần (không OpenCV, không CDN).
 *
 * Quy trình:
 *  1. Thu nhỏ ảnh về chiều rộng tối đa ~1100 px (đủ chính xác cho bong bóng 4 mm).
 *  2. Nhị phân hoá Otsu, tìm thành phần liên thông, lọc 4 ô đen định vị ở 4 góc.
 *  3. Tính phép biến đổi phối cảnh (homography) từ toạ độ mm của phiếu sang toạ độ ảnh.
 *  4. Với mỗi bong bóng: so độ đậm tâm với nền quanh nó → tô hay chưa tô.
 *  5. Gom theo nhóm (câu/ý/cột) và đánh dấu ô mờ, tô hai ô.
 */

import { BUBBLE, PAGE } from './layout.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Chuyển RGBA → mảng xám Float32. */
export function toGray(data, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i += 1, j += 4) {
    g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }
  return g;
}

/** Thu nhỏ bằng trung bình vùng (giảm nhiễu, giữ cạnh mềm). */
export function downscale(imageData, maxWidth) {
  const { width: w, height: h, data } = imageData;
  if (w <= maxWidth) return imageData;
  const scale = maxWidth / w;
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const out = new Uint8ClampedArray(nw * nh * 4);
  const xr = w / nw;
  const yr = h / nh;

  for (let y = 0; y < nh; y += 1) {
    const y0 = Math.floor(y * yr);
    const y1 = Math.min(h, Math.ceil((y + 1) * yr));
    for (let x = 0; x < nw; x += 1) {
      const x0 = Math.floor(x * xr);
      const x1 = Math.min(w, Math.ceil((x + 1) * xr));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * w + xx) * 4;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          n += 1;
        }
      }
      const o = (y * nw + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { width: nw, height: nh, data: out };
}

/**
 * Thu nhỏ ảnh và chuyển xám trong CÙNG một lượt.
 *
 * Tối ưu:
 *  - Bản cũ: thu nhỏ 4 kênh rồi quét lại toàn ảnh để tính xám = 2 lượt, gấp ~3 lần khối lượng.
 *  - Ở đây biên của từng ô được tính một lần cho mỗi cột/hàng (không Math.floor/ceil mỗi pixel).
 *  - Ảnh gần như không thu nhỏ (1 điểm nguồn/ô) đi đường tắt, không vào vòng trung bình.
 *  - Ghi thẳng Uint8Array: ít bộ nhớ hơn Float32Array 4 lần, đủ chính xác để ngưỡng hoá.
 */
export function downscaleGray(imageData, maxWidth, suppressPrintColor = false) {
  const { width: w, height: h, data } = imageData;
  // Ảnh đã đủ nhỏ: chép thẳng sang xám, không vào vòng lấy mẫu vùng.
  if (w <= maxWidth) {
    const gray = new Uint8Array(w * h);
    let o = 0;
    for (let i = 0; i < w * h; i += 1) {
      const j = i * 4;
      gray[o] = suppressPrintColor ? Math.max(data[j], data[j + 1], data[j + 2]) :
        0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
      o += 1;
    }
    return { width: w, height: h, gray };
  }
  const scale = maxWidth / w;
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const gray = new Uint8Array(nw * nh);

  // Biên cột/hàng: mỗi giá trị chỉ tính một lần.
  const xs = new Int32Array(nw + 1);
  const ys = new Int32Array(nh + 1);
  for (let x = 0; x <= nw; x += 1) xs[x] = Math.min(w, Math.round((x * w) / nw));
  for (let y = 0; y <= nh; y += 1) ys[y] = Math.min(h, Math.round((y * h) / nh));
  for (let x = 0; x < nw; x += 1) if (xs[x + 1] <= xs[x]) xs[x + 1] = Math.min(w, xs[x] + 1);
  for (let y = 0; y < nh; y += 1) if (ys[y + 1] <= ys[y]) ys[y + 1] = Math.min(h, ys[y] + 1);

  for (let y = 0; y < nh; y += 1) {
    const y0 = ys[y];
    const y1 = ys[y + 1];
    const sy = Math.max(1, Math.floor((y1 - y0) / 3));
    const rowOut = y * nw;
    for (let x = 0; x < nw; x += 1) {
      const x0 = xs[x];
      const x1 = xs[x + 1];
      const sx = Math.max(1, Math.floor((x1 - x0) / 3));
      let sum = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy += sy) {
        const row = yy * w;
        for (let xx = x0; xx < x1; xx += sx) {
          const i = (row + xx) * 4;
          sum += suppressPrintColor ? Math.max(data[i], data[i + 1], data[i + 2]) :
            0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          n += 1;
        }
      }
      gray[rowOut + x] = (sum / n) | 0;
    }
  }
  return { width: nw, height: nh, gray };
}

/** Ngưỡng Otsu trên ảnh xám. */
export function otsu(gray) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i += 1) hist[clamp(gray[i] | 0, 0, 255)] += 1;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** Thành phần liên thông 4 hướng trên ảnh nhị phân (1 = mực). */
export function components(binary, w, h) {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const out = [];

  for (let start = 0; start < binary.length; start += 1) {
    if (!binary[start] || seen[start]) continue;
    let sp = 0;
    stack[sp] = start;
    sp += 1;
    seen[start] = 1;

    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;

    while (sp > 0) {
      sp -= 1;
      const p = stack[sp];
      const x = p % w;
      const y = (p - x) / w;

      area += 1;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (x > 0 && binary[p - 1] && !seen[p - 1]) {
        seen[p - 1] = 1;
        stack[sp] = p - 1;
        sp += 1;
      }
      if (x < w - 1 && binary[p + 1] && !seen[p + 1]) {
        seen[p + 1] = 1;
        stack[sp] = p + 1;
        sp += 1;
      }
      if (y > 0 && binary[p - w] && !seen[p - w]) {
        seen[p - w] = 1;
        stack[sp] = p - w;
        sp += 1;
      }
      if (y < h - 1 && binary[p + w] && !seen[p + w]) {
        seen[p + w] = 1;
        stack[sp] = p + w;
        sp += 1;
      }
    }

    out.push({
      area,
      cx: sumX / area,
      cy: sumY / area,
      x0: minX,
      y0: minY,
      w: maxX - minX + 1,
      h: maxY - minY + 1,
    });
  }
  return out;
}

/** Chọn 4 ô đen định vị gần 4 góc nhất. */
export function pickMarkers(blobs, w, h, markers = null) {
  const marks = markers || [
    { x: 16, y: 16 },
    { x: PAGE.w - 16, y: 16 },
    { x: PAGE.w - 16, y: PAGE.h - 16 },
    { x: 16, y: PAGE.h - 16 },
  ];
  const total = w * h;
  const candidates = blobs.filter((b) => {
    if (b.area < total * 0.00012 || b.area > total * 0.03) return false;
    if (b.w < 8 || b.h < 8) return false;
    const ratio = b.w / b.h;
    if (ratio < 0.55 || ratio > 1.8) return false;
    return b.area / (b.w * b.h) > 0.5;
  });
  if (candidates.length < 4) return null;

  const used = new Set();
  const out = [];
  const limit = 0.3 * Math.min(w, h);

  for (const m of marks) {
    const ex = (m.x / PAGE.w) * w;
    const ey = (m.y / PAGE.h) * h;
    let best = null;
    let bestD = Infinity;
    for (const b of candidates) {
      if (used.has(b)) continue;
      const d = Math.hypot(b.cx - ex, b.cy - ey);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (!best || bestD > limit) return null;
    used.add(best);
    out.push(best);
  }
  return out;
}

/** Giải hệ 8×8 cho homography từ 4 cặp điểm (mm → px). */
export function solveHomography(src, dst) {
  const A = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }

  for (let c = 0; c < 8; c += 1) {
    let pivot = c;
    for (let r = c + 1; r < 8; r += 1) {
      if (Math.abs(A[r][c]) > Math.abs(A[pivot][c])) pivot = r;
    }
    if (Math.abs(A[pivot][c]) < 1e-12) {
      throw new Error('Bốn điểm định vị không tạo được phép biến đổi hợp lệ');
    }
    [A[c], A[pivot]] = [A[pivot], A[c]];
    const d = A[c][c];
    for (let k = c; k <= 8; k += 1) A[c][k] /= d;
    for (let r = 0; r < 8; r += 1) {
      if (r === c) continue;
      const f = A[r][c];
      if (!f) continue;
      for (let k = c; k <= 8; k += 1) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((row) => row[8]);
}

export function mapPoint(H, x, y) {
  const den = H[6] * x + H[7] * y + 1;
  return {
    x: (H[0] * x + H[1] * y + H[2]) / den,
    y: (H[3] * x + H[4] * y + H[5]) / den,
  };
}

function bilinear(gray, w, h, x, y) {
  if (!(x >= 0 && y >= 0 && x <= w - 1 && y <= h - 1)) return 255;
  const x0 = x | 0;
  const y0 = y | 0;
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const a = gray[y0 * w + x0];
  const b = gray[y0 * w + x1];
  const c = gray[y1 * w + x0];
  const d = gray[y1 * w + x1];
  return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy;
}

/**
 * Mẫu lấy điểm cho một bong bóng, tính MỘT LẦN cho cả phiếu.
 * Bản cũ duyệt lại vòng tròn cho từng bong bóng và tính dx²+dy² mỗi điểm.
 */
const SAMPLES = (() => {
  const inner = [];
  const bg = [];
  const step = 0.42;
  const innerR2 = BUBBLE.inner * BUBBLE.inner;
  const bgMin2 = BUBBLE.bgMin * BUBBLE.bgMin;
  const bgMax2 = BUBBLE.bgMax * BUBBLE.bgMax;
  for (let dy = -BUBBLE.bgMax; dy <= BUBBLE.bgMax; dy += step) {
    for (let dx = -BUBBLE.bgMax; dx <= BUBBLE.bgMax; dx += step) {
      const d2 = dx * dx + dy * dy;
      if (d2 <= innerR2) inner.push(dx, dy);
      else if (d2 >= bgMin2 && d2 <= bgMax2) bg.push(dx, dy);
    }
  }
  return { inner: Float64Array.from(inner), bg: Float64Array.from(bg) };
})();

/**
 * Điểm đậm của một bong bóng: nền quanh ô trừ tâm ô.
 *
 * Tối ưu so với bản cũ:
 *  - Mẫu điểm đã tính sẵn (không lặp dx/dy mỗi bong bóng).
 *  - Dùng xấp xỉ affine tại tâm bong bóng thay vì gọi mapPoint cho từng mẫu:
 *    với sai lệch dưới 3 mm, sai số bậc hai không đáng kể, đổi lại bớt 2 phép chia mỗi mẫu.
 *  - Lấy mẫu điểm ảnh gần nhất thay vì nội suy song tuyến (4 lần đọc bộ nhớ → 1).
 */
export function bubbleScore(gray, w, h, H, bubble) {
  const den = H[6] * bubble.x + H[7] * bubble.y + 1;
  if (!den) return { score: 0, inner: 255, bg: 255 };
  const nx = H[0] * bubble.x + H[1] * bubble.y + H[2];
  const ny = H[3] * bubble.x + H[4] * bubble.y + H[5];
  const cx = nx / den;
  const cy = ny / den;

  // Đạo hàm riêng của phép chiếu tại tâm: dùng cho mọi mẫu quanh bong bóng.
  const d2 = den * den;
  const ax = (H[0] * den - nx * H[6]) / d2;
  const ay = (H[1] * den - nx * H[7]) / d2;
  const bx = (H[3] * den - ny * H[6]) / d2;
  const by = (H[4] * den - ny * H[7]) / d2;

  const scale = bubble.sampleScale ?? 1;
  const sample = (dx, dy) => {
    const x = (cx + scale * (ax * dx + ay * dy)) | 0;
    const y = (cy + scale * (bx * dx + by * dy)) | 0;
    if (x < 0 || y < 0 || x >= w || y >= h) return 255;
    return gray[y * w + x];
  };

  const innerOffsets = SAMPLES.inner;
  const bgOffsets = SAMPLES.bg;
  let innerSum = 0;
  for (let i = 0; i < innerOffsets.length; i += 2) innerSum += sample(innerOffsets[i], innerOffsets[i + 1]);
  let bgSum = 0;
  for (let i = 0; i < bgOffsets.length; i += 2) bgSum += sample(bgOffsets[i], bgOffsets[i + 1]);

  const innerN = innerOffsets.length / 2;
  const bgN = bgOffsets.length / 2;
  const inner = innerN ? innerSum / innerN : 255;
  const bg = bgN ? bgSum / bgN : 255;
  return { score: bg - inner, inner, bg };
}

/** Ảnh tích luỹ (summed-area table): mỗi truy vấn hình chữ nhật chỉ còn 4 phép đọc. */
function integralInto(bin, w, h, sum) {
  const stride = w + 1;
  sum.fill(0);
  for (let y = 0; y < h; y += 1) {
    let rowSum = 0;
    const ro = y * w;
    const so = (y + 1) * stride;
    const po = y * stride;
    for (let x = 0; x < w; x += 1) {
      rowSum += bin[ro + x];
      sum[so + x + 1] = sum[po + x + 1] + rowSum;
    }
  }
}

function boxFill(sum, w, x0, y0, x1, y1) {
  const stride = w + 1;
  const a = sum[y0 * stride + x0];
  const b = sum[y0 * stride + x1];
  const c = sum[y1 * stride + x0];
  const d = sum[y1 * stride + x1];
  return (d - b - c + a) / ((x1 - x0) * (y1 - y0));
}

/** Tâm khối mực quanh một điểm; lặp 2 lần để về dưới điểm ảnh. */
function refineCenter(bin, w, h, cx, cy, size) {
  let x = cx;
  let y = cy;
  const half = Math.max(3, Math.round(size / 2));
  for (let pass = 0; pass < 2; pass += 1) {
    const x0 = Math.max(0, Math.round(x) - half);
    const x1 = Math.min(w - 1, Math.round(x) + half);
    const y0 = Math.max(0, Math.round(y) - half);
    const y1 = Math.min(h - 1, Math.round(y) + half);
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let yy = y0; yy <= y1; yy += 1) {
      const ro = yy * w;
      for (let xx = x0; xx <= x1; xx += 1) {
        if (bin[ro + xx]) {
          sx += xx;
          sy += yy;
          n += 1;
        }
      }
    }
    if (!n) return null;
    x = sx / n;
    y = sy / n;
  }
  return { x, y };
}

/**
 * Tìm 4 ô định vị mà KHÔNG gán nhãn toàn bộ ảnh.
 * Chỉ chấm mật độ ô vuông trong vùng quanh 4 góc dự kiến, nhờ ảnh tích luỹ.
 * Nhanh hơn nhiều so với quét thành phần liên thông cả trang; nếu ảnh khó thì
 * decodeSheet quay lại cách cũ.
 */
function findMarkersFast(bin, w, h, marks, sum) {
  integralInto(bin, w, h, sum);
  const limit = 0.32 * Math.min(w, h);
  const out = [];

  for (const m of marks) {
    const ex = (m.x / PAGE.w) * w;
    const ey = (m.y / PAGE.h) * h;
    const size = Math.max(6, Math.round((m.size / PAGE.w) * w * 0.9));
    const half = Math.max(3, size >> 1);
    const stride = Math.max(2, Math.round(size / 5));
    const rx0 = Math.max(0, Math.floor(ex - limit));
    const rx1 = Math.min(w - 1, Math.ceil(ex + limit));
    const ry0 = Math.max(0, Math.floor(ey - limit));
    const ry1 = Math.min(h - 1, Math.ceil(ey + limit));

    let best = null;
    let bestDist = Infinity;
    let fallback = null;
    let fallbackFill = 0;

    for (let y = ry0; y <= ry1; y += stride) {
      for (let x = rx0; x <= rx1; x += stride) {
        const x0 = Math.max(0, x - half);
        const x1 = Math.min(w, x + half + 1);
        const y0 = Math.max(0, y - half);
        const y1 = Math.min(h, y + half + 1);
        if (x1 - x0 < size * 0.7 || y1 - y0 < size * 0.7) continue;
        const fill = boxFill(sum, w, x0, y0, x1, y1);
        if (fill > fallbackFill) {
          fallbackFill = fill;
          fallback = { x, y, fill };
        }
        if (fill < 0.45) continue;
        const dist = Math.hypot(x - ex, y - ey);
        if (dist < bestDist) {
          bestDist = dist;
          best = { x, y, fill };
        }
      }
    }

    const pick = best || (fallback && fallback.fill >= 0.42 ? fallback : null);
    if (!pick) return null;

    const c = refineCenter(bin, w, h, pick.x, pick.y, size * 1.3);
    if (!c) return null;
    out.push({
      cx: c.x,
      cy: c.y,
      x0: Math.round(c.x - size / 2),
      y0: Math.round(c.y - size / 2),
      w: size,
      h: size,
      area: size * size * Math.min(1, pick.fill),
    });
  }

  // 4 tâm phải tạo thành tứ giác đủ lớn — tránh nhận nhầm 4 bong bóng ở một góc.
  const d01 = Math.hypot(out[0].cx - out[1].cx, out[0].cy - out[1].cy);
  const d12 = Math.hypot(out[1].cx - out[2].cx, out[1].cy - out[2].cy);
  if (d01 < 0.35 * w || d12 < 0.35 * h) return null;
  return out;
}

/**
 * Đọc toàn bộ phiếu.
 * @param {{data:Uint8ClampedArray|Uint8Array,width:number,height:number}} imageData
 * @param {ReturnType<import('./layout.js').buildSheet>} sheet
 * @param {{maxWidth?:number, fillThreshold?:number, faintThreshold?:number}} opts
 */
function markersNotFound() {
  const err = new Error(
    'Không tìm thấy đủ 4 ô đen định vị. Chụp lại đủ 4 góc phiếu, nền sáng, không nghiêng quá mức.'
  );
  err.code = 'MARKERS_NOT_FOUND';
  return err;
}

/** Tìm 4 ô định vị trên ảnh xám đã thu nhỏ (thử thêm ngưỡng nếu ảnh sáng/tối). */
function locateMarkers(gray, w, h, sheet, opts = {}) {
  const threshold = otsu(gray);
  const bin = new Uint8Array(w * h);
  const scratch = new Uint32Array((w + 1) * (h + 1));
  const fillBinary = (t) => {
    for (let i = 0; i < gray.length; i += 1) bin[i] = gray[i] < t ? 1 : 0;
  };

  fillBinary(threshold);
  let found = findMarkersFast(bin, w, h, sheet.markers, scratch);

  // Ảnh hơi sáng/tối: thử lại với ngưỡng dịch nhẹ trước khi bỏ cuộc.
  if (!found) {
    for (const delta of [12, -12, 24, -24]) {
      fillBinary(clamp(threshold + delta, 5, 250));
      found = findMarkersFast(bin, w, h, sheet.markers, scratch);
      if (found) break;
    }
  }

  // Ảnh khó (mất góc, tương phản lạ): quay lại cách cũ — gán nhãn toàn bộ ảnh.
  if (!found && !opts.fastOnly) {
    for (const t of [threshold, threshold + 12, threshold - 12, threshold + 24, threshold - 24]) {
      fillBinary(clamp(t, 5, 250));
      found = pickMarkers(components(bin, w, h), w, h, sheet.markers);
      if (found) break;
    }
  }
  return found;
}

/**
 * Chỉ tìm 4 tâm ô định vị (bỏ qua đọc bong bóng) — dùng cho khung ngắm camera.
 * Nhanh hơn decodeSheet vì không chấm điểm từng bong bóng.
 * @returns {Array<{x:number,y:number}>}
 */
export function detectMarkers(imageData, sheet, opts = {}) {
  const maxWidth = opts.maxWidth ?? 1100;
  const { width: w, height: h, gray } = downscaleGray(imageData, maxWidth, sheet.suppressPrintColor);
  const found = locateMarkers(gray, w, h, sheet, { fastOnly: opts.fastOnly ?? true });
  if (!found) throw markersNotFound();
  return found.map((b) => ({ x: b.cx, y: b.cy }));
}

/**
 * Đọc toàn bộ phiếu.
 * @param {{data:Uint8ClampedArray|Uint8Array,width:number,height:number}} imageData
 * @param {ReturnType<import('./layout.js').buildSheet>} sheet
 * @param {{maxWidth?:number, fillThreshold?:number, faintThreshold?:number, fastOnly?:boolean}} opts
 */
export function decodeSheet(imageData, sheet, opts = {}) {
  const maxWidth = opts.maxWidth ?? 1100;
  const { width: w, height: h, gray } = downscaleGray(imageData, maxWidth, sheet.suppressPrintColor);
  const found = locateMarkers(gray, w, h, sheet, { fastOnly: opts.fastOnly });
  if (!found) throw markersNotFound();

  const H = solveHomography(
    sheet.markers.map((m) => [m.x, m.y]),
    found.map((b) => [b.cx, b.cy])
  );

  const fillThreshold = opts.fillThreshold ?? 42;
  const faintThreshold = opts.faintThreshold ?? 24;

  const groups = new Map();
  for (const b of sheet.bubbles) {
    const key = `${b.section}|${b.q ?? ''}|${b.slot ?? ''}`;
    const sc = bubbleScore(gray, w, h, H, b);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ char: b.char, bubble: b, ...sc });
  }

  const decided = new Map();
  const flags = [];
  // Vị trí cảnh báo trên ảnh (toạ độ chuẩn hoá 0..1) để khoanh lên ảnh phiếu.
  const pointOf = (bubble) => {
    const p = mapPoint(H, bubble.x, bubble.y);
    return {
      x: Math.round((p.x / w) * 10000) / 10000,
      y: Math.round((p.y / h) * 10000) / 10000,
    };
  };

  for (const [key, list] of groups) {
    list.sort((a, b) => b.score - a.score);
    const top = list[0];
    const second = list[1];
    let char = '';
    let state = 'blank';
    // The official monochrome form prints tiny digits inside identifier
    // bubbles. They can darken the center, but not as much as a filled oval.
    const printedDigit = sheet.kind === 'bgd-2025' && /^(sbd|code)\|/.test(key);
    const markedAt = printedDigit ? Math.max(75, fillThreshold) : fillThreshold;
    const faintAt = printedDigit ? Math.max(62, faintThreshold) : faintThreshold;

    if (top.score >= markedAt) {
      char = top.char;
      state = 'marked';
      if (second && second.score >= markedAt * 0.9 && second.score >= top.score * 0.75) {
         state = 'ambiguous';
         const others = list.slice(1).filter((mark) => mark.score >= markedAt * 0.9 && mark.score >= top.score * 0.75);
         if (top.bubble.section === 'part1') char = [top.char, ...others.map((mark) => mark.char)].sort().join('');
         flags.push({ key, type: 'double', chosen: top.char,
           other: top.bubble.section === 'part1' ? others.map((mark) => mark.char).join('/') : second.char,
           ...pointOf(top.bubble) });
      }
    } else if (top.score >= faintAt) {
      char = top.char;
      state = 'faint';
      flags.push({ key, type: 'faint', chosen: top.char, score: Math.round(top.score), ...pointOf(top.bubble) });
    }

    decided.set(key, { char, state, score: top.score });
  }

  const out = {
    sbd: '',
    code: '',
    answers: { part1: [], part2: [], part3: [] },
    flags,
    confidence: 0,
    markers: found.map((b) => ({ x: b.cx, y: b.cy })),
  };

  // SBD: các cột 0..7 (đọc theo đúng thứ tự cột)
  const sbdSlots = 8;
  let sbd = '';
  for (let c = 0; c < sbdSlots; c += 1) {
    const d = decided.get(`sbd||${c}`);
    sbd += d?.char ?? '';
  }
  out.sbd = sbd.replace(/\s+/g, '');

  // Số cột mã đề theo mẫu phiếu.
  let code = '';
  const codeSlots = Math.max(0, ...sheet.bubbles.filter((b) => b.section === 'code').map((b) => b.slot + 1));
  for (let c = 0; c < codeSlots; c += 1) {
    const d = decided.get(`code||${c}`);
    code += d?.char ?? '';
  }
  out.code = code.replace(/\s+/g, '');

  // Phần I
  const p1Count = Math.max(0, ...sheet.bubbles.filter((b) => b.section === 'part1').map((b) => b.q + 1));
  for (let q = 0; q < p1Count; q += 1) {
    const d = decided.get(`part1|${q}|0`);
    out.answers.part1.push(d?.char ?? '');
  }

  // Phần II
  const p2 = sheet.bubbles.filter((b) => b.section === 'part2');
  if (p2.length) {
    const p2Count = Math.max(...p2.map((b) => b.q)) + 1;
    const ideas = Math.max(...p2.map((b) => b.slot)) + 1;
    for (let q = 0; q < p2Count; q += 1) {
      const row = [];
      for (let i = 0; i < ideas; i += 1) {
        row.push(decided.get(`part2|${q}|${i}`)?.char ?? '');
      }
      out.answers.part2.push(row);
    }
  }

  // Phần III
  const p3 = sheet.bubbles.filter((b) => b.section === 'part3');
  if (p3.length) {
    const p3Count = Math.max(...p3.map((b) => b.q)) + 1;
    const digits = Math.max(...p3.map((b) => b.slot)) + 1;
    for (let q = 0; q < p3Count; q += 1) {
      let s = '';
      for (let d = 0; d < digits; d += 1) s += decided.get(`part3|${q}|${d}`)?.char ?? ' ';
      out.answers.part3.push(s.replace(/^\s+/, '').replace(/\s+$/, '').replace(/,+$/, ''));
    }
  }

  const total = groups.size || 1;
  out.confidence = Math.max(0, 1 - flags.length / total);
  return out;
}
