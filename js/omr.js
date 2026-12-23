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
  if (!den) return { score: 0, inner: 255, bg: 255, darkScore: 0, satRatio: 0 };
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
  const innerVals = [];
  for (let i = 0; i < innerOffsets.length; i += 2) innerVals.push(sample(innerOffsets[i], innerOffsets[i + 1]));
  const bgVals = [];
  for (let i = 0; i < bgOffsets.length; i += 2) bgVals.push(sample(bgOffsets[i], bgOffsets[i + 1]));

  const innerN = innerVals.length;
  const bgN = bgVals.length;
  const innerMean = innerN ? innerVals.reduce((a, b) => a + b, 0) / innerN : 255;
  const bg = bgN ? bgVals.reduce((a, b) => a + b, 0) / bgN : 255;

  // Vệt chói (sheen) nâng trung bình tâm lên làm điểm đậm rớt, nhưng KHÔNG loại pixel
  // cháy (>=248) ra khỏi trung bình: giấy trắng của ô trống cũng >=248, loại chúng sẽ
  // thổi phồng điểm của ô trống nằm cạnh ô đã tô. satRatio/darkScore chỉ dùng cho
  // nhánh cứu hộ ở tầng quyết định (kèm baseline darkUp + cờ glare để soát tay).
  let satCount = 0;
  for (const v of innerVals) if (v >= 248) satCount += 1;
  const satRatio = innerN ? satCount / innerN : 0;
  const sortedInner = innerVals.slice().sort((a, b) => a - b);
  const nDark = Math.max(1, Math.round(sortedInner.length / 4));
  let darkSum = 0;
  for (let i = 0; i < nDark && i < sortedInner.length; i += 1) darkSum += sortedInner[i];
  const darkMean = sortedInner.length ? darkSum / Math.min(nDark, sortedInner.length) : 255;
  const sortedBg = bgVals.slice().sort((a, b) => a - b);
  const bgMedian = sortedBg.length ? sortedBg[Math.floor(sortedBg.length / 2)] : 255;
  const inner = innerMean;
  return { score: bg - inner, inner, bg, darkScore: bgMedian - darkMean, satRatio };
}

/**
 * Số đo phụ của một ô, chỉ dùng để dò chói đèn:
 *  - fill: tâm ô so với giấy; "giấy" là phần sáng của vành quanh ô, nên ô bên cạnh
 *    đã tô không làm lệch số đo như điểm đậm thường;
 *  - dark: phần tư điểm tối nhất trong tâm ô so với giấy (ô chói một phần vẫn còn vệt chì đậm);
 *  - ring: độ rõ của viền in (vùng cháy sáng làm mất luôn viền).
 */
function bubbleDetail(gray, w, h, H, bubble) {
  const scale = bubble.sampleScale ?? 1;
  const at = (dx, dy) => {
    const p = mapPoint(H, bubble.x + dx * scale, bubble.y + dy * scale);
    const x = p.x | 0;
    const y = p.y | 0;
    return x < 0 || y < 0 || x >= w || y >= h ? 255 : gray[y * w + x];
  };
  const inner = [];
  for (let i = 0; i < SAMPLES.inner.length; i += 2) inner.push(at(SAMPLES.inner[i], SAMPLES.inner[i + 1]));
  inner.sort((a, b) => a - b);
  const around = [];
  for (let i = 0; i < SAMPLES.bg.length; i += 2) around.push(at(SAMPLES.bg[i], SAMPLES.bg[i + 1]));
  const paper = quantile(around, 0.7);
  const mean = inner.reduce((a, b) => a + b, 0) / inner.length;
  const n = Math.max(1, Math.round(inner.length / 4));
  let dark = 0;
  for (let i = 0; i < n; i += 1) dark += inner[i];

  // Mỗi hướng lấy điểm tối nhất quanh bán kính viền để chịu được lệch nhẹ.
  // rims: trung bình cả bề dày mép ô. Viền in mỏng nên cho số nhỏ, còn mẩu chì
  // sót ở mép (phần giữa ô đã loá trắng) thì dày nên cho số lớn.
  let ring = 0;
  const rims = [];
  for (let k = 0; k < 16; k += 1) {
    const c = Math.cos((k * Math.PI) / 8);
    const s = Math.sin((k * Math.PI) / 8);
    let low = 255;
    let sum = 0;
    let count = 0;
    for (let r = 1.5; r <= 2.05; r += 0.11) {
      const v = at(r * c, r * s);
      low = Math.min(low, v);
      sum += v;
      count += 1;
    }
    ring += low;
    rims.push(paper - sum / count);
  }
  let rim = 0;
  for (let k = 0; k < 16; k += 1) rim = Math.max(rim, (rims[k] + rims[(k + 1) % 16] + rims[(k + 2) % 16]) / 3);
  return { paper, fill: paper - mean, dark: paper - dark / n, ring: paper - ring / 16, rim };
}

/**
 * Mép bóng đổ cắt qua ô: phần tối trong ô chỉ tối bằng giấy nằm trong bóng ở ngay
 * bên cạnh. Vệt chì thật luôn tối hơn hẳn giấy quanh nó, kể cả khi ô nằm trong bóng.
 * Đòi ít nhất 3/8 vành liền nhau cùng tối để ô bên cạnh đã tô không gây nhầm.
 */
function onShadowEdge(gray, w, h, H, bubble) {
  const scale = bubble.sampleScale ?? 1;
  const at = (dx, dy) => {
    const p = mapPoint(H, bubble.x + dx * scale, bubble.y + dy * scale);
    const x = p.x | 0;
    const y = p.y | 0;
    return x < 0 || y < 0 || x >= w || y >= h ? 255 : gray[y * w + x];
  };
  const inner = [];
  for (let i = 0; i < SAMPLES.inner.length; i += 2) inner.push(at(SAMPLES.inner[i], SAMPLES.inner[i + 1]));
  inner.sort((a, b) => a - b);
  const n = Math.max(1, Math.round(inner.length / 4));
  let dark = 0;
  for (let i = 0; i < n; i += 1) dark += inner[i] / n;

  const sectors = Array.from({ length: 8 }, () => []);
  for (let i = 0; i < SAMPLES.bg.length; i += 2) {
    const dx = SAMPLES.bg[i];
    const dy = SAMPLES.bg[i + 1];
    sectors[Math.floor(((Math.atan2(dy, dx) + Math.PI) / (2 * Math.PI)) * 8) % 8].push(at(dx, dy));
  }
  const shaded = sectors.map((v) => v.length > 0 && quantile(v, 0.5) <= dark * 1.2 + 6);
  if (shaded.every(Boolean)) return false;
  for (let k = 0; k < 8; k += 1) if (shaded[k] && shaded[(k + 1) % 8] && shaded[(k + 2) % 8]) return true;
  return false;
}

const quantile = (values, q) => {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
};

/**
 * Dò các nhóm đọc ra "bỏ trống" nhưng có dấu hiệu bút chì bị chói.
 * So với ô trống cùng ký tự trên chính tờ phiếu, nên chữ in sẵn trong ô
 * và độ sáng riêng của từng ảnh không gây báo nhầm.
 * Ô "tô mờ" cũng được xét: nếu còn vệt chì đậm bên trong thì là chói một phần.
 * @returns {Map<string, {mark:object, sure:boolean}>}
 */
function findGlare(gray, w, h, H, groups, blankKeys, fillThreshold, faintKeys = []) {
  const out = new Map();
  if (!blankKeys.length && !faintKeys.length) return out;
  const byChar = new Map();
  const rings = [];
  for (const list of groups.values()) {
    for (const m of list) {
      Object.assign(m, bubbleDetail(gray, w, h, H, m.bubble));
      const id = `${m.bubble.section}|${m.char}`;
      if (!byChar.has(id)) byChar.set(id, []);
      byChar.get(id).push(m);
      rings.push(m.ring);
    }
  }
  const spread = [];
  for (const marks of byChar.values()) {
    const score0 = quantile(marks.map((m) => m.fill), 0.35);
    const dark0 = quantile(marks.map((m) => m.dark), 0.35);
    const rim0 = quantile(marks.map((m) => m.rim), 0.35);
    for (const m of marks) {
      m.scoreUp = m.fill - score0;
      m.darkUp = m.dark - dark0;
      m.rimUp = m.rim - rim0;
      if ((m.scoreUp >= 9 || m.darkUp >= 9 || m.rimUp >= 25) && (m.shadow || onShadowEdge(gray, w, h, H, m.bubble))) {
        m.scoreUp = 0;
        m.darkUp = 0;
        m.rimUp = 0;
      }
      spread.push(Math.abs(m.scoreUp));
    }
  }
  const noise = quantile(spread, 0.5) * 1.5;
  const ringRef = quantile(rings, 0.5);

  for (const key of faintKeys) {
    const list = groups.get(key);
    const m = list.reduce((a, b) => (b.darkUp > a.darkUp ? b : a));
    const rest = Math.max(0, ...list.filter((x) => x !== m).map((x) => x.darkUp));
    // Tô nhạt thì cả ô nhạt đều; chói thì một phần vẫn đậm hẳn so với trung bình ô.
    if (m.darkUp >= fillThreshold && m.dark >= m.fill * 1.5 && m.darkUp >= rest * 2) out.set(key, { mark: m, sure: true });
  }

  for (const key of blankKeys) {
    const list = groups.get(key).slice().sort((a, b) => b.scoreUp - a.scoreUp);
    const top = list[0];
    const rest = list[1]?.scoreUp ?? 0;
    const darkest = list.reduce((a, b) => (b.darkUp > a.darkUp ? b : a));
    const darkRest = Math.max(0, ...list.filter((m) => m !== darkest).map((m) => m.darkUp));
    const rimmed = list.reduce((a, b) => (b.rimUp > a.rimUp ? b : a));
    const rimRest = Math.max(0, ...list.filter((m) => m !== rimmed).map((m) => m.rimUp));
    if (darkest.darkUp >= fillThreshold && darkest.darkUp >= darkRest * 2) {
      out.set(key, { mark: darkest, sure: true });
    } else if (top.scoreUp >= Math.max(9, noise * 5) && top.scoreUp >= rest * 2.2) {
      out.set(key, { mark: top, sure: false });
    } else if (rimmed.rimUp >= 45 && rimmed.rimUp >= rimRest * 2) {
      out.set(key, { mark: rimmed, sure: false });
    } else if (ringRef >= 20) {
      // Loá gần kín ô đã tô: viền in của đúng một ô mất hẳn trong khi các ô cùng câu còn rõ.
      const byRing = list.slice().sort((x, y) => x.ring - y.ring);
      if (byRing.length > 1 && byRing[1].ring >= ringRef * 0.6 && byRing[0].ring < byRing[1].ring * 0.45) {
        out.set(key, { mark: byRing[0], sure: false, washed: true });
        continue;
      }
      // Viền in cũng biến mất: vùng này cháy sáng, không thể kết luận là bỏ trống.
      const lost = list.find((m) => m.ring < ringRef * 0.25 && m.paper >= 245);
      if (lost) out.set(key, { mark: lost, sure: false, washed: true });
    }
  }
  return out;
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
 * Lan từ một điểm mực và chỉ nhận nếu khối đó đúng là một ô vuông đặc, đứng riêng.
 * Vùng giấy nằm trong bóng tối cũng thành "mực" sau khi nhị phân hoá, nhưng nó lan
 * rộng quá cỡ nên bị loại ở đây thay vì bị nhận nhầm làm mốc.
 */
function squareAt(bin, w, h, px, py, size) {
  const reach = Math.ceil(size * 2.2);
  const wx0 = Math.max(0, Math.round(px) - reach);
  const wy0 = Math.max(0, Math.round(py) - reach);
  const ww = Math.min(w, Math.round(px) + reach + 1) - wx0;
  const wh = Math.min(h, Math.round(py) + reach + 1) - wy0;
  const start = (Math.round(py) - wy0) * ww + (Math.round(px) - wx0);
  if (!bin[Math.round(py) * w + Math.round(px)]) return null;
  const seen = new Uint8Array(ww * wh);
  const stack = [start];
  seen[start] = 1;
  const maxArea = size * size * 3.4;
  let area = 0;
  let sx = 0;
  let sy = 0;
  let x0 = ww;
  let y0 = wh;
  let x1 = 0;
  let y1 = 0;
  while (stack.length) {
    const p = stack.pop();
    const x = p % ww;
    const y = (p - x) / ww;
    area += 1;
    if (area > maxArea) return null;
    sx += x;
    sy += y;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    const row = (wy0 + y) * w + wx0;
    if (x > 0 && !seen[p - 1] && bin[row + x - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
    if (x < ww - 1 && !seen[p + 1] && bin[row + x + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
    if (y > 0 && !seen[p - ww] && bin[row - w + x]) { seen[p - ww] = 1; stack.push(p - ww); }
    if (y < wh - 1 && !seen[p + ww] && bin[row + w + x]) { seen[p + ww] = 1; stack.push(p + ww); }
  }
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (Math.min(bw, bh) < size * 0.5 || Math.max(bw, bh) > size * 1.9) return null;
  if (bw / bh < 0.62 || bw / bh > 1.6 || area / (bw * bh) < 0.62) return null;
  return { cx: wx0 + sx / area, cy: wy0 + sy / area, x0: wx0 + x0, y0: wy0 + y0, w: bw, h: bh, area };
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

    const candidates = [];
    for (let y = ry0; y <= ry1; y += stride) {
      for (let x = rx0; x <= rx1; x += stride) {
        const x0 = Math.max(0, x - half);
        const x1 = Math.min(w, x + half + 1);
        const y0 = Math.max(0, y - half);
        const y1 = Math.min(h, y + half + 1);
        if (x1 - x0 < size * 0.7 || y1 - y0 < size * 0.7) continue;
        if (boxFill(sum, w, x0, y0, x1, y1) < 0.42) continue;
        candidates.push({ x, y, dist: Math.hypot(x - ex, y - ey) });
      }
    }
    candidates.sort((a, b) => a.dist - b.dist);

    let mark = null;
    // Mỗi vùng tối lớn sinh rất nhiều ứng viên; giới hạn để ảnh hỏng không làm chậm camera.
    for (let i = 0; i < candidates.length && i < 160 && !mark; i += 1) {
      const c = refineCenter(bin, w, h, candidates[i].x, candidates[i].y, size * 1.3);
      if (c) mark = squareAt(bin, w, h, c.x, c.y, size);
    }
    if (!mark) return null;
    out.push(mark);
  }

  // 4 tâm phải tạo thành tứ giác đủ lớn — tránh nhận nhầm 4 bong bóng ở một góc.
  const d01 = Math.hypot(out[0].cx - out[1].cx, out[0].cy - out[1].cy);
  const d12 = Math.hypot(out[1].cx - out[2].cx, out[1].cy - out[2].cy);
  if (d01 < 0.35 * w || d12 < 0.35 * h) return null;
  const d23 = Math.hypot(out[2].cx - out[3].cx, out[2].cy - out[3].cy);
  const d30 = Math.hypot(out[3].cx - out[0].cx, out[3].cy - out[0].cy);
  if (Math.min(d01, d23) / Math.max(d01, d23) < 0.6 || Math.min(d12, d30) / Math.max(d12, d30) < 0.6) return null;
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

/**
 * Chuẩn hoá sáng nền cho riêng bước tìm ô định vị: ước lượng độ sáng giấy theo lưới
 * ô ~72px (phân vị 70), nội suy song tuyến lên từng pixel rồi kéo về mức giấy ~232.
 * Chỉ chạy khi tìm marker bằng Otsu toàn cục đã thất bại nên không đổi kết quả ảnh sạch.
 */
function normalizeIllumination(gray, w, h) {
  const cellSize = 72;
  const cols = Math.max(1, Math.ceil(w / cellSize));
  const rows = Math.max(1, Math.ceil(h / cellSize));
  const grid = new Float32Array(cols * rows);
  for (let gy = 0; gy < rows; gy += 1) {
    for (let gx = 0; gx < cols; gx += 1) {
      const vals = [];
      const x0 = gx * cellSize;
      const x1 = Math.min(w, x0 + cellSize);
      const y0 = gy * cellSize;
      const y1 = Math.min(h, y0 + cellSize);
      for (let y = y0; y < y1; y += 2) {
        const row = y * w;
        for (let x = x0; x < x1; x += 2) vals.push(gray[row + x]);
      }
      grid[gy * cols + gx] = quantile(vals, 0.7);
    }
  }
  const sampleGrid = (x, y) => {
    const fx = clamp(x / cellSize - 0.5, 0, cols - 1);
    const fy = clamp(y / cellSize - 0.5, 0, rows - 1);
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const x1 = Math.min(cols - 1, x0 + 1);
    const y1 = Math.min(rows - 1, y0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const a = grid[y0 * cols + x0];
    const b = grid[y0 * cols + x1];
    const c = grid[y1 * cols + x0];
    const d = grid[y1 * cols + x1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const bgEst = Math.max(40, sampleGrid(x, y));
      const gain = clamp(232 / bgEst, 1, 1.7);
      out[y * w + x] = clamp(gray[y * w + x] * gain, 0, 255);
    }
  }
  return out;
}

/** Tìm 4 ô định vị trên ảnh xám đã thu nhỏ (thử thêm ngưỡng nếu ảnh sáng/tối). */
function locateMarkers(gray, w, h, sheet, opts = {}) {
  const threshold = otsu(gray);
  const bin = new Uint8Array(w * h);
  const scratch = new Uint32Array((w + 1) * (h + 1));
  const fillBinary = (t, src = gray) => {
    for (let i = 0; i < src.length; i += 1) bin[i] = src[i] < t ? 1 : 0;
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

  // Ảnh lệch sáng mạnh (bóng đổ chéo trang): chuẩn hoá nền giấy rồi thử nhiều ngưỡng.
  if (!found && !opts.fastOnly) {
    const normalized = normalizeIllumination(gray, w, h);
    const tNorm = otsu(normalized);
    for (const delta of [0, 12, -12, 24, -24, 36, -36]) {
      fillBinary(clamp(tNorm + delta, 5, 250), normalized);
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
    if (sc.score >= faintThreshold && onShadowEdge(gray, w, h, H, b)) {
      sc.score = 0;
      sc.shadow = true;
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ char: b.char, bubble: b, ...sc });
  }

  // Baseline darkScore theo từng ký tự (như findGlare): chữ in sẵn trong ô và vệt bẩn
  // lặp lại trên cả phiếu không được tính nhầm là bút chì bị chói đèn.
  const darkByChar = new Map();
  for (const list of groups.values()) {
    for (const m of list) {
      const id = `${m.bubble.section}|${m.char}`;
      if (!darkByChar.has(id)) darkByChar.set(id, []);
      darkByChar.get(id).push(m.darkScore ?? 0);
    }
  }
  const darkBase = new Map();
  for (const [id, vals] of darkByChar) {
    const sorted = vals.slice().sort((a, b) => a - b);
    darkBase.set(id, sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.35))] ?? 0);
  }
  for (const list of groups.values()) {
    for (const m of list) {
      m.darkUp = (m.darkScore ?? 0) - (darkBase.get(`${m.bubble.section}|${m.char}`) ?? 0);
    }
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
    const printedDigit = (sheet.printedDigits || sheet.kind === 'bgd-2025') && /^(sbd|code)\|/.test(key);
    const markedAt = printedDigit ? Math.max(75, fillThreshold) : fillThreshold;
    const faintAt = printedDigit ? Math.max(62, faintThreshold) : faintThreshold;
    const byDark = list.slice().sort((a, b) => (b.darkUp ?? 0) - (a.darkUp ?? 0));
    const topDark = byDark[0];
    const darkRest = Math.max(0, byDark[1]?.darkUp ?? 0);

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
    } else if (
      !printedDigit && topDark && (topDark.darkScore ?? 0) >= 52 && (topDark.darkUp ?? 0) >= 42
      && (topDark.satRatio ?? 0) <= 0.85 && topDark.darkUp >= darkRest * 1.8
      && !topDark.shadow && !onShadowEdge(gray, w, h, H, topDark.bubble)
    ) {
      // Vệt chói che phần lớn ô đã tô: trung bình tâm rớt điểm nhưng phần tư tối nhất
      // vẫn đậm và áp đảo hẳn các ô còn lại — nhận kèm cờ glare để người chấm soát lại.
      char = topDark.char;
      state = 'glare';
      flags.push({
        key, type: 'glare', chosen: topDark.char,
        score: Math.round(topDark.score), darkScore: Math.round(topDark.darkScore ?? 0),
        ...pointOf(topDark.bubble),
      });
    } else if (
      !printedDigit && top.score >= faintAt && (second?.score ?? 0) < top.score * 0.4
      && top.score * clamp(230 / Math.max(1, top.bg), 1, 2) >= markedAt
    ) {
      // Ảnh thiếu sáng: giấy tối nên chênh lệch tuyệt đối nhỏ dù chì vẫn đậm so với giấy.
      char = top.char;
      state = 'marked';
    } else if (top.score >= faintAt) {
      char = top.char;
      state = 'faint';
      flags.push({ key, type: 'faint', chosen: top.char, score: Math.round(top.score), ...pointOf(top.bubble) });
    }

    decided.set(key, { char, state, score: top.score });
  }

  // Ô chói còn vệt chì đậm: lấy đáp án đó kèm cảnh báo. Chỉ còn dấu vết yếu:
  // giữ trống và báo để người chấm nhìn ảnh, không tự đoán.
  // Chữ số in sẵn trên phiếu Bộ có thể giống vệt chì trong ảnh đen trắng.
  // Giữ quy tắc đọc riêng cho SBD/mã đề, không suy ký tự từ nhánh cứu chói.
  const blankKeys = [...decided].filter(([key, d]) => d.state === 'blank'
    && !((sheet.printedDigits || sheet.kind === 'bgd-2025') && /^(sbd|code)\|/.test(key))).map(([key]) => key);
  const faintKeys = [...decided].filter(([key, d]) => d.state === 'faint'
    && !((sheet.printedDigits || sheet.kind === 'bgd-2025') && /^(sbd|code)\|/.test(key))).map(([key]) => key);
  for (const [key, g] of findGlare(gray, w, h, H, groups, blankKeys, fillThreshold, faintKeys)) {
    const old = flags.findIndex((f) => f.key === key && f.type === 'faint');
    if (old >= 0) flags.splice(old, 1);
    if (g.sure) decided.set(key, { char: g.mark.char, state: 'glare', score: g.mark.score });
    flags.push({ key, type: 'glare', chosen: g.washed ? '' : g.mark.char, ...pointOf(g.mark.bubble) });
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
