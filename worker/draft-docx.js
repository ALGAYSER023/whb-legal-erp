/**
 * تصدير العرائض والمذكرات كملف Word (.docx) حقيقي.
 *
 * Word نفسه يتولّى تشكيل الحروف العربية واتصالها، فنُصدّر متنًا عربيًا خالصًا
 * (RTL + محاذاة ضبط + خط عربي) مع ترويسة وتذييل بيانات المكتب وترقيم صفحات
 * تلقائي (PAGE / NUMPAGES) حتى يكون الملف قابلًا للتحرير في Word.
 */
import { ZipArchive } from 'archiver';
import { readOffice } from './letterhead.js';
import { normalizeOffice, sanitizeDocumentHtml } from '../shared/letterhead-theme.js';

const xml = (v) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const FONT = 'Amiri';

function run(text, { bold = false, italic = false, underline = false, highlight = false, size = 26 } = {}) {
  if (!text) return '';
  const rpr = [
    `<w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>`,
    bold ? '<w:b/><w:bCs/>' : '',
    italic ? '<w:i/><w:iCs/>' : '',
    underline ? '<w:u w:val="single"/>' : '',
    highlight ? '<w:highlight w:val="yellow"/>' : '',
    `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`,
    '<w:rtl/>',
  ]
    .filter(Boolean)
    .join('');
  return String(text)
    .split('\n')
    .map(
      (line, i) =>
        `${i ? '<w:r><w:br/></w:r>' : ''}<w:r><w:rPr>${rpr}</w:rPr><w:t xml:space="preserve">${xml(line)}</w:t></w:r>`
    )
    .join('');
}

/** فقرة Word من HTML مبسّط (b/strong/i/em/u/mark/br) */
function paraFromHtml(html, { align = 'both', bold = false, size = 26, style = '' } = {}) {
  const tokens = String(html).split(/(<[^>]+>)/g).filter((t) => t !== '');
  const runs = [];
  let flags = { bold, italic: false, underline: false, highlight: false };
  for (const token of tokens) {
    if (token.startsWith('<')) {
      const m = token.match(/^<\/?\s*([a-z0-9]+)/i);
      const tag = (m?.[1] || '').toLowerCase();
      const closing = /^<\//.test(token);
      const on = !closing;
      if (tag === 'b' || tag === 'strong') flags.bold = on || bold;
      else if (tag === 'i' || tag === 'em') flags.italic = on;
      else if (tag === 'u') flags.underline = on;
      else if (tag === 'mark') flags.highlight = on;
      else if (tag === 'br') runs.push('<w:r><w:br/></w:r>');
      continue;
    }
    runs.push(run(token, { ...flags, size }));
  }
  const ppr = [
    `<w:pStyle w:val="${style || 'WhbBody'}"/>`,
    `<w:jc w:val="${align}"/>`,
    '<w:bidi/>',
    '<w:spacing w:after="140" w:line="360" w:lineRule="auto"/>',
  ].join('');
  return `<w:p><w:pPr>${ppr}</w:pPr>${runs.join('')}</w:p>`;
}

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

  const out = [];
  const blocks = body.match(/<(h[1-4]|p|li|blockquote)[^>]*>[\s\S]*?<\/\1>|<hr\s*\/?>/gi) || [];
  const source = blocks.length ? blocks : [`<p>${body}</p>`];
  for (const block of source) {
    if (/^<hr/i.test(block)) {
      out.push(
        '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="C1A24E"/></w:pBdr></w:pPr></w:p>'
      );
      continue;
    }
    const tag = block.match(/^<([a-z0-9]+)/i)?.[1]?.toLowerCase() || 'p';
    const inner = block.replace(/^<[^>]+>/, '').replace(/<\/[^>]+>$/, '');
    const isSectionHead = /class="[^"]*section-head/.test(block);
    if (tag === 'h1') out.push(paraFromHtml(inner, { align: 'center', bold: true, size: 34, style: 'WhbTitle' }));
    else if (tag === 'h2') out.push(paraFromHtml(inner, { bold: true, size: 30, style: 'WhbHeading1' }));
    else if (tag === 'h3' || isSectionHead)
      out.push(paraFromHtml(inner, { bold: true, size: 28, style: 'WhbSection' }));
    else if (tag === 'li') out.push(paraFromHtml('• ' + inner, { align: 'both' }));
    else if (tag === 'blockquote') out.push(paraFromHtml(inner, { bold: true, align: 'both' }));
    else if (/text-align:\s*center/.test(block)) out.push(paraFromHtml(inner, { align: 'center' }));
    else out.push(paraFromHtml(inner, { align: 'both' }));
  }
  return out.join('');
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

function headerXml(office) {
  const o = normalizeOffice(office);
  const line = (t, { bold = false, size = 20, color = '0D1F42', align = 'center', border = false } = {}) =>
    `<w:p><w:pPr><w:jc w:val="${align}"/><w:bidi/>${border ? '<w:pBdr><w:bottom w:val="double" w:sz="6" w:space="2" w:color="C1A24E"/></w:pBdr>' : ''}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/>${bold ? '<w:b/><w:bCs/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:rtl/></w:rPr><w:t xml:space="preserve">${xml(t)}</w:t></w:r></w:p>`;
  const parts = [
    line(o.name, { bold: true, size: 34 }),
    o.specialties ? line(o.specialties, { size: 18, color: '7D6631' }) : '',
    o.nameEn ? line(o.nameEn, { size: 20, color: '1C3F7D', border: true }) : line(' ', { border: true }),
  ];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${parts.join('')}</w:hdr>`;
}

function footerXml(office) {
  const o = normalizeOffice(office);
  const line = (t, size = 16) =>
    `<w:p><w:pPr><w:jc w:val="center"/><w:bidi/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${FONT}" w:hAnsi="${FONT}" w:cs="${FONT}"/><w:color w:val="5B6577"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:rtl/></w:rPr><w:t xml:space="preserve">${xml(t)}</w:t></w:r></w:p>`;
  const l1 = [o.address, o.phone ? `هاتف: ${o.phone}` : '', o.whatsapp ? `واتساب: ${o.whatsapp}` : '']
    .filter(Boolean)
    .join(' | ');
  const l2 = [
    o.email ? `البريد الإلكتروني: ${o.email}` : '',
    o.website ? `الموقع الإلكتروني: ${o.website.replace(/^https?:\/\//, '')}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  const page =
    `<w:p><w:pPr><w:jc w:val="center"/><w:bidi/><w:pBdr><w:top w:val="single" w:sz="4" w:color="C1A24E"/></w:pBdr></w:pPr>` +
    `<w:r><w:rPr><w:sz w:val="16"/><w:szCs w:val="16"/><w:rtl/></w:rPr><w:t>الصفحة </w:t></w:r>` +
    `<w:fldSimple w:instr=" PAGE "><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple>` +
    `<w:r><w:rPr><w:sz w:val="16"/><w:rtl/></w:rPr><w:t> من </w:t></w:r>` +
    `<w:fldSimple w:instr=" NUMPAGES "><w:r><w:rPr><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple>` +
    `</w:p>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${[l1 ? line(l1) : '', l2 ? line(l2) : '', page].join('')}</w:ftr>`;
}

function zipFiles(files) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on('data', (c) => chunks.push(c));
    archive.on('end', () => resolve(new Uint8Array(Buffer.concat(chunks))));
    archive.on('error', reject);
    for (const [name, content] of Object.entries(files)) archive.append(content, { name });
    archive.finalize();
  });
}

/** يبني ملف .docx ويعيد Response جاهزًا للتنزيل */
export async function docxResponse(draft, office, { filename } = {}) {
  const o = normalizeOffice(office);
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
  <w:pgMar w:top="1418" w:right="1134" w:bottom="1418" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/>
  <w:bidi/><w:docGrid w:linePitch="312"/>
</w:sectPr>
</w:body></w:document>`;

  const bytes = await zipFiles({
    '[Content_Types].xml': CONTENT_TYPES,
    '_rels/.rels': ROOT_RELS,
    'word/document.xml': document,
    'word/styles.xml': STYLES,
    'word/_rels/document.xml.rels': DOC_RELS,
    'word/header1.xml': headerXml(o),
    'word/footer1.xml': footerXml(o),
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
