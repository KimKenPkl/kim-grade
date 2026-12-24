/** A4 contact archive: one page per existing JPEG, without re-encoding. */
function jpegSize(data) {
  if (data[0] === 255 && data[1] === 216) {
    for (let i = 2; i + 8 < data.length && data[i] === 255;) {
      while (data[i] === 255) i++;
      const marker = data[i++];
      const size = (data[i] << 8) | data[i + 1];
      if (size < 2 || i + size > data.length || marker === 218) break;
      if ([192, 193, 194].includes(marker) && size >= 8 && data[i + 2] === 8 && data[i + 7] === 3) {
        const w = (data[i + 5] << 8) | data[i + 6];
        const h = (data[i + 3] << 8) | data[i + 4];
        if (w && h) return { w, h };
      }
      i += size;
    }
  }
  throw new Error('Có ảnh phiếu không phải JPEG màu hợp lệ.');
}

export function buildPhotoPdf(photos) {
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let length = 0;
  function append(value) {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  }
  function object(id, ...values) {
    offsets[id] = length;
    append(`${id} 0 obj\n`);
    for (const value of values) append(value);
    append('\nendobj\n');
  }
  append('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${photos.length} /Kids [${photos.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`);
  for (const [index, { data }] of photos.entries()) {
    const { w, h } = jpegSize(data);
    const id = 3 + 3 * index;
    const scale = Math.min(555 / w, 802 / h);
    const matrix = [w * scale, 0, 0, h * scale, (595 - w * scale) / 2, (842 - h * scale) / 2]
      .map((v) => v.toFixed(3)).join(' ');
    const content = `q\n${matrix} cm\n/Im Do\nQ\n`;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${content.length} >>\nstream\n${content}endstream`);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n`, data, '\nendstream');
  }
  const xref = length;
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) append(`${String(offset).padStart(10, '0')} 00000 n \n`);
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
