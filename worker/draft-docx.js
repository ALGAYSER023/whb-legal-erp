/**
 * تصدير العرائض والمذكرات كملف Word (.docx) حقيقي.
 *
 * Word نفسه يتولّى تشكيل الحروف العربية واتصالها، فنُصدّر متنًا عربيًا خالصًا
 * (RTL + محاذاة ضبط + خط عربي) مع ترويسة وتذييل بيانات المكتب وترقيم صفحات
 * تلقائي (PAGE / NUMPAGES) حتى يكون الملف قابلًا للتحرير في Word.
 */
import { readOffice } from './letterhead.js';
import { normalizeOffice, sanitizeDocumentHtml } from '../shared/letterhead-theme.js';

const FONT = 'Amiri';

const xml = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** خصائص تشغيل Word: خط عربي + حجم + سمات النص (RTL دائمًا) */
function rPr({ bold = false, italic = false, underline = false, highlight = false, color = '', size = 26 } = {}) {
  return (
    `<w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>` +
    `${bold ? '<w:b/><w:bCs/>' : ''}${italic ? '<w:i/><w:iCs/>' : ''}` +
    `${underline ? '<w:u w:val="single"/>' : ''}${highlight ? '<w:highlight w:val="yellow"/>' : ''}` +
    `${color ? `<w:color w:val="${color}"/>` : ''}` +
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:rtl/></w:rPr>`
  );
}

/** نص → تشغيلات Word؛ كل سطر جديد يصبح فاصلًا داخليًا `<w:br/>` */
function runs(text, opts = {}) {
  if (!text) return '';
  return String(text)
    .split('\n')
    .map(
      (lineText, i) =>
        `${i ? '<w:r><w:br/></w:r>' : ''}<w:r>${rPr(opts)}<w:t xml:space="preserve">${xml(lineText)}</w:t></w:r>`
    )
    .join('');
}

/** فقرة Word: محتوى جاهز (تشغيلات) + خصائص الفقرة */
function para(content, { align = 'both', style = 'WhbBody', spacing = true, border = null } = {}) {
  const ppr = [
    style ? `<w:pStyle w:val="${style}"/>` : '',
    align ? `<w:jc w:val="${align}"/>` : '',
    '<w:bidi/>',
    spacing ? '<w:spacing w:after="140" w:line="360" w:lineRule="auto"/>' : '',
    border === 'bottom' ? '<w:pBdr><w:bottom w:val="double" w:sz="6" w:space="2" w:color="C1A24E"/></w:pBdr>' : '',
    border === 'top' ? '<w:pBdr><w:top w:val="single" w:sz="4" w:color="C1A24E"/></w:pBdr>' : '',
  ]
    .filter(Boolean)
    .join('');
  return `<w:p><w:pPr>${ppr}</w:pPr>${content}</w:p>`;
}

/** سطر بسيط (ترويسة/تذييل) */
const line = (text, runOpts = {}, paraOpts = {}) =>
  para(runs(text, { size: 16, ...runOpts }), { align: 'center', style: '', spacing: false, ...paraOpts });

/** فقرة من HTML مبسّط (b/strong/i/em/u/mark/br) */
function paraFromHtml(html, { align = 'both', bold = false, size = 26, style = 'WhbBody' } = {}) {
  const tokens = String(html).split(/(<[^>]+>)/g).filter(Boolean);
  const flags = { bold, italic: false, underline: false, highlight: false, size };
  const out = [];
  for (const token of tokens) {
    if (token.startsWith('<')) {
      const tag = (token.match(/^<\/?\s*([a-z0-9]+)/i)?.[1] || '').toLowerCase();
      const on = !/^<\//.test(token);
      if (tag === 'b' || tag === 'strong') flags.bold = on || bold;
      else if (tag === 'i' || tag === 'em') flags.italic = on;
      else if (tag === 'u') flags.underline = on;
      else if (tag === 'mark') flags.highlight = on;
      else if (tag === 'br') out.push('<w:r><w:br/></w:r>');
      continue;
    }
    out.push(runs(token, flags));
  }
  return para(out.join(''), { align, style });
}

const BLOCKS = /<(h[1-4]|p|li|blockquote)[^>]*>[\s\S]*?<\/\1>|<hr\s*\/?>/gi;

/** يحوّل متن المستند (HTML من المحرر أو نصًا قديمًا) إلى فقرات Word */
export function htmlToWordBody(html) {
  let body = String(html || '').trim();
  if (!body) return paraFromHtml('—');
  if (!/<(p|div|h[1-4]|ul|ol|li|table|tr|blockquote|br)\b/i.test(body)) {
    body = body
      .split(/\n{2,}/)
      .map((p) => `<p>${xml(p).replace(/\n/g, '<br>')}</p>`)
      .join('');
  } else {
    body = sanitizeDocumentHtml(body);
  }

  const blocks = body.match(BLOCKS) || [];
  const source = blocks.length ? blocks : [`<p>${body}</p>`];
  return source
    .map((block) => {
      if (/^<hr/i.test(block)) {
        return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="C1A24E"/></w:pBdr></w:pPr></w:p>';
      }
      const tag = block.match(/^<([a-z0-9]+)/i)?.[1]?.toLowerCase() || 'p';
      const inner = block.replace(/^<[^>]+>/, '').replace(/<\/[^>]+>$/, '');
      const isSectionHead = /class="[^"]*section-head/.test(block);
      if (tag === 'h1') return paraFromHtml(inner, { align: 'center', bold: true, size: 34, style: 'WhbTitle' });
      if (tag === 'h2') return paraFromHtml(inner, { bold: true, size: 30, style: 'WhbHeading1' });
      if (tag === 'h3' || isSectionHead) return paraFromHtml(inner, { bold: true, size: 28, style: 'WhbSection' });
      if (tag === 'li') return paraFromHtml('• ' + inner);
      if (tag === 'blockquote') return paraFromHtml(inner, { bold: true });
      if (/text-align:\s*center/.test(block)) return paraFromHtml(inner, { align: 'center' });
      return paraFromHtml(inner);
    })
    .join('');
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdHeader" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
<Relationship Id="rIdFooter" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults><w:rPrDefault><w:rPr>
    <w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>
    <w:sz w:val="26"/><w:szCs w:val="26"/><w:lang w:bidi="ar-YE"/>
  </w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="WhbBody"><w:name w:val="Whb Body"/><w:pPr><w:bidi/><w:jc w:val="both"/><w:spacing w:after="140" w:line="360" w:lineRule="auto"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="WhbTitle"><w:name w:val="Whb Title"/><w:pPr><w:jc w:val="center"/><w:bidi/></w:pPr><w:rPr><w:b/><w:sz w:val="34"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="WhbHeading1"><w:name w:val="Whb Heading 1"/><w:pPr><w:bidi/><w:spacing w:before="160" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="WhbSection"><w:name w:val="Whb Section"/><w:pPr><w:bidi/><w:spacing w:before="160" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
</w:styles>`;

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const part = (tag, body) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${tag} ${NS}>${body}</${tag}>`;

function headerXml(office) {
  const o = normalizeOffice(office);
  const border = { border: 'bottom' };
  return part(
    'w:hdr',
    [
      line(o.name, { bold: true, size: 34 }),
      o.manager
        ? line([o.manager, o.managerTitle].filter(Boolean).join(' — '), { bold: true, size: 20, color: '1C3F7D' })
        : '',
      o.specialties ? line(o.specialties, { size: 18, color: '7D6631' }) : '',
      o.nameEn ? line(o.nameEn, { size: 20, color: '1C3F7D' }, border) : line(' ', {}, border),
    ].join('')
  );
}

function footerXml(office) {
  const o = normalizeOffice(office);
  const l1 = [
    o.address,
    o.phone ? `هاتف: ${o.phone}` : '',
    o.mobile ? `جوال: ${o.mobile}` : '',
    o.whatsapp ? `واتساب: ${o.whatsapp}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  const l2 = [
    o.email ? `البريد الإلكتروني: ${o.email}` : '',
    o.website ? `الموقع الإلكتروني: ${o.website.replace(/^https?:\/\//, '')}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  const grey = { size: 16, color: '5B6577' };
  const field = (instr, value) =>
    `<w:fldSimple w:instr=" ${instr} "><w:r>${rPr({ size: 16 })}<w:t>${value}</w:t></w:r></w:fldSimple>`;
  const page = para(
    `<w:r>${rPr({ size: 16 })}<w:t>الصفحة </w:t></w:r>` +
      field('PAGE', '1') +
      `<w:r>${rPr({ size: 16 })}<w:t> من </w:t></w:r>` +
      field('NUMPAGES', '1'),
    { align: 'left', style: '', spacing: false, border: 'top' }
  );
  return part('w:ftr', [l1 ? line(l1, grey) : '', l2 ? line(l2, grey) : '', page].join(''));
}

/* جدول CRC-32 القياسي — يحتاجه كل ملف داخل حزمة ZIP */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** تاريخ/وقت بصيغة MS-DOS لحزمة ZIP */
function dosDateTime(date = new Date()) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

/**
 * يبني حزمة ZIP بلا ضغط (store) بكود JavaScript خالص.
 * السبب: `archiver` وحدة Node لا تُحمَّل على منصة Workers، فكان تصدير Word
 * يفشل هناك بخطأ خادم عام. ملفات DOCX صغيرة، والتخزين بلا ضغط مقبول في OPC.
 */
function zipFiles(files) {
  const encoder = new TextEncoder();
  const { time, day } = dosDateTime();
  const parts = [];
  const entries = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(String(content ?? ''));
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // الإصدار المطلوب للفك
    lv.setUint16(6, 0x0800, true); // أسماء بترميز UTF-8
    lv.setUint16(8, 0, true); // بلا ضغط
    lv.setUint16(10, time, true);
    lv.setUint16(12, day, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    parts.push(local, data);
    entries.push({ nameBytes, crc, size: data.length, offset });
    offset += local.length + data.length;
  }
  const centralStart = offset;
  for (const entry of entries) {
    const head = new Uint8Array(46 + entry.nameBytes.length);
    const cv = new DataView(head.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, day, true);
    cv.setUint32(16, entry.crc, true);
    cv.setUint32(20, entry.size, true);
    cv.setUint32(24, entry.size, true);
    cv.setUint16(28, entry.nameBytes.length, true);
    cv.setUint32(42, entry.offset, true);
    head.set(entry.nameBytes, 46);
    parts.push(head);
    offset += head.length;
  }
  const centralSize = offset - centralStart;
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralStart, true);
  parts.push(end);

  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const zip = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    zip.set(p, at);
    at += p.length;
  }
  return zip;
}

/** يبني ملف .docx ويعيد Response جاهزًا للتنزيل */
export async function docxResponse(draft, office, { filename, headerMode } = {}) {
  const o = normalizeOffice(office);
  const mode = ['office', 'official', 'blank'].includes(String(headerMode || draft.letterhead_mode))
    ? String(headerMode || draft.letterhead_mode)
    : 'office';
  const headerPart =
    mode === 'blank'
      ? part('w:hdr', '')
      : mode === 'official'
        ? part(
            'w:hdr',
            [
              line('الجمهورية اليمنية', { size: 20, color: '111111' }),
              line('وزارة العدل', { size: 18, color: '333333' }),
              draft.court ? line(draft.court, { size: 22, bold: true }) : '',
            ].join('')
          )
        : headerXml(o);
  const meta = [
    draft.case_number ? `رقم القضية: ${draft.case_number}` : '',
    draft.court ? `المحكمة: ${draft.court}` : '',
    draft.case_subject ? `الموضوع: ${draft.case_subject}` : '',
    draft.client_name ? `الموكل: ${draft.client_name}` : '',
    draft.opponent_name ? `الخصم: ${draft.opponent_name}` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const head = [
    meta ? paraFromHtml(meta, { align: 'center', size: 18, style: 'WhbHeading1' }) : '',
    paraFromHtml(draft.title || 'مستند', { align: 'center', bold: true, size: 32, style: 'WhbTitle' }),
    paraFromHtml(draft.kind || '', { align: 'center', size: 20 }),
  ].join('');
  const refs = (draft.library_refs || []).length
    ? paraFromHtml('المراجع القانونية المستخدمة', { bold: true, size: 24, style: 'WhbSection' }) +
      draft.library_refs
        .map((r) => paraFromHtml(`• ${r.reference || ''}${r.law ? ` — ${r.law}` : ''}`, { size: 20 }))
        .join('')
    : '';
  const bodyXml = `${head}${htmlToWordBody(draft.body)}${refs}`;
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:body>${bodyXml}
<w:sectPr>
  <w:headerReference w:type="default" r:id="rIdHeader"/>
  <w:footerReference w:type="default" r:id="rIdFooter"/>
  <w:pgSz w:w="11906" w:h="16838"/>
  <w:pgMar w:top="${mode === 'blank' ? 1134 : 1900}" w:right="1134" w:bottom="1418" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/>
  <w:bidi/><w:docGrid w:linePitch="312"/>
</w:sectPr>
</w:body></w:document>`;

  const bytes = zipFiles({
    '[Content_Types].xml': CONTENT_TYPES,
    '_rels/.rels': ROOT_RELS,
    'word/document.xml': document,
    'word/styles.xml': STYLES,
    'word/_rels/document.xml.rels': DOC_RELS,
    'word/header1.xml': headerPart,
    'word/footer1.xml': mode === 'blank' ? part('w:ftr', '') : footerXml(o),
  });

  const name = filename || `WHB-draft-${String(draft.id || '').slice(0, 8)}.docx`;
  const ascii = name.replace(/[^\x20-\x7E]/g, '').replace(/["\\]/g, '') || 'WHB-document.docx';
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store',
    },
  });
}
