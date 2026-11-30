/**
 * مولّد PDF للعرائض والمذكرات — بلا مكتبات خارجية ولا نظام ملفات.
 *
 * يُضمّن خط Amiri (SIL OFL) ويستخدم أشكال العرض العربية، ثم يبني ملف PDF 1.4
 * بصفحات A4 وترويسة المكتب. الهدف: نسخة معتمدة ثابتة يمكن بصمتها وتخزينها،
 * لا مجرد صفحة HTML تُطبع من المتن الحالي.
 */
import { PDF_FONT_BASE64 } from './pdf-font-data.js';
import { convertArabic } from './arabic-shaper.js';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 48;
const NAVY = [0.051, 0.122, 0.259];
const GOLD = [0.757, 0.635, 0.306];
const MUTED = [0.357, 0.396, 0.467];
const LINE = [0.86, 0.89, 0.94];

let fontCache = null;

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

function base64Bytes(b64) {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** يقرأ جداول TTF اللازمة: المقاسات، العرض، وcmap (BMP) */
function loadFont() {
  if (fontCache) return fontCache;
  const bytes = base64Bytes(PDF_FONT_BASE64);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numTables = dv.getUint16(4);
  const tables = {};
  for (let i = 0; i < numTables; i++) {
    const base = 12 + i * 16;
    const tag = String.fromCharCode(bytes[base], bytes[base + 1], bytes[base + 2], bytes[base + 3]);
    tables[tag] = { offset: dv.getUint32(base + 8), length: dv.getUint32(base + 12) };
  }
  const head = tables.head.offset;
  const hhea = tables.hhea.offset;
  const maxp = tables.maxp.offset;
  const unitsPerEm = dv.getUint16(head + 18);
  const xMin = dv.getInt16(head + 36);
  const yMin = dv.getInt16(head + 38);
  const xMax = dv.getInt16(head + 40);
  const yMax = dv.getInt16(head + 42);
  const ascent = dv.getInt16(hhea + 4);
  const descent = dv.getInt16(hhea + 6);
  const numberOfHMetrics = dv.getUint16(hhea + 34);
  const numGlyphs = dv.getUint16(maxp + 4);
  const hmtx = tables.hmtx.offset;
  const widths = new Array(numGlyphs);
  let last = 0;
  for (let gid = 0; gid < numGlyphs; gid++) {
    if (gid < numberOfHMetrics) last = dv.getUint16(hmtx + gid * 4);
    widths[gid] = last;
  }

  // cmap: نفضّل format 12 ثم format 4
  const cmapOff = tables.cmap.offset;
  const cmapCount = dv.getUint16(cmapOff + 2);
  let best = null;
  for (let i = 0; i < cmapCount; i++) {
    const rec = cmapOff + 4 + i * 8;
    const platform = dv.getUint16(rec);
    const encoding = dv.getUint16(rec + 2);
    const offset = cmapOff + dv.getUint32(rec + 4);
    const format = dv.getUint16(offset);
    if (format === 12 && (platform === 3 || platform === 0)) best = { offset, format };
    else if (format === 4 && !best && (platform === 3 && encoding === 1)) best = { offset, format };
  }
  if (!best) throw new Error('خط PDF لا يحتوي cmap صالحًا');

  const lookup = (code) => {
    if (best.format === 12) {
      const groups = dv.getUint32(best.offset + 12);
      for (let i = 0; i < groups; i++) {
        const g = best.offset + 16 + i * 12;
        const start = dv.getUint32(g);
        const end = dv.getUint32(g + 4);
        if (code >= start && code <= end) return dv.getUint32(g + 8) + (code - start);
      }
      return 0;
    }
    const segCount = dv.getUint16(best.offset + 6) / 2;
    const endOff = best.offset + 14;
    const startOff = endOff + segCount * 2 + 2;
    const deltaOff = startOff + segCount * 2;
    const rangeOff = deltaOff + segCount * 2;
    for (let i = 0; i < segCount; i++) {
      const end = dv.getUint16(endOff + i * 2);
      if (code > end) continue;
      const start = dv.getUint16(startOff + i * 2);
      if (code < start) return 0;
      const delta = dv.getInt16(deltaOff + i * 2);
      const range = dv.getUint16(rangeOff + i * 2);
      if (!range) return (code + delta) & 0xffff;
      const addr = rangeOff + i * 2 + range + (code - start) * 2;
      const gid = addr + 2 <= bytes.length ? dv.getUint16(addr) : 0;
      return gid ? (gid + delta) & 0xffff : 0;
    }
    return 0;
  };

  fontCache = {
    bytes,
    unitsPerEm,
    xMin,
    yMin,
    xMax,
    yMax,
    ascent,
    descent,
    widths,
    lookup,
    space: lookup(0x20) || 3,
  };
  return fontCache;
}

function gidOf(ch) {
  return typeof ch === 'number' ? ch : loadFont().lookup(ch.codePointAt(0));
}

function widthOf(glyphs, size) {
  const font = loadFont();
  let units = 0;
  for (const ch of glyphs) units += font.widths[gidOf(ch)] || 0;
  return (units * size) / font.unitsPerEm;
}

function isArabic(ch) {
  const cp = ch.codePointAt(0);
  return (
    (cp >= 0x0590 && cp <= 0x05ff) ||
    (cp >= 0x0600 && cp <= 0x06ff) ||
    (cp >= 0x0750 && cp <= 0x077f) ||
    (cp >= 0x08a0 && cp <= 0x08ff) ||
    (cp >= 0xfb50 && cp <= 0xfdff) ||
    (cp >= 0xfe70 && cp <= 0xfeff)
  );
}

const isLatin = (ch) => /[A-Za-z0-9]/.test(ch);

/**
 * يرتّب كلمة عربية بصريًا: يشكّلها ثم يعكس مقاطع RTL فقط،
 * ويُبقي الأرقام واللاتينية بترتيبها.
 */
function shapeWord(word) {
  const shaped = convertArabic(word);
  const chars = [...shaped];
  if (!chars.some(isArabic)) return chars;
  const runs = [];
  for (const ch of chars) {
    const dir = isArabic(ch) ? 'R' : isLatin(ch) ? 'L' : 'N';
    const prev = runs[runs.length - 1];
    if (prev && prev.dir === dir) prev.chars.push(ch);
    else runs.push({ dir, chars: [ch] });
  }
  const visual = [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    if (run.dir === 'L') visual.push(...run.chars);
    else visual.push(...run.chars.slice().reverse());
  }
  return visual;
}

/** سطر كامل: كل كلمة تُشكّل وحدها ثم تُرتّب الكلمات RTL إن كان فيه عربية */
function shapeLine(text) {
  const words = String(text || '')
    .split(/\s+/)
    .filter(Boolean)
    .map(shapeWord);
  const rtl = words.some((word) => word.some(isArabic));
  const ordered = rtl ? words.slice().reverse() : words;
  const glyphs = [];
  ordered.forEach((word, index) => {
    if (index) glyphs.push(' ');
    glyphs.push(...word);
  });
  return glyphs;
}

/** تقسيم نص إلى كلمات مُشكّلة مع عرض كل كلمة */
function wordsOf(text, size) {
  return String(text || '')
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => {
      const glyphs = shapeWord(raw);
      return { glyphs, width: widthOf(glyphs, size) };
    });
}

function wrapWords(text, size, maxWidth) {
  const font = loadFont();
  const space = (font.widths[font.space] * size) / font.unitsPerEm;
  const lines = [];
  let current = [];
  let currentWidth = 0;
  for (const word of wordsOf(text, size)) {
    if (word.width > maxWidth) {
      if (current.length) {
        lines.push(current);
        current = [];
        currentWidth = 0;
      }
      // كلمة أطول من السطر: تُقسَّم بالحروف
      let chunk = [];
      let chunkWidth = 0;
      for (const gid of word.glyphs) {
        const w = (font.widths[gidOf(gid)] * size) / font.unitsPerEm;
        if (chunkWidth + w > maxWidth && chunk.length) {
          lines.push([{ glyphs: chunk, width: chunkWidth }]);
          chunk = [];
          chunkWidth = 0;
        }
        chunk.push(gid);
        chunkWidth += w;
      }
      if (chunk.length) current = [{ glyphs: chunk, width: chunkWidth }];
      currentWidth = chunkWidth;
      continue;
    }
    const next = currentWidth + (current.length ? space : 0) + word.width;
    if (next > maxWidth && current.length) {
      lines.push(current);
      current = [word];
      currentWidth = word.width;
    } else {
      current.push(word);
      currentWidth = next;
    }
  }
  if (current.length) lines.push(current);
  return lines;
}

export class PdfDoc {
  constructor(font) {
    this.font = font;
    this.pages = [];
    this.used = new Map();
    this.newPage();
  }

  newPage() {
    this.content = [];
    this.pages.push(this.content);
    this.y = PAGE_H - MARGIN;
  }

  ensure(height) {
    if (this.y - height < 64) this.newPage();
  }

  color(rgb) {
    return `${rgb[0]} ${rgb[1]} ${rgb[2]} rg`;
  }

  hex(glyphs) {
    let out = '';
    for (const ch of glyphs) {
      const gid = typeof ch === 'number' ? ch : this.font.lookup(ch.codePointAt(0));
      if (!gid) continue;
      this.used.set(gid, typeof ch === 'number' ? this.used.get(gid) || 0x20 : ch);
      out += gid.toString(16).padStart(4, '0');
    }
    return out;
  }

  draw(glyphs, x, y, size, rgb) {
    if (!glyphs.length) return;
    const data = this.hex(glyphs);
    if (!data) return;
    this.content.push(
      `BT /F1 ${size} Tf ${this.color(rgb)} 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm <${data}> Tj ET`
    );
  }

  /** كلمة/سطر عربي يمين الصفحة */
  rightLine(text, size, rgb, gapBefore = 0) {
    if (gapBefore) this.y -= gapBefore;
    const glyphs = shapeLine(String(text || ''));
    const width = widthOf(glyphs, size);
    this.ensure(size + 4);
    this.draw(glyphs, PAGE_W - MARGIN - width, this.y, size, rgb);
    this.y -= size * 1.35;
  }

  centerLine(text, size, rgb, gapBefore = 0) {
    if (gapBefore) this.y -= gapBefore;
    const glyphs = shapeLine(String(text || ''));
    const width = widthOf(glyphs, size);
    this.ensure(size + 4);
    this.draw(glyphs, (PAGE_W - width) / 2, this.y, size, rgb);
    this.y -= size * 1.5;
  }

  /** فقرة ملتفّة، مع احترام الفراغ بين الفقرات */
  paragraph(text, { size = 11, lineHeight = 18, rgb = NAVY, gapBefore = 0, maxWidth = PAGE_W - MARGIN * 2 } = {}) {
    if (gapBefore) this.y -= gapBefore;
    for (const segment of String(text ?? '').split('\n')) {
      if (!segment.trim()) {
        this.y -= lineHeight * 0.6;
        continue;
      }
      const lines = wrapWords(segment, size, maxWidth);
      for (const line of lines) {
        this.ensure(lineHeight);
        const ordered = line.slice().reverse();
        let total = 0;
        const space = (this.font.widths[this.font.space] * size) / this.font.unitsPerEm;
        ordered.forEach((word, index) => {
          total += word.width + (index ? space : 0);
        });
        let x = PAGE_W - MARGIN - total;
        ordered.forEach((word, index) => {
          if (index) x += space;
          this.draw(word.glyphs, x, this.y, size, rgb);
          x += word.width;
        });
        this.y -= lineHeight;
      }
    }
  }

  rule(rgb = LINE, thickness = 0.8, gapBefore = 2) {
    this.y -= gapBefore;
    this.ensure(4);
    this.content.push(`${this.color(rgb)} ${MARGIN} ${this.y.toFixed(2)} ${(PAGE_W - MARGIN * 2).toFixed(2)} ${thickness} re f`);
    this.y -= 3;
  }

  /** سطر تحقّق ثابت فوق فوتر كل صفحة (بصمة المحتوى/النسخة) */
  stampPages(text, { size = 7, rgb = MUTED, y = 54 } = {}) {
    const glyphs = shapeLine(String(text || ''));
    if (!glyphs.length) return;
    const width = widthOf(glyphs, size);
    const data = this.hex(glyphs);
    if (!data) return;
    for (const content of this.pages) {
      content.push(
        `BT /F1 ${size} Tf ${this.color(rgb)} 1 0 0 1 ${((PAGE_W - width) / 2).toFixed(2)} ${y} Tm <${data}> Tj ET`
      );
    }
  }

  footer(office) {
    const total = this.pages.length;
    this.pages.forEach((content, index) => {
      const saved = this.content;
      this.content = content;
      const footerText = `${office.footer || office.name} — صفحة ${index + 1} من ${total}`;
      const glyphs = shapeWord(footerText);
      const size = 7.5;
      const width = widthOf(glyphs, size);
      content.push(
        `${this.color(LINE)} ${MARGIN} 46 ${(PAGE_W - MARGIN * 2).toFixed(2)} 0.6 re f`
      );
      content.push(
        `BT /F1 ${size} Tf ${this.color(MUTED)} 1 0 0 1 ${((PAGE_W - width) / 2).toFixed(2)} 34 Tm <${this.hex(glyphs)}> Tj ET`
      );
      this.content = saved;
    });
  }
}

function header(doc, office, draft) {
  doc.rightLine(office.name, 17, NAVY);
  const website = office.website ? String(office.website).replace(/^https?:\/\//i, '').replace(/\/$/, '') : '';
  const contact = [office.department, office.address, office.phone, office.email, website]
    .filter(Boolean)
    .join(' · ');
  if (contact) doc.rightLine(contact, 8, MUTED);
  doc.rule(GOLD, 1.6, 4);
  doc.rightLine(
    `المرجع: DRF-${String(draft.id).slice(0, 6).toUpperCase()} · النسخة ${draft.version || 1} · ${new Date().toISOString().slice(0, 10)}`,
    8,
    MUTED,
    4
  );
  doc.centerLine(draft.title, 15, NAVY, 14);
  doc.centerLine(draft.kind, 10, GOLD);
  if (draft.locked) {
    doc.centerLine(
      `نسخة معتمدة — اعتمدها ${draft.approved_by_name || 'المحامي'}${
        draft.approved_at ? ` بتاريخ ${String(draft.approved_at).slice(0, 10)}` : ''
      }`,
      8.5,
      MUTED
    );
  } else {
    doc.centerLine('مسودة غير معتمدة', 8.5, MUTED);
  }
}

function caseLines(draft) {
  return [
    draft.court ? `المحكمة: ${draft.court}` : '',
    draft.case_number ? `رقم القضية: ${draft.case_number}` : '',
    draft.case_subject ? `الموضوع: ${draft.case_subject}` : '',
    draft.client_name ? `الموكل: ${draft.client_name}` : '',
    draft.opponent_name ? `الخصم: ${draft.opponent_name}` : '',
  ].filter(Boolean);
}

function bodyParagraphs(body) {
  return String(body || '')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
}

/** يبني PDF للمذكرة ويعيد { bytes } */
export { shapeLine, widthOf, loadFont, NAVY, GOLD, MUTED, LINE, PAGE_W, PAGE_H, MARGIN };

export async function buildDraftPdf({ draft, office }) {
  const font = loadFont();
  const doc = new PdfDoc(font);
  header(doc, office, draft);

  const rows = caseLines(draft);
  if (rows.length) {
    doc.y -= 6;
    doc.content.push(
      `${doc.color([0.965, 0.973, 0.99])} ${MARGIN} ${(doc.y - rows.length * 15 - 6).toFixed(2)} ${(
        PAGE_W - MARGIN * 2
      ).toFixed(2)} ${rows.length * 15 + 6} re f`
    );
    for (const row of rows) doc.rightLine(row, 9.5, NAVY, 4);
  }

  doc.y -= 10;
  for (const block of bodyParagraphs(draft.body)) {
    doc.paragraph(block, { size: 11, lineHeight: 19, gapBefore: 2 });
    doc.y -= 6;
  }

  const refs = Array.isArray(draft.library_refs) ? draft.library_refs : [];
  if (refs.length) {
    doc.ensure(40);
    doc.y -= 8;
    doc.rightLine('المراجع القانونية المستخدمة', 10.5, NAVY);
    doc.rule(LINE, 0.6, 2);
    refs.forEach((ref, index) => {
      doc.ensure(24);
      doc.paragraph(`${index + 1}. ${ref.reference}${ref.law ? ` — ${ref.law}` : ''}`, {
        size: 9,
        lineHeight: 14,
        rgb: NAVY,
        gapBefore: 2,
      });
      if (ref.quote) {
        doc.paragraph(`«${ref.quote}»`, { size: 8, lineHeight: 12, rgb: MUTED });
      }
    });
  }

  doc.ensure(90);
  doc.y -= 14;
  doc.rightLine('وتفضلوا بقبول فائق الاحترام.', 10, NAVY);
  doc.y -= 18;
  doc.rightLine(office.name, 10, NAVY);
  doc.rightLine('المحامي المختص', 9, MUTED);

  doc.footer(office);
  return assemblePdf(doc, { office, title: draft.title });
}

/** يجمّع كائنات PDF: صفحات وخط مضمّن وToUnicode ومعلومات، ويعيد البايتات */
export function assemblePdf(doc, { office, title }) {
  const font = doc.font;
  // ترتيب الصفحات: كائن لكل صفحة + محتوى
  const totalPages = doc.pages.length;
  const objects = [];
  const add = (bytes) => {
    objects.push(bytes);
    return objects.length;
  };
  const catalogNo = add(null);
  const pagesNo = add(null);
  const fontNo = add(null);
  const cidNo = add(null);
  const fdNo = add(null);
  const fileNo = add(null);
  const uniNo = add(null);
  const infoNo = add(null);

  const pageRefs = [];
  for (let i = 0; i < totalPages; i++) {
    const contentNo = 8 + i * 2 + 1;
    const pageNo = contentNo + 1;
    pageRefs.push(pageNo);
    const stream = doc.pages[i].join('\n');
    objects[contentNo - 1] = concat([
      ascii(`<< /Length ${stream.length} >>\nstream\n`),
      ascii(stream),
      ascii('\nendstream'),
    ]);
    objects[pageNo - 1] = ascii(
      `<< /Type /Page /Parent ${pagesNo} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /Font << /F1 ${fontNo} 0 R >> >> /Contents ${contentNo} 0 R >>`
    );
  }

  const used = [...doc.used.keys()].sort((a, b) => a - b);
  const widths = used.map((gid) => `${gid} [${font.widths[gid] || 0}]`).join(' ');
  const cid = `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Amiri-Regular /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${fdNo} 0 R /DW 1000 /W [${widths}] /CIDToGIDMap /Identity >>`;
  objects[cidNo - 1] = ascii(cid);

  const fd = `<< /Type /FontDescriptor /FontName /Amiri-Regular /Flags 4 /FontBBox [${font.xMin} ${font.yMin} ${font.xMax} ${font.yMax}] /ItalicAngle 0 /Ascent ${font.ascent} /Descent ${font.descent} /CapHeight ${font.ascent} /StemV 80 /FontFile2 ${fileNo} 0 R >>`;
  objects[fdNo - 1] = ascii(fd);
  objects[fileNo - 1] = concat([
    ascii(`<< /Length ${font.bytes.length} /Length1 ${font.bytes.length} >>\nstream\n`),
    font.bytes,
    ascii('\nendstream'),
  ]);
  objects[fontNo - 1] = ascii(
    `<< /Type /Font /Subtype /Type0 /BaseFont /Amiri-Regular /Encoding /Identity-H /DescendantFonts [${cidNo} 0 R] /ToUnicode ${uniNo} 0 R >>`
  );

  // ToUnicode: نسخة نصية قابلة للنسخ (أشكال العرض)
  const mapLines = [];
  let chunk = [];
  for (const gid of used) {
    const ch = doc.used.get(gid);
    const code = typeof ch === 'string' ? ch.codePointAt(0) : ch;
    if (!code) continue;
    chunk.push(`<${gid.toString(16).padStart(4, '0')}> <${code.toString(16).padStart(4, '0')}>`);
    if (chunk.length === 100) {
      mapLines.push(`100 beginbfchar\n${chunk.join('\n')}\nendbfchar`);
      chunk = [];
    }
  }
  if (chunk.length) mapLines.push(`${chunk.length} beginbfchar\n${chunk.join('\n')}\nendbfchar`);
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${mapLines.join(
    '\n'
  )}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  objects[uniNo - 1] = concat([
    ascii(`<< /Length ${cmap.length} >>\nstream\n`),
    ascii(cmap),
    ascii('\nendstream'),
  ]);

  objects[catalogNo - 1] = ascii(`<< /Type /Catalog /Pages ${pagesNo} 0 R >>`);
  objects[pagesNo - 1] = ascii(
    `<< /Type /Pages /Count ${pageRefs.length} /Kids [${pageRefs.map((n) => `${n} 0 R`).join(' ')}] >>`
  );

  // عنوان عربي بترميز UTF-16BE
  let titleHex = '';
  for (let i = 0; i < title.length; i++) {
    titleHex += title.charCodeAt(i).toString(16).padStart(4, '0');
  }
  const now = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  objects[infoNo - 1] = ascii(
    `<< /Title <FEFF${titleHex.toUpperCase()}> /Author <FEFF${(office.name || '')
      .split('')
      .map((c) => c.charCodeAt(0).toString(16).padStart(4, '0'))
      .join('')
      .toUpperCase()}> /Producer (WHB Legal ERP) /CreationDate (D:${now}Z) >>`
  );

  const chunks = [ascii('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  let offset = chunks[0].length;
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    const body = concat([ascii(`${i + 1} 0 obj\n`), objects[i], ascii('\nendobj\n')]);
    offsets.push(offset);
    chunks.push(body);
    offset += body.length;
  }
  const xrefStart = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogNo} 0 R /Info ${infoNo} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(ascii(xref));
  return concat(chunks);
}
