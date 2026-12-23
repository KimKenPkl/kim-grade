/**
 * Sinh ảnh phiếu tổng hợp để test bộ đọc OMR mà không cần máy scan.
 * Cùng layout với phiếu in thật.
 */

import { buildSheet, PAGE } from './layout.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function filledSet(kind, sheet, marks) {
  const set = new Set();
  const put = (section, q, slot, char) => set.add(`${section}|${q}|${slot}|${char}`);

  if (marks.sbd) {
    const digits = String(marks.sbd).replace(/\D/g, '');
    for (let c = 0; c < 8; c += 1) {
      const ch = digits[c];
      if (ch) put('sbd', null, c, ch);
    }
  }
  if (marks.code) {
    const digits = String(marks.code).replace(/\D/g, '');
    for (let c = 0; c < 4; c += 1) {
      const ch = digits[c];
      if (ch) put('code', null, c, ch);
    }
  }
  // part1 nhận "A" hoặc "AC" (tô hai ô cùng câu — dùng để test cảnh báo)
  (marks.part1 || []).forEach((v, q) => {
    String(v || '')
      .toUpperCase()
      .split('')
      .forEach((ch) => {
        if (ch) put('part1', q, 0, ch);
      });
  });
  (marks.part2 || []).forEach((v, q) => {
    String(v || '')
      .split('')
      .forEach((ch, i) => {
        if (ch) put('part2', q, i, ch);
      });
  });
  (marks.part3 || []).forEach((v, q) => {
    const s = String(v ?? '').replace(/\./g, ',');
    const padded = s.padStart(4, ' ').slice(-4);
    padded.split('').forEach((ch, i) => {
      if (ch && ch !== ' ') put('part3', q, i, ch);
    });
  });
  return set;
}

/**
 * @param {'3part'|'120q'} kind
 * @param {object} marks  { sbd, code, part1:[], part2:[], part3:[] }
 * @param {{pxPerMm?:number, rotateDeg?:number, marginPx?:number, on?:boolean,
 *          illum?:{factor?:number,offset?:number,gradX?:number,gradY?:number},
 *          glare?:{cx:number,cy:number,rx:number,ry?:number,strength?:number}}} opts
 *        illum: biến đổi sáng toàn cục + gradient theo mm từ tâm trang (mô phỏng bóng đổ/thiếu sáng);
 *        glare: vệt chói đèn hình ellipse (toạ độ mm) trộn về trắng sau khi đã vẽ ô tô.
 * @returns {{width:number,height:number,data:Uint8ClampedArray}}
 */
export function renderSheetImage(kind, marks = {}, opts = {}) {
  const sheet = buildSheet(kind);
  const pxPerMm = opts.pxPerMm ?? 4;
  const rot = ((opts.rotateDeg ?? 0) * Math.PI) / 180;
  const margin = opts.marginPx ?? 24;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);

  const corners = [
    [0, 0],
    [PAGE.w, 0],
    [PAGE.w, PAGE.h],
    [0, PAGE.h],
  ];
  const tx0 = corners.map(([x, y]) => [
    x * pxPerMm * cos - y * pxPerMm * sin,
    x * pxPerMm * sin + y * pxPerMm * cos,
  ]);
  const minX = Math.min(...tx0.map((p) => p[0]));
  const minY = Math.min(...tx0.map((p) => p[1]));
  const maxX = Math.max(...tx0.map((p) => p[0]));
  const maxY = Math.max(...tx0.map((p) => p[1]));

  const tx = margin - minX;
  const ty = margin - minY;
  const W = Math.ceil(maxX - minX + margin * 2);
  const H = Math.ceil(maxY - minY + margin * 2);

  const data = new Uint8ClampedArray(W * H * 4).fill(255);

  const toPx = (x, y) => [
    x * pxPerMm * cos - y * pxPerMm * sin + tx,
    x * pxPerMm * sin + y * pxPerMm * cos + ty,
  ];
  const toMm = (X, Y) => {
    const dx = X - tx;
    const dy = Y - ty;
    return [(dx * cos + dy * sin) / pxPerMm, (-dx * sin + dy * cos) / pxPerMm];
  };

  function paint(bbox, shade) {
    const pts = [
      [bbox.x0, bbox.y0],
      [bbox.x1, bbox.y0],
      [bbox.x1, bbox.y1],
      [bbox.x0, bbox.y1],
    ].map(([x, y]) => toPx(x, y));
    const x0 = clamp(Math.floor(Math.min(...pts.map((p) => p[0]))) - 2, 0, W - 1);
    const x1 = clamp(Math.ceil(Math.max(...pts.map((p) => p[0]))) + 2, 0, W - 1);
    const y0 = clamp(Math.floor(Math.min(...pts.map((p) => p[1]))) - 2, 0, H - 1);
    const y1 = clamp(Math.ceil(Math.max(...pts.map((p) => p[1]))) + 2, 0, H - 1);

    for (let Y = y0; Y <= y1; Y += 1) {
      for (let X = x0; X <= x1; X += 1) {
        const [mx, my] = toMm(X + 0.5, Y + 0.5);
        const res = shade(mx, my);
        if (!res || res.cover <= 0) continue;
        const cover = clamp(res.cover, 0, 1);
        const value = res.value;
        const i = (Y * W + X) * 4;
        const cur = data[i];
        const out = cur * (1 - cover) + value * cover;
        data[i] = out;
        data[i + 1] = out;
        data[i + 2] = out;
        data[i + 3] = 255;
      }
    }
  }

  // Nền giấy
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255;
    data[i + 1] = 255;
    data[i + 2] = 255;
    data[i + 3] = 255;
  }

  // 4 ô đen định vị
  for (const m of sheet.markers) {
    paint({ x0: m.x0, y0: m.y0, x1: m.x0 + m.size, y1: m.y0 + m.size }, () => ({
      cover: 1,
      value: 18,
    }));
  }

  // Bong bóng
  const filled = filledSet(kind, sheet, marks);
  for (const b of sheet.bubbles) {
    const isFilled = filled.has(`${b.section}|${b.q}|${b.slot}|${b.char}`);
    const r = b.r;
    paint({ x0: b.x - r - 0.6, y0: b.y - r - 0.6, x1: b.x + r + 0.6, y1: b.y + r + 0.6 }, (x, y) => {
      const d = Math.hypot(x - b.x, y - b.y);
      if (isFilled) {
        const cover = clamp((r - d) / 0.5 + 0.5, 0, 1);
        return cover > 0 ? { cover, value: 30 } : null;
      }
      // Vòng viền mỏng như phiếu in thật
      const ringR = r * 0.92;
      const half = 0.18;
      const cover = clamp((half + 0.14 - Math.abs(d - ringR)) / 0.28, 0, 1);
      return cover > 0 ? { cover, value: 90 } : null;
    });
  }

  // Mô phỏng ánh sáng cho test: gradient sáng (bóng đổ/thiếu sáng) và vệt chói đèn.
  if (opts.illum || opts.glare) {
    const illum = opts.illum || {};
    const glare = opts.glare || null;
    const factor = illum.factor ?? 1;
    const offset = illum.offset ?? 0;
    const gradX = illum.gradX ?? 0;
    const gradY = illum.gradY ?? 0;
    for (let Y = 0; Y < H; Y += 1) {
      for (let X = 0; X < W; X += 1) {
        const [mx, my] = toMm(X + 0.5, Y + 0.5);
        const i = (Y * W + X) * 4;
        let v = data[i];
        if (opts.illum) v = v * factor + offset + gradX * (mx - PAGE.w / 2) + gradY * (my - PAGE.h / 2);
        if (glare) {
          const ex = (mx - glare.cx) / (glare.rx || 1);
          const ey = (my - glare.cy) / (glare.ry || glare.rx || 1);
          const d2 = ex * ex + ey * ey;
          if (d2 < 1) {
            const s = (glare.strength ?? 1) * (1 - d2) * (1 - d2);
            v = v * (1 - s) + 255 * s;
          }
        }
        v = clamp(v, 0, 255);
        data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
      }
    }
  }

  return { width: W, height: H, data };
}
