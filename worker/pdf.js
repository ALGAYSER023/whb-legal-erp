/**
 * بناء ملف PDF من صور JPEG — بلا مكتبات خارجية.
 *
 * يُستخدم لدمج صور المحاضر الملتقطة من الجوال (حزمة .whbsync) في محضر PDF
 * واحد يُحفظ في ملف القضية. كل صورة صفحة A4 مستقلة تُقاس أبعادها من ترويسة
 * JPEG (SOF) وتُثبَّت داخل هوامش الصفحة مع الحفاظ على النسبة.
 *
 * القيود: JPEG فقط (DCTDecode) — وهو ما تُنتجه كاميرا الجوال بعد الضغط في المتصفح.
 */

const PAGE_W = 595.28; // A4 بالنقاط
const PAGE_H = 841.89;

function ascii(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

function concat(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** أبعاد صورة JPEG من علامة SOF — يعيد null إن لم تكن الصورة JPEG صالحة */
export function jpegSize(bytes) {
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break;
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) return null;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = (bytes[i + 5] << 8) | bytes[i + 6];
      const width = (bytes[i + 7] << 8) | bytes[i + 8];
      if (!width || !height) return null;
      return { width, height };
    }
    i += 2 + length;
  }
  return null;
}

/** يبني PDF من مصفوفة صور JPEG (Uint8Array) ويعيد البايتات */
export function buildPdfFromJpegs(jpegs, { margin = 20, title = 'محضر جلسة' } = {}) {
  const pages = [];
  for (const jpeg of jpegs) {
    const size = jpegSize(jpeg);
    if (!size) continue; // نتجاهل أي صورة ليست JPEG صالحة بدل إفساد الملف كله
    pages.push({ jpeg, ...size });
  }
  if (!pages.length) return null;

  const objects = [];
  const addObject = (parts) => {
    objects.push(parts);
    return objects.length; // رقم الكائن يبدأ من 1
  };

  const catalogNo = addObject([]); // 1
  const pagesNo = addObject([]); // 2

  const pageNumbers = [];
  for (const page of pages) {
    const contentNo = addObject([]);
    const imageNo = addObject([]);
    const pageNo = addObject([]);
    pageNumbers.push(pageNo);

    const maxW = PAGE_W - margin * 2;
    const maxH = PAGE_H - margin * 2;
    const scale = Math.min(maxW / page.width, maxH / page.height);
    const w = page.width * scale;
    const h = page.height * scale;
    const x = (PAGE_W - w) / 2;
    const y = (PAGE_H - h) / 2;
    const content = `q\n${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`;
    objects[contentNo - 1] = [
      ascii(`<< /Length ${content.length} >>\nstream\n${content}endstream`),
    ];
    objects[imageNo - 1] = [
      ascii(
        `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`
      ),
      page.jpeg,
      ascii('\nendstream'),
    ];
    objects[pageNo - 1] = [
      ascii(
        `<< /Type /Page /Parent ${pagesNo} 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] ` +
          `/Resources << /XObject << /Im0 ${imageNo} 0 R >> >> /Contents ${contentNo} 0 R >>`
      ),
    ];
  }

  objects[catalogNo - 1] = [ascii(`<< /Type /Catalog /Pages ${pagesNo} 0 R >>`)];
  objects[pagesNo - 1] = [
    ascii(
      `<< /Type /Pages /Count ${pageNumbers.length} /Kids [${pageNumbers
        .map((n) => `${n} 0 R`)
        .join(' ')}] >>`
    ),
  ];

  // ترويسة + كائنات + جدول xref
  const chunks = [ascii('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  let offset = chunks[0].length;
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    const body = concat([ascii(`${i + 1} 0 obj\n`), ...objects[i], ascii('\nendobj\n')]);
    offsets.push(offset);
    chunks.push(body);
    offset += body.length;
  }

  // معلومات الملف (عنوان عربي بترميز UTF-16BE hex)
  const infoTitle = Array.from(new TextEncoder().encode(title))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const infoNo = objects.length + 1;
  const info = concat([
    ascii(`${infoNo} 0 obj\n<< /Title <FEFF${infoTitle.toUpperCase()}> /Producer (WHB Legal ERP) >>\nendobj\n`),
  ]);
  offsets.push(offset);
  chunks.push(info);
  offset += info.length;

  const xrefStart = offset;
  let xref = `xref\n0 ${infoNo + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= infoNo; i++) {
    xref += `${String(offsets[i] || 0).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${infoNo + 1} /Root ${catalogNo} 0 R /Info ${infoNo} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(ascii(xref));

  return concat(chunks);
}
