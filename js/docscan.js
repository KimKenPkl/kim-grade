/**
 * Nhận diện 4 góc tờ phiếu trên ảnh chụp và chỉnh phối cảnh (như CamScanner).
 * Thuần JavaScript, không thư viện ngoài.
 *
 * Ý tưởng:
 *  1. Thu nhỏ ảnh để tìm nhanh tờ giấy sáng nhất trên nền (ngưỡng Otsu).
 *  2. Lấy thành phần liên thông lớn nhất → bao lồi → rút gọn còn 4 đỉnh.
 *  3. Kiểm tra 4 góc có hợp lệ (diện tích, góc, tỉ lệ) rồi mới nhận.
 *  4. warpQuad: phép biến đổi phối cảnh đưa tờ giấy về hình chữ nhật.
 */
import { downscale, toGray, otsu, solveHomography, mapPoint } from './omr.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function areaOf(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Bao lồi Andrew monotone chain. */
function convexHull(points) {
  const pts = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i -= 1) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Rút gọn đa giác lồi còn 4 đỉnh: bỏ dần đỉnh mất diện tích ít nhất. */
function reduceToQuad(hull) {
  const poly = hull.slice();
  if (poly.length < 4) return null;
  while (poly.length > 4) {
    let bestIdx = -1;
    let bestLoss = Infinity;
    const n = poly.length;
    for (let i = 0; i < n; i += 1) {
      const prev = poly[(i - 1 + n) % n];
      const cur = poly[i];
      const next = poly[(i + 1) % n];
      const loss = Math.abs((cur.x - prev.x) * (next.y - prev.y) - (cur.y - prev.y) * (next.x - prev.x)) / 2;
      if (loss < bestLoss) {
        bestLoss = loss;
        bestIdx = i;
      }
    }
    poly.splice(bestIdx, 1);
  }
  return poly;
}

const angleAt = (a, b, c) => {
  // góc tại b giữa b→a và b→c
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const den = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (!den) return 0;
  const cs = clamp((v1x * v2x + v1y * v2y) / den, -1, 1);
  return (Math.acos(cs) * 180) / Math.PI;
};

function orderCorners(quad) {
  const cx = quad.reduce((s, p) => s + p.x, 0) / quad.length;
  const cy = quad.reduce((s, p) => s + p.y, 0) / quad.length;
  const ordered = quad.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  let best = Infinity;
  for (let i = 0; i < ordered.length; i += 1) {
    const score = ordered[i].x + ordered[i].y;
    if (score < best) {
      best = score;
      start = i;
    }
  }
  return [...ordered.slice(start), ...ordered.slice(0, start)];
}

function validQuad(quad, w, h) {
  if (!quad || quad.length !== 4) return false;
  const area = areaOf(quad);
  const imgArea = w * h;
  if (area < imgArea * 0.12 || area > imgArea * 0.985) return false;
  for (let i = 0; i < 4; i += 1) {
    const a = quad[(i - 1 + 4) % 4];
    const b = quad[i];
    const c = quad[(i + 1) % 4];
    const ang = angleAt(a, b, c);
    if (ang < 42 || ang > 138) return false;
    if (dist(a, b) < Math.min(w, h) * 0.15) return false;
  }
  const top = dist(quad[0], quad[1]);
  const bottom = dist(quad[3], quad[2]);
  const left = dist(quad[0], quad[3]);
  const right = dist(quad[1], quad[2]);
  const ratio = Math.max(top, bottom) / Math.max(1, Math.min(top, bottom));
  if (ratio > 1.5) return false;
  const ratio2 = Math.max(left, right) / Math.max(1, Math.min(left, right));
  if (ratio2 > 1.5) return false;
  const aspect = (top + bottom) / Math.max(1, left + right);
  if (aspect < 0.35 || aspect > 2.9) return false;
  return true;
}

/** Thành phần liên thông lớn nhất trên mặt nạ nhị phân (4 hướng). */
function largestComponents(mask, w, h, limit = 3) {
  const label = new Int32Array(w * h).fill(-1);
  const comps = [];
  const stack = new Int32Array(w * h);
  for (let s = 0; s < mask.length; s += 1) {
    if (!mask[s] || label[s] >= 0) continue;
    const id = comps.length;
    let size = 0;
    let top = 0;
    stack[top++] = s;
    label[s] = id;
    const pixels = [];
    while (top) {
      const p = stack[--top];
      size += 1;
      pixels.push(p);
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && mask[p - 1] && label[p - 1] < 0) { label[p - 1] = id; stack[top++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && label[p + 1] < 0) { label[p + 1] = id; stack[top++] = p + 1; }
      if (y > 0 && mask[p - w] && label[p - w] < 0) { label[p - w] = id; stack[top++] = p - w; }
      if (y < h - 1 && mask[p + w] && label[p + w] < 0) { label[p + w] = id; stack[top++] = p + w; }
    }
    comps.push({ size, pixels });
  }
  comps.sort((a, b) => b.size - a.size);
  return comps.slice(0, limit);
}

function quadFromMask(mask, w, h) {
  const comps = largestComponents(mask, w, h, 3);
  for (const comp of comps) {
    if (comp.size < w * h * 0.1) continue;
    if (comp.size > w * h * 0.985) continue;
    const pts = comp.pixels.map((p) => ({ x: p % w, y: (p - (p % w)) / w }));
    const hull = convexHull(pts);
    if (hull.length < 4) continue;
    const quad = reduceToQuad(hull);
    if (!quad) continue;
    const ordered = orderCorners(quad);
    if (!validQuad(ordered, w, h)) continue;
    if (areaOf(ordered) < areaOf(hull) * 0.8) continue;
    return ordered;
  }
  return null;
}

/** Độ tương phản trung bình dọc chu vi tứ giác: mép giấy thật có cạnh sáng/tối rõ. */
function edgeContrast(quad, blurred, w, h) {
  const at = (x, y) => blurred[Math.round(clamp(y, 0, h - 1)) * w + Math.round(clamp(x, 0, w - 1))];
  let sum = 0;
  let n = 0;
  for (let e = 0; e < 4; e += 1) {
    const a = quad[e];
    const b = quad[(e + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * 3;
    const ny = (dx / len) * 3;
    for (let k = 1; k < 20; k += 1) {
      const t = k / 20;
      const px = a.x + dx * t;
      const py = a.y + dy * t;
      sum += Math.abs(at(px + nx, py + ny) - at(px - nx, py - ny));
      n += 1;
    }
  }
  return n ? sum / n : 0;
}

/**
 * Tìm 4 góc tờ phiếu trên ảnh (toạ độ pixel của ảnh gốc), thứ tự TL, TR, BR, BL.
 * Trả về null nếu không chắc chắn (ảnh đã cắt sát phiếu hoặc nền rối).
 * @param {{data:Uint8ClampedArray|Uint8Array,width:number,height:number}} imageData
 * @param {{maxSide?:number}} opts
 */
export function detectPaperQuad(imageData, opts = {}) {
  const { width: ow, height: oh } = imageData;
  if (!ow || !oh || ow * oh < 4000) return null;
  const maxSide = opts.maxSide ?? 360;
  const scaleDown = Math.min(1, maxSide / Math.max(ow, oh));
  const small = scaleDown < 1
    ? downscale(imageData, Math.max(16, Math.round(ow * scaleDown)))
    : imageData;
  const { width: w, height: h } = small;
  const gray = toGray(small.data, w, h);

  // Làm mịn nhẹ 3x3 để bỏ nhiễu ảnh điện thoại.
  const blurred = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          sum += gray[yy * w + xx];
          n += 1;
        }
      }
      blurred[y * w + x] = sum / n;
    }
  }

  // Thử nhiều ngưỡng quanh Otsu: ảnh nền lệch sáng một ngưỡng duy nhất dễ mất mép giấy.
  const t = otsu(blurred);
  const candidates = [];
  const seen = new Set();
  const pushCand = (q) => {
    if (!q) return;
    const key = q.map((p) => `${Math.round(p.x / 8)},${Math.round(p.y / 8)}`).join(';');
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(q);
  };
  for (const tk of [t, t + 15, t - 15, t + 30, t - 30]) {
    const tt = clamp(tk, 5, 250);
    const bright = new Uint8Array(w * h);
    const dark = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i += 1) {
      const v = blurred[i] > tt;
      bright[i] = v ? 1 : 0;
      dark[i] = v ? 0 : 1;
    }
    pushCand(quadFromMask(bright, w, h));
    pushCand(quadFromMask(dark, w, h));
  }
  if (!candidates.length) return null;

  // Chấm ứng viên theo độ tương phản cạnh (mép giấy thật) cộng diện tích,
  // thay vì chỉ lấy tứ giác to nhất dễ nhận nhầm mặt bàn/vật sáng nền.
  const imgArea = w * h;
  const candScore = (q) => edgeContrast(q, blurred, w, h) * (0.5 + areaOf(q) / imgArea);
  candidates.sort((a, b) => candScore(b) - candScore(a));
  const quad = candidates[0];
  const sx = ow / w;
  const sy = oh / h;
  return quad.map((p) => ({
    x: Math.round(clamp(p.x * sx, 0, ow - 1)),
    y: Math.round(clamp(p.y * sy, 0, oh - 1)),
  }));
}

function sampleBilinear(data, w, h, x, y, out, o) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const cx0 = clamp(x0, 0, w - 1);
  const cy0 = clamp(y0, 0, h - 1);
  const cx1 = clamp(x0 + 1, 0, w - 1);
  const cy1 = clamp(y0 + 1, 0, h - 1);
  const i00 = (cy0 * w + cx0) * 4;
  const i10 = (cy0 * w + cx1) * 4;
  const i01 = (cy1 * w + cx0) * 4;
  const i11 = (cy1 * w + cx1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  out[o] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
  out[o + 1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
  out[o + 2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
  out[o + 3] = 255;
}

/**
 * Biến đổi phối cảnh: cắt tờ phiếu theo 4 góc và làm thẳng thành hình chữ nhật.
 * @param {{data:Uint8ClampedArray|Uint8Array,width:number,height:number}} imageData
 * @param {Array<{x:number,y:number}>} quad TL, TR, BR, BL (toạ độ của imageData)
 * @param {{maxWidth?:number}} opts
 * @returns {{data:Uint8ClampedArray,width:number,height:number}}
 */
export function warpQuad(imageData, quad, opts = {}) {
  if (!quad || quad.length !== 4) throw new Error('Cần đúng 4 góc phiếu.');
  const { width: sw, height: sh, data: src } = imageData;
  const [tl, tr, br, bl] = quad;
  let W = Math.max(1, Math.round((dist(tl, tr) + dist(bl, br)) / 2));
  let H = Math.max(1, Math.round((dist(tl, bl) + dist(tr, br)) / 2));
  const maxWidth = opts.maxWidth ?? 1100;
  if (W > maxWidth) {
    const k = maxWidth / W;
    W = Math.max(1, Math.round(W * k));
    H = Math.max(1, Math.round(H * k));
  }
  const out = new Uint8ClampedArray(W * H * 4);
  const Hm = solveHomography(
    [[0, 0], [W, 0], [W, H], [0, H]],
    [[tl.x, tl.y], [tr.x, tr.y], [br.x, br.y], [bl.x, bl.y]]
  );
  for (let y = 0; y < H; y += 1) {
    const row = y * W;
    for (let x = 0; x < W; x += 1) {
      const p = mapPoint(Hm, x, y);
      sampleBilinear(src, sw, sh, clamp(p.x, 0, sw - 1), clamp(p.y, 0, sh - 1), out, (row + x) * 4);
    }
  }
  return { data: out, width: W, height: H };
}
