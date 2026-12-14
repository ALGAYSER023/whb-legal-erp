/**
 * محرك المزامنة والاستيراد الآلي للمكتبة القانونية من المصادر الثمانية.
 *
 * يعمل عند توفر الإنترنت فقط، ويكتب النتيجة في SQLite المحلي ليعمل البحث
 * بلا إنترنت لاحقًا. كل مصدر مستقل: فشله لا يُسقط المزامنة، ويُسجَّل السبب.
 */
import { upsertArticle, upsertDocument, resolveBranchKey } from './library-engine.js';
import { LIB_CATEGORY_NAMES, LEGACY_CATEGORY_MAP } from '../shared/legal-library.js';
import { ENGINE_MESSAGES, loadDesktopEngine } from './server-engine.js';

const UA = 'WHB-Lex-Library-Sync/1.0 (+offline legal library)';
const MAX_PAGES_PER_SOURCE = 6;
const MAX_TEXT = 400000;

let mupdfModule;
const loadMupdf = () =>
  (mupdfModule ??= loadDesktopEngine(() => import('mupdf'), ENGINE_MESSAGES.pdfText));

async function fetchBuffer(url, { timeout = 20000, maxBytes = 12 * 1024 * 1024 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, { headers: { 'user-agent': UA }, signal: controller.signal, redirect: 'follow' });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > maxBytes) return { error: 'الملف أكبر من حد الاستيراد' };
    return { ok: true, bytes: buf, type, url: res.url || url };
  } catch (error) {
    return { error: String(error?.message || error) };
  } finally {
    clearTimeout(timer);
  }
}

/** فك ترميز HTML: أغلب المواقع اليمنية القديمة بـ windows-1256 */
export function decodeHtml(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 2000));
  const charset = /charset=["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase() || '';
  const label = charset.includes('1256') ? 'windows-1256' : charset.includes('8859') ? 'iso-8859-6' : 'utf-8';
  try {
    return new TextDecoder(label, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', raquo: '»', laquo: '«', ndash: '–', mdash: '—' };

export function htmlToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|article|section)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, code) => {
      if (code[0] === '#') {
        const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : all;
      }
      return ENTITIES[code.toLowerCase()] ?? all;
    })
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}

export function extractLinks(html, baseUrl) {
  const out = [];
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const href = m[1].trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) continue;
    let abs;
    try {
      abs = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    const label = htmlToText(m[2]).replace(/\s+/g, ' ').trim();
    out.push({ url: abs, label });
  }
  return out;
}

/**
 * استخراج المواد من نص صفحة قانون: يعتمد على عناوين «المادة (رقم)»
 * ويقبل الأرقام العربية الهندية، ثم يرجع إلى تقسيم الفقرات إن لم يجد عناوين.
 */
export function parseLawText(rawText, fallbackTitle = '') {
  const body = String(rawText || '').replace(/\r/g, '').trim();
  if (!body) return [];
  const re = /(^|\n)\s*(المادة|الماده|مادة|القاعدة|المبدأ|المبدا|البند)\s*[\(\[]?\s*([\u0660-\u06690-9]{1,4})\s*[\)\]]?\s*[:.\-–]?\s*/g;
  const marks = [];
  let m;
  while ((m = re.exec(body))) marks.push({ index: m.index + m[1].length, label: m[2], number: m[3] });
  const toLatin = (s) => String(s).replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  if (marks.length >= 2) {
    const out = [];
    for (let i = 0; i < marks.length; i += 1) {
      const start = marks[i].index;
      const end = i + 1 < marks.length ? marks[i + 1].index : body.length;
      const chunk = body.slice(start, end).trim();
      if (chunk.length < 30) continue;
      out.push({
        number: toLatin(marks[i].number),
        title: chunk.split('\n')[0].replace(/^المادة\s*[\(\[]?[\u0660-\u06690-9]+[\)\]]?/, '').trim().slice(0, 160),
        body: chunk,
      });
      if (out.length >= 600) break;
    }
    return out;
  }
  return body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(looksLikeContent)
    .slice(0, 300)
    .map((p, i) => ({ number: `قسم ${i + 1}`, title: p.split('\n')[0].slice(0, 160), body: p }));
}

/**
 * استبعاد قوائم التنقل والترويسات المكررة: الفقرة الحقيقية جملة طويلة
 * متصلة، لا سطر عنوان بعد سطر.
 */
export function looksLikeContent(paragraph) {
  const value = String(paragraph || '').trim();
  if (value.length < 120) return false;
  const lines = value.split('\n').map((l) => l.trim()).filter(Boolean);
  const shortLines = lines.filter((l) => l.length < 25).length;
  if (lines.length > 3 && shortLines / lines.length > 0.5) return false;
  if ((value.match(/\|/g) || []).length > 4) return false;
  const words = value.split(/\s+/).length;
  return words >= 18;
}

/** نص PDF عبر mupdf (بلا أدوات نظام) — على الموقع يعيد رسالة عربية واضحة */
export async function extractPdfText(bytes) {
  const mupdf = await loadMupdf();
  const doc = mupdf.Document.openDocument(Buffer.from(bytes), 'application/pdf');
  const parts = [];
  const count = Math.min(doc.countPages(), 800);
  for (let i = 0; i < count; i += 1) {
    const page = doc.loadPage(i);
    try {
      const text = page.toStructuredText('preserve-whitespace').asText();
      if (text && text.trim()) parts.push(text.trim());
    } catch {
      /* صفحة مصوّرة — تحتاج OCR من الأرشيف */
    } finally {
      page.destroy?.();
    }
  }
  doc.destroy?.();
  return parts.join('\n\n').slice(0, MAX_TEXT);
}

/** تصنيف تلقائي للمحتوى بحسب الكلمات المفتاحية داخل النص */
export function guessCategory(textValue, allowed = []) {
  const src = String(textValue || '');
  const rules = [
    ['deadlines', /ميعاد|مهلة|المدد|يسقط الحق|خلال\s*[\u0660-\u06690-9]+\s*يوم/],
    ['rules', /قاعدة قضائية|مبدأ|المحكمة العليا|الطعن بالنقض/],
    ['fiqh', /تعليق|دراسة|فقه|رأي|تحليل/],
    ['forms', /نموذج|صيغة|استمارة|عقد بيع|توكيل/],
    ['glossary', /مصطلح|تعريف|معجم/],
    ['guides', /دليل|شرح|كيفية|إجراءات رفع/],
    ['penal', /جريمة|عقوبة|جزائي|الجرائم|قصاص|حبس/],
    ['commercial', /تجاري|شركة|شيك|تاجر|إفلاس/],
    ['civil', /مدني|أحوال شخصية|زواج|طلاق|نفقة|ميراث|التزامات/],
    ['procedure', /مرافعات|تنفيذ|اختصاص|استئناف|دعوى/],
    ['publications', /إصدار|منشور|نشرة|مجلة/],
  ];
  for (const [key, re] of rules) {
    if (re.test(src) && (!allowed.length || allowed.includes(key))) return key;
  }
  return allowed[0] || 'legislation';
}

function titleFromLabel(label, url) {
  const clean = String(label || '').replace(/\s+/g, ' ').trim();
  if (clean.length >= 4 && !/^(المزيد|مزيد|اقرأ|تفاصيل|هنا|عرض)$/.test(clean)) return clean.slice(0, 200);
  try {
    return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '').replace(/[-_]/g, ' ').slice(0, 200) || 'مصدر قانوني';
  } catch {
    return 'مصدر قانوني';
  }
}

/** قراءة صفحة مصدر وإرجاع روابط المحتوى المرشحة */
async function discoverPages(source) {
  const home = await fetchBuffer(source.url);
  if (!home.ok) return { error: home.error || 'تعذّر الوصول إلى المصدر', pages: [] };
  const html = decodeHtml(home.bytes);
  const links = extractLinks(html, home.url || source.url);
  const seen = new Set();
  const pages = [];
  for (const link of links) {
    if (seen.has(link.url) || link.url === source.url) continue;
    if (/\.(jpg|jpeg|png|gif|zip|docx?|xlsx?)$/i.test(link.url)) continue;
    const hay = `${link.label} ${link.url}`;
    const relevant = /قانون|تشريع|لائحة|قاعدة|قواعد|مبدأ|مبادئ|حكم|أحكام|دراسة|بحث|تعميم|نموذج|عقد|دليل|مصطلح|معجم|إصدار|منشور|مكتبة|مادة|جزائية|مدني|تجاري|مرافعات|أحوال|عمل|تحكيم|إثبات|عقوبات|document|law|library|pdf/i.test(hay);
    if (!relevant) continue;
    seen.add(link.url);
    pages.push({ url: link.url, label: link.label || titleFromLabel(link.label, link.url) });
    if (pages.length >= MAX_PAGES_PER_SOURCE) break;
  }
  return { pages, homeUrl: home.url || source.url };
}

/** مزامنة مصدر واحد */
export async function syncLibrarySource(env, source) {
  if (!source) return { error: 'مصدر غير معروف' };
  const discovered = await discoverPages(source);
  if (discovered.error) return { error: discovered.error, added: 0, updated: 0 };
  let added = 0;
  let updated = 0;
  let docs = 0;
  let pages = 0;
  const failures = [];
  /* صفحة المصدر الرئيسية غالبًا قائمة روابط؛ لا تُفهرس إلا إن لم يُعثر على صفحات محتوى */
  const targets = discovered.pages.length
    ? discovered.pages
    : [{ url: discovered.homeUrl, label: source.name }];

  for (const target of targets) {
    const res = await fetchBuffer(target.url);
    if (!res.ok) {
      failures.push(`${target.url}: ${res.error}`);
      continue;
    }
    pages += 1;
    let bodyText = '';
    let mime = res.type || '';
    let fileKey = null;
    let fileName = null;
    if (mime.includes('pdf') || /\.pdf($|\?)/i.test(target.url)) {
      bodyText = await extractPdfText(res.bytes).catch(() => '');
      const key = `library/sync/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.pdf`;
      fileKey = key;
      fileName = titleFromLabel(target.label, target.url) + '.pdf';
      await env.FILES.put(key, res.bytes, { httpMetadata: { contentType: 'application/pdf' } }).catch(() => {});
      mime = 'application/pdf';
    } else {
      bodyText = htmlToText(decodeHtml(res.bytes));
      mime = 'text/html';
    }
    if (bodyText.trim().length < 120) continue;

    const title = titleFromLabel(target.label, target.url);
    /* أخبار الزيارات والاجتماعات ليست مادة قانونية */
    if (/خبر|أخبار|تفقد|اجتماع|فيديو|صور|زيارة|افتتاح|تهنئة|تعزية/.test(title)) continue;
    const parsedArticles = parseLawText(bodyText, title);
    if (!parsedArticles.length) continue;
    const guessed = guessCategory(`${title} ${bodyText.slice(0, 4000)}`, source.categories);
    const categoryKey = resolveBranchKey('', LEGACY_CATEGORY_MAP[guessed] || guessed);
    const doc = await upsertDocument(env, {
      docKey: `sync:${target.url}`,
      title,
      categoryKey,
      kind: /قاعدة|مبدأ/.test(title) ? 'قواعد قضائية' : /نموذج|صيغة/.test(title) ? 'نموذج' : /دراسة|بحث|تعليق/.test(title) ? 'دراسة' : 'قانون',
      source: source.name,
      sourceUrl: target.url,
      fileName,
      mime,
      fileKey,
      chars: bodyText.length,
      origin: 'sync',
    });
    if (doc.created) docs += 1;
    for (const [i, part] of parsedArticles.entries()) {
      const r = await upsertArticle(env, {
        docId: doc.id,
        categoryKey,
        number: part.number,
        title: part.title || `${title} — ${LIB_CATEGORY_NAMES[categoryKey] || ''}`,
        body: part.body,
        keywords: title,
        origin: 'sync',
        sortOrder: i,
      });
      if (r.updated) updated += 1;
      else added += 1;
    }
  }
  const message = [
    `${pages} صفحة`,
    `${docs} مستند جديد`,
    `${added} مادة مضافة`,
    `${updated} محدّثة`,
    failures.length ? `${failures.length} تعذّر جلبها` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  return { added, updated, docs, pages, failures: failures.slice(0, 5), message };
}

/** مزامنة كل المصادر (تُستدعى من المسار الإداري) */
export async function syncAllSources(env, sources) {
  const results = [];
  for (const source of sources) results.push({ source: source.key, ...(await syncLibrarySource(env, source)) });
  return results;
}
