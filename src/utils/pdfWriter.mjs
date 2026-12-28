// A minimal PDF writer: a page for each picture, which it fills. Pages are
// written as they arrive, so a long document never holds two at a time.
import { brand } from '../../shared/branding.mjs';

const encoder = new TextEncoder();

// Text in document properties is UTF-16 with a byte order mark.
const pdfText = (value) => `<FEFF${Array.from({ length: value.length }, (_, index) => value.charCodeAt(index).toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
const pdfDate = (date) => `(D:${date.toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z)`;
const n = (value) => String(Math.round(value * 1000) / 1000);

/**
 * addPage() takes the page size in points (1/72 inch) and a JPEG that fills it:
 * { width, height, data }, with data a Blob or Uint8Array. finish() returns the
 * parts of the file, for a Blob.
 */
export function createPdf({ title = '', date = new Date() } = {}) {
  const parts = [];
  const offsets = [];
  let length = 0;
  const write = (data) => {
    const part = typeof data === 'string' ? encoder.encode(data) : data;
    parts.push(part);
    length += part.size ?? part.byteLength;
  };
  const object = (id, dictionary, stream) => {
    offsets[id] = length;
    write(`${id} 0 obj\n${dictionary}\n`);
    if (stream) { write('stream\n'); write(stream); write('\nendstream\n'); }
    write('endobj\n');
  };
  // 1 is the catalog, 2 the page tree and 3 the properties; pages follow.
  const pages = [];
  // The second line tells transfer programs that the file is binary.
  write('%PDF-1.5\n');
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  return {
    addPage({ width, height, jpeg }) {
      const id = 4 + pages.length * 3;
      pages.push(id);
      const content = encoder.encode(`q ${n(width)} 0 0 ${n(height)} 0 0 cm /Map Do Q`);
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(width)} ${n(height)}] /Resources << /XObject << /Map ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
      object(id + 1, `<< /Length ${content.length} >>`, content);
      object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`
        + ` /Length ${jpeg.data.size ?? jpeg.data.byteLength} >>`, jpeg.data);
    },
    finish() {
      object(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /DisplayDocTitle true >> >>');
      object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((id) => `${id} 0 R`).join(' ')}] >>`);
      object(3, `<< /Title ${pdfText(title)} /Producer ${pdfText(brand.name)} /CreationDate ${pdfDate(date)} >>`);
      const start = length;
      write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`);
      write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${start}\n%%EOF\n`);
      return parts;
    }
  };
}
