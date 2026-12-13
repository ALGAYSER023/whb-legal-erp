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
    /* صور JPEG مضمّنة في هذا المستند (شعار المكتب المرفوع) */
    this.images = [];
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

  /**
   * شعار العدالة الافتراضي وسط أعلى الصفحة: قرص أسود وأحمر، سيف أبيض،
   * وكفّتا ميزان — نفس الشعار الذي ترسمه الترويسة HTML (شكل متجهي، بلا صورة).
   */
  emblem(centerX, topY, size = 34) {
    const r = size / 2;
    const cx = centerX;
    const cy = topY - r;
    const k = 0.5523 * r;
    const circle = (color, x = cx, y = cy, radius = r) => {
      const kk = 0.5523 * radius;
      return [
        `${color} ${x + radius} ${y} m`,
        `${x + radius} ${y + kk} ${x + kk} ${y + radius} ${x} ${y + radius} c`,
        `${x - kk} ${y + radius} ${x - radius} ${y + kk} ${x - radius} ${y} c`,
        `${x - radius} ${y - kk} ${x - kk} ${y - radius} ${x} ${y - radius} c`,
        `${x + kk} ${y - radius} ${x + radius} ${y - kk} ${x + radius} ${y} c f`,
      ].join(' ');
    };
    const c = this.content;
    const white = '0.92 0.94 0.96 rg';
    const steel = '0.84 0.86 0.89 RG';
    const black = '0.07 0.07 0.07 rg';
    const red = '0.769 0.086 0.11 rg';
    c.push(circle(black));
    /* النصف الأحمر: قصّ مستطيل على يمين المركز ثم دائرة حمراء */
    c.push(`q ${(cx).toFixed(2)} ${(cy - r).toFixed(2)} ${r.toFixed(2)} ${(2 * r).toFixed(2)} re W n ${circle(red)} Q`);
    const beamY = cy + r * 0.42;
    c.push(`${white} ${(cx - r * 0.82).toFixed(2)} ${beamY.toFixed(2)} ${(r * 1.64).toFixed(2)} ${(r * 0.11).toFixed(2)} re f`);
    for (const dir of [-1, 1]) {
      const x = cx + dir * r * 0.78;
      const bowlY = cy - r * 0.02;
      c.push(`${steel} 1.1 w ${x.toFixed(2)} ${beamY.toFixed(2)} m ${(x - dir * r * 0.16).toFixed(2)} ${bowlY.toFixed(2)} l S`);
      c.push(`${steel} 1.1 w ${x.toFixed(2)} ${beamY.toFixed(2)} m ${(x + dir * r * 0.16).toFixed(2)} ${bowlY.toFixed(2)} l S`);
      c.push(
        `${white} ${(x - r * 0.2).toFixed(2)} ${bowlY.toFixed(2)} m ${x.toFixed(2)} ${(bowlY - r * 0.16).toFixed(2)} l ${(x + r * 0.2).toFixed(2)} ${bowlY.toFixed(2)} l h f`
      );
    }
    const sy = cy + r * 0.62;
    const ty = cy - r * 0.8;
    c.push(
      `${white} ${cx.toFixed(2)} ${sy.toFixed(2)} m ${(cx + r * 0.11).toFixed(2)} ${(sy - r * 0.16).toFixed(2)} l ` +
        `${(cx + r * 0.11).toFixed(2)} ${(ty + r * 0.2).toFixed(2)} l ${cx.toFixed(2)} ${ty.toFixed(2)} l ` +
        `${(cx - r * 0.11).toFixed(2)} ${(ty + r * 0.2).toFixed(2)} l ${(cx - r * 0.11).toFixed(2)} ${(sy - r * 0.16).toFixed(2)} l h f`
    );
    c.push(
      `${white} ${(cx - r * 0.3).toFixed(2)} ${(sy - r * 0.26).toFixed(2)} ${(r * 0.6).toFixed(2)} ${(r * 0.12).toFixed(2)} re f`
    );
    c.push(circle(white, cx, sy + r * 0.06, r * 0.1));
    /* إحاطة خطية رقيقة تحدد حد القرص على الورق */
    c.push(`${black.replace(' rg', ' RG')} 0.8 w ${(cx + r).toFixed(2)} ${cy.toFixed(2)} m ${(cx + r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx + k).toFixed(2)} ${(cy + r).toFixed(2)} ${cx.toFixed(2)} ${(cy + r).toFixed(2)} c ${(cx - k).toFixed(2)} ${(cy + r).toFixed(2)} ${(cx - r).toFixed(2)} ${(cy + k).toFixed(2)} ${(cx - r).toFixed(2)} ${cy.toFixed(2)} c ${(cx - r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx - k).toFixed(2)} ${(cy - r).toFixed(2)} ${cx.toFixed(2)} ${(cy - r).toFixed(2)} c ${(cx + k).toFixed(2)} ${(cy - r).toFixed(2)} ${(cx + r).toFixed(2)} ${(cy - k).toFixed(2)} ${(cx + r).toFixed(2)} ${cy.toFixed(2)} c S`);
  }

  /** يضمّن صورة JPEG ويعيد رقمها داخل المستند */
  addImage(bytes, width, height) {
    this.images.push({ bytes, width, height });
    return this.images.length;
  }

  /** يرسم صورة مضمّنة بعرض محسوب من نسبتها، ويبدأ من أعلى النقطة topY */
  placeImage(index, leftX, topY, height) {
    const img = this.images[index - 1];
    if (!img) return 0;
    const width = (img.width / img.height) * height;
    this.content.push(
      `q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${leftX.toFixed(2)} ${(topY - height).toFixed(2)} cm /Im${index} Do Q`
    );
    return width;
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
      const contact = [
        office.address,
        office.phone ? `هاتف: ${office.phone}` : '',
        office.mobile ? `جوال: ${office.mobile}` : '',
        office.whatsapp ? `واتساب: ${office.whatsapp}` : '',
        office.email,
        office.website ? office.website.replace(/^https?:\/\//, '') : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const glyphs = shapeWord(contact);
      const size = 7.5;
      const width = widthOf(glyphs, size);
      const pageGlyphs = shapeWord(`صفحة ${index + 1} من ${total}`);
      content.push(`${this.color(LINE)} ${MARGIN} 46 ${(PAGE_W - MARGIN * 2).toFixed(2)} 0.6 re f`);
      if (glyphs.length) {
        content.push(
          `BT /F1 ${size} Tf ${this.color(MUTED)} 1 0 0 1 ${Math.max(MARGIN, (PAGE_W - width) / 2).toFixed(2)} 34 Tm <${this.hex(glyphs)}> Tj ET`
        );
      }
      content.push(
        `BT /F1 ${size} Tf ${this.color(MUTED)} 1 0 0 1 ${MARGIN.toFixed(2)} 24 Tm <${this.hex(pageGlyphs)}> Tj ET`
      );
      this.content = saved;
    });
  }
}

export { loadFont, NAVY, GOLD, MUTED, LINE, PAGE_W, PAGE_H, MARGIN };

/* ================================================================== */
/* وسط الترويسة: شعار المكتب المرفوع أو شعار العدالة الافتراضي         */
/* ================================================================== */

const base64ToBytes = (value) => {
  const binary = atob(String(value || '').replace(/\s+/g, ''));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
};

let sharpModule;
const loadSharp = () => (sharpModule ??= import('sharp').then((m) => m.default).catch(() => null));

/**
 * يحوّل شعار المكتب المرفوع (data URL) إلى JPEG صغير قابل للضمّن في PDF.
 * يعيد null إن لم يوجد شعار أو تعذّر فك ترميزه أو غاب sharp.
 */
export async function logoJpeg(office) {
  const match = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(String(office?.logo || ''));
  if (!match) return null;
  const sharp = await loadSharp();
  if (!sharp) return null;
  try {
    const { data, info } = await sharp(base64ToBytes(match[2]))
      .rotate()
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    if (!data.length) return null;
    return { bytes: new Uint8Array(data), width: info.width, height: info.height };
  } catch {
    return null;
  }
}

/**
 * يرسم وسط الترويسة حسب خيار «الشعار» في الإعدادات، بنفس منطق HTML:
 * - «شعار المكتب فقط» مع شعار مرفوع: الصورة وحدها، ولا يُرسم شعار العدالة بدلًا منها.
 * - «الشعاران»: شعار العدالة ثم شعار المكتب بجانبه.
 * - الافتراضي أو بلا شعار مرفوع: شعار العدالة.
 */
export async function drawOfficeMark(doc, office, centerX, topY, size = 34) {
  const mark = String(office?.mark || 'scales');
  const hasLogo = Boolean(String(office?.logo || '').trim());
  /* نفس منطق HTML: «شعار المكتب فقط» بلا شعار مرفوع يعود للشعار الافتراضي */
  const emblem = mark !== 'logo' || !hasLogo;
  const logo = mark === 'logo' || mark === 'both' ? await logoJpeg(office) : null;
  if (!emblem) {
    /* المكتب اختار شعاره: لا يُرسم شعار العدالة مكانه. */
    if (logo) {
      const logoW = (logo.width / logo.height) * size;
      doc.placeImage(doc.addImage(logo.bytes, logo.width, logo.height), centerX - logoW / 2, topY, size);
    }
    return;
  }
  if (!logo) {
    doc.emblem(centerX, topY, size);
    return;
  }
  const gap = 8;
  const logoW = (logo.width / logo.height) * size;
  const total = size + gap + logoW;
  let x = centerX - total / 2;
  doc.emblem(x + size / 2, topY, size);
  x += size + gap;
  doc.placeImage(doc.addImage(logo.bytes, logo.width, logo.height), x, topY, size);
}

/* ================================================================== */
/* مولّد PDF العرائض والمذكرات (النسخة المعتمدة تُحفظ PDF داخليًا)      */
/* ================================================================== */

const HEADING_MARK = '\u0001';
const QUOTE_MARK = '\u0002';
const BLOCK_TAGS =
  'p|div|section|article|header|footer|main|aside|table|thead|tbody|tfoot|tr|td|th|ul|ol|li|blockquote|h[1-6]|pre|figure|figcaption';

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

/** يفكّ رموز HTML (&amp; &#171; …) حتى يظهر المتن كما يراه المحرِّر */
export function decodeEntities(value) {
  return String(value ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? match;
  });
}

/**
 * يحوّل متن المستند (HTML غني أو نصًا خامًا) إلى فقرات وعناوين واقتباسات
 * مرتّبة، وهي وحدة البناء التي يفهمها مولّد PDF النصي.
 */
export function draftHtmlBlocks(html) {
  const raw = String(html ?? '');
  const plain = !/<[a-z!/]/i.test(raw);
  let body = raw
    .replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(
      new RegExp(`<\\s*(h[1-6])\\b[^>]*>([\\s\\S]*?)<\\s*\\/\\s*\\1\\s*>`, 'gi'),
      (_match, _tag, inner) => `\n\n${HEADING_MARK}${inner}\n\n`
    )
    .replace(
      /<\s*blockquote\b[^>]*>([\s\S]*?)<\s*\/\s*blockquote\s*>/gi,
      (_match, inner) => `\n\n${QUOTE_MARK}${inner}\n\n`
    )
    .replace(new RegExp(`<\\s*(${BLOCK_TAGS})\\b[^>]*>`, 'gi'), '\n\n')
    .replace(new RegExp(`<\\s*\\/\\s*(${BLOCK_TAGS})\\s*>`, 'gi'), '\n\n')
    .replace(/<[^>]*>/g, ' ');
  body = decodeEntities(body).replace(/\u00a0/g, ' ').replace(/\r/g, '');
  const chunks = body.split(plain ? /\n+/ : /\n{2,}/);
  return chunks
    .map((chunk) =>
      plain
        ? chunk.replace(/[ \t]+/g, ' ').trim()
        : chunk.replace(/[ \t]+/g, ' ').replace(/ *\n */g, ' ').trim()
    )
    .filter(Boolean)
    .map((chunk) => {
      if (chunk.startsWith(HEADING_MARK)) return { kind: 'heading', text: chunk.slice(1).trim() };
      if (chunk.startsWith(QUOTE_MARK)) return { kind: 'quote', text: chunk.slice(1).trim() };
      return { kind: 'paragraph', text: chunk };
    })
    .filter((block) => block.text);
}

async function sha256Text(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** ترويسة رسمية: الجمهورية — وزارة العدل — المحكمة */
function draftOfficialHeader(doc, draft) {
  doc.centerLine('الجمهورية اليمنية', 12, NAVY, 0);
  doc.centerLine('وزارة العدل', 10, MUTED, 1);
  if (draft.court) doc.centerLine(draft.court, 13, NAVY, 4);
  doc.rule(GOLD, 1.2, 6);
  if (draft.case_number) doc.centerLine(`رقم القضية: ${draft.case_number}`, 9, MUTED, 2);
  if (draft.kind) doc.centerLine(draft.kind, 10, GOLD, 8);
  doc.centerLine(draft.title || '', 15, NAVY, 2);
  doc.y -= 4;
}

async function draftHeader(doc, office, draft, stamp) {
  await drawOfficeMark(doc, office, PAGE_W / 2, PAGE_H - MARGIN - 4, 34);
  doc.y -= 42;
  if (office.name) doc.rightLine(office.name, 16, NAVY);
  const lawyer = [office.manager, office.managerTitle].filter(Boolean).join(' — ');
  if (lawyer) doc.rightLine(lawyer, 10, NAVY);
  if (office.specialties) doc.rightLine(office.specialties, 8, GOLD);
  const contact = [
    office.address,
    office.phone ? `هاتف: ${office.phone}` : '',
    office.mobile ? `جوال: ${office.mobile}` : '',
    office.whatsapp ? `واتساب: ${office.whatsapp}` : '',
    office.email,
    office.website ? String(office.website).replace(/^https?:\/\//, '') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  if (contact) doc.rightLine(contact, 8, MUTED);
  doc.rule(GOLD, 1.6, 4);
  const status = stamp.locked
    ? `نسخة معتمدة — اعتمدها ${draft.approved_by_name || office.manager || 'المحامي المختص'}`
    : 'مسودة غير معتمدة';
  doc.rightLine(
    `المرجع: ${stamp.ref} · النسخة ${stamp.version} · ${stamp.date || '—'} · ${status}`,
    8,
    MUTED,
    4
  );
  if (draft.kind) doc.centerLine(draft.kind, 10, GOLD, 10);
  doc.centerLine(draft.title || '', 15, NAVY, 2);
  doc.centerLine(`بصمة المحتوى: ${stamp.contentHash.slice(0, 16)}`, 8, MUTED, 2);
}

function draftCaseBox(doc, draft) {
  const rows = [
    ['المحكمة', draft.court],
    ['رقم القضية', draft.case_number],
    ['الموضوع', draft.case_subject],
    ['الموكل', draft.client_name],
    ['الخصم', draft.opponent_name],
  ].filter(([, value]) => value);
  if (!rows.length) return;
  doc.ensure(rows.length * 13 + 12);
  for (const [label, value] of rows) doc.rightLine(`${label}: ${value}`, 9.5, NAVY);
  doc.rule(LINE, 0.6, 6);
}

function draftBody(doc, draft) {
  const blocks = draftHtmlBlocks(draft.body);
  if (!blocks.length) {
    doc.paragraph('—', { size: 10.5, lineHeight: 17, gapBefore: 6 });
    return;
  }
  for (const block of blocks) {
    if (block.kind === 'heading') {
      doc.ensure(32);
      doc.rightLine(block.text, 12, NAVY, 10);
      doc.rule(LINE, 0.6, 2);
    } else if (block.kind === 'quote') {
      doc.paragraph(`«${block.text}»`, { size: 9.5, lineHeight: 15, rgb: MUTED, gapBefore: 6 });
    } else {
      doc.paragraph(block.text, { size: 10.5, lineHeight: 17, gapBefore: 4 });
    }
  }
}

function draftReferences(doc, draft) {
  const refs = Array.isArray(draft.library_refs) ? draft.library_refs : [];
  if (!refs.length) return;
  doc.ensure(48);
  doc.rightLine('المراجع القانونية المستخدمة', 11, NAVY, 10);
  doc.rule(LINE, 0.6, 2);
  for (const item of refs) {
    doc.paragraph(`${item.reference || ''}${item.law ? ` — ${item.law}` : ''}`, {
      size: 9.5,
      lineHeight: 14,
      gapBefore: 3,
    });
    if (item.quote) {
      doc.paragraph(`«${item.quote}»`, { size: 9, lineHeight: 13, rgb: MUTED, gapBefore: 1 });
    }
  }
}

function draftSignature(doc, office, draft) {
  doc.paragraph('وتفضلوا بقبول فائق الاحترام.', {
    size: 10.5,
    lineHeight: 17,
    gapBefore: 12,
    rgb: NAVY,
  });
  doc.ensure(76);
  doc.y -= 26;
  if (office.name) doc.rightLine(office.name, 10, NAVY);
  doc.rightLine(draft.attorney_name || office.manager || 'المحامي المختص', 9.5, MUTED);
  doc.rule(LINE, 0.5, 22);
}

/**
 * يبني PDF العريضة/المذكرة من بياناتها المخزّنة على ترويسة المكتب.
 * البناء حتمي: نفس البيانات ونفس تاريخ الإنشاء تعطي البايتات نفسها،
 * فتبقى بصمة SHA-256 للنسخة المعتمدة ثابتة عند إعادة التوليد.
 * @returns {Promise<Uint8Array>}
 */
export async function buildDraftPdf(draft, office = {}, { creationDate, headerMode } = {}) {
  const mode = ['office', 'official', 'blank'].includes(String(headerMode || draft.letterhead_mode))
    ? String(headerMode || draft.letterhead_mode)
    : 'office';
  const doc = new PdfDoc(loadFont());
  const version = Number(draft.version || 1);
  const ref = `DRF-${String(draft.id || '').slice(0, 6).toUpperCase()}`;
  const contentHash = await sha256Text(
    JSON.stringify({
      id: draft.id || '',
      kind: draft.kind || '',
      title: draft.title || '',
      body: draft.body || '',
      version,
      case_number: draft.case_number || '',
      court: draft.court || '',
      client_name: draft.client_name || '',
      opponent_name: draft.opponent_name || '',
      library_refs: draft.library_refs || [],
    })
  );
  const stamp = {
    ref,
    version,
    date: String(draft.approved_at || draft.updated_at || '').slice(0, 10),
    contentHash,
    locked: Boolean(draft.locked),
  };
  if (mode === 'official') draftOfficialHeader(doc, draft);
  else if (mode === 'office') await draftHeader(doc, office, draft, stamp);
  draftCaseBox(doc, draft);
  draftBody(doc, draft);
  draftReferences(doc, draft);
  draftSignature(doc, office, draft);
  if (mode === 'office') doc.footer(office);
  if (mode !== 'blank') {
    doc.stampPages(
      `${ref} · النسخة ${version} · بصمة المحتوى ${contentHash.slice(0, 20)} — PDF مولّدة داخل النظام`
    );
  }
  return assemblePdf(doc, {
    office,
    title: `${draft.kind || 'مستند'} — ${draft.title || ''}`,
    creationDate,
  });
}

/** تاريخ PDF ثابت المصدر (YYYYMMDDHHmmSS) حتى تتكرر البايتات عند إعادة التوليد */
function pdfDate(value) {
  const date = value ? new Date(value) : new Date();
  const valid = Number.isFinite(date.getTime()) ? date : new Date();
  return valid.toISOString().replace(/[-:T]/g, '').slice(0, 14);
}

/** يجمّع كائنات PDF: صفحات وخط مضمّن وToUnicode ومعلومات، ويعيد البايتات */
export function assemblePdf(doc, { office, title, creationDate } = {}) {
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

  /* صور الشعار تُأخذ أرقامًا بعد الكائنات الثمانية الثابتة، والصفحات بعدها */
  const images = doc.images || [];
  const imageStart = 9;
  const pageStart = imageStart + images.length;
  images.forEach((img, index) => {
    objects[imageStart - 1 + index] = concat([
      ascii(
        `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB ` +
          `/BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`
      ),
      img.bytes,
      ascii('\nendstream'),
    ]);
  });
  const xobjects = images.map((_, index) => `/Im${index + 1} ${imageStart + index} 0 R`).join(' ');
  const resources =
    `/Resources << /Font << /F1 ${fontNo} 0 R >>` + (xobjects ? ` /XObject << ${xobjects} >>` : '') + ' >>';

  const pageRefs = [];
  for (let i = 0; i < totalPages; i++) {
    const contentNo = pageStart + i * 2;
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
        `${resources} /Contents ${contentNo} 0 R >>`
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
  const safeTitle = String(title ?? '');
  let titleHex = '';
  for (let i = 0; i < safeTitle.length; i++) {
    titleHex += safeTitle.charCodeAt(i).toString(16).padStart(4, '0');
  }
  const now = pdfDate(creationDate);
  objects[infoNo - 1] = ascii(
    `<< /Title <FEFF${titleHex.toUpperCase()}> /Author <FEFF${(office?.name || '')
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
