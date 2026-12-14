/**
 * قسم «التوثيق والمحررات وعقود الزواج» — أمناء شرعيون ومكاتب شاملة.
 * كل محرر يُرقّم تسلسليًا، ويُربط بنسخته الضوئية المقفلة (OCR عند الطلب)،
 * ويُطبع بترويسة المكتب/الأمين الشرعي من إعدادات المكتب.
 */
import { readOffice, letterheadDocumentHtml, esc } from './letterhead.js';
import { arabicTagged, maxSerial, searchVariants, yearPatterns } from './arabic-number.js';
import { trialGate } from './trial.js';
import { recognizeStoredFile } from './arc-engine.js';
import { engineMessage } from './server-engine.js';
import {
  NOTARY_CATEGORIES,
  NOTARY_TYPES,
  NOTARY_TEMPLATES,
  notaryTemplate,
} from '../shared/notary.js';

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const stamp = () => new Date().toISOString();
const today = () => stamp().slice(0, 10);
const text = (v, max = 1000) => String(v ?? '').trim().slice(0, max);
const num = (v) => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export const NOTARY_FIELDS = [
  'category',
  'doc_type',
  'registry_no',
  'doc_date',
  'party_a_name',
  'party_a_id',
  'party_a_phone',
  'party_b_name',
  'party_b_id',
  'party_b_phone',
  'property_desc',
  'boundaries',
  'area_value',
  'area_unit',
  'amount',
  'amount_currency',
  'amount_words',
  'witnesses',
  'husband_name',
  'wife_name',
  'guardian_name',
  'mahr_advance',
  'mahr_deferred',
  'conditions',
  'notes',
  'file_key',
  'file_name',
  'file_mime',
  'file_size',
  'status',
];

const NUMERIC = new Set(['area_value', 'amount', 'mahr_advance', 'mahr_deferred', 'file_size']);

function clean(body = {}) {
  const values = {};
  for (const key of NOTARY_FIELDS) {
    if (!(key in body)) continue;
    if (NUMERIC.has(key)) values[key] = num(body[key]);
    else values[key] = text(body[key], key === 'ocr_text' ? 200000 : 2000);
  }
  if ('category' in values && !NOTARY_CATEGORIES.some((c) => c.id === values.category)) {
    delete values.category;
  }
  if ('area_unit' in values && !values.area_unit) values.area_unit = 'متر';
  if ('amount_currency' in values && !values.amount_currency) values.amount_currency = 'YER';
  return values;
}

async function nextNumber(env) {
  const year = new Date().getFullYear();
  const last = await maxSerial(env, 'notary_docs', 'doc_number', yearPatterns(year));
  return arabicTagged('و', year, last + 1, 4);
}

function canRead(perms) {
  return perms.modules.includes('notary');
}

function canWrite(perms) {
  return perms.canWrite('notary') && perms.canEdit !== false;
}

async function list(env, url) {
  const q = text(url.searchParams.get('q'), 200);
  const category = text(url.searchParams.get('category'), 40);
  const where = [];
  const binds = [];
  if (category && NOTARY_CATEGORIES.some((c) => c.id === category)) {
    where.push('category = ?');
    binds.push(category);
  }
  if (q) {
    const variants = searchVariants(q);
    where.push(
      '(' +
        variants
          .map(
            () => `(doc_number LIKE ? OR registry_no LIKE ? OR doc_type LIKE ? OR party_a_name LIKE ? OR party_b_name LIKE ?
        OR husband_name LIKE ? OR wife_name LIKE ? OR property_desc LIKE ? OR witnesses LIKE ? OR ocr_text LIKE ?)`
          )
          .join(' OR ') +
        ')'
    );
    for (const variant of variants) {
      const like = `%${variant}%`;
      for (let i = 0; i < 10; i += 1) binds.push(like);
    }
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 100, 1), 200);
  const rows = await env.DB.prepare(
    `SELECT id, doc_number, category, doc_type, registry_no, doc_date, party_a_name, party_b_name,
            husband_name, wife_name, amount, amount_currency, status, file_key, file_name,
            ocr_status, locked, created_at
       FROM notary_docs ${clause}
      ORDER BY doc_date DESC, created_at DESC LIMIT ${limit}`
  )
    .bind(...binds)
    .all();
  const counts = await env.DB.prepare(
    `SELECT category, COUNT(*) AS n FROM notary_docs GROUP BY category`
  ).all();
  return ok({
    items: rows.results || [],
    counts: Object.fromEntries((counts.results || []).map((r) => [r.category, Number(r.n) || 0])),
    categories: NOTARY_CATEGORIES,
    types: NOTARY_TYPES,
    templates: NOTARY_TEMPLATES,
  });
}

function docBodyHtml(doc) {
  const rows = [
    ['نوع المحرر', doc.doc_type],
    ['رقم السجل / القيد لدى الأمين', doc.registry_no],
    ['تاريخ التحرير', doc.doc_date],
    ['الطرف الأول / البائع أو المتصرّف', doc.party_a_name],
    ['رقم هوية الطرف الأول', doc.party_a_id],
    ['الطرف الثاني / المشتري أو المتصرّف له', doc.party_b_name],
    ['رقم هوية الطرف الثاني', doc.party_b_id],
    ['وصف العين والحدود', [doc.property_desc, doc.boundaries].filter(Boolean).join(' — ')],
    ['المساحة', doc.area_value ? `${doc.area_value} ${doc.area_unit || 'متر'}` : ''],
    ['الثمن / القيمة', doc.amount != null ? `${doc.amount} ${doc.amount_currency || 'YER'}` : ''],
    ['الثمن كتابةً', doc.amount_words],
    ['الزوج', doc.husband_name],
    ['الزوجة', doc.wife_name],
    ['الولي', doc.guardian_name],
    ['المهر المعجّل', doc.mahr_advance != null ? String(doc.mahr_advance) : ''],
    ['المهر المؤجّل', doc.mahr_deferred != null ? String(doc.mahr_deferred) : ''],
    ['الشروط', doc.conditions],
    ['الشهود', doc.witnesses],
    ['ملاحظات', doc.notes],
  ].filter(([, v]) => v !== '' && v != null);
  return `<h2 style="text-align:center;margin:0 0 14px">${esc(doc.doc_type || 'محرر شرعي')}</h2>
    <p style="text-align:center;color:#5b6577;font-size:12px">رقم المحرر: ${esc(doc.doc_number || '—')}</p>
    <table style="width:100%;border-collapse:collapse;font-size:13px">
      ${rows
        .map(
          ([label, value]) =>
            `<tr><th style="text-align:right;width:34%;padding:7px;border:1px solid #d8dee8;background:#f7f9fc">${esc(
              label
            )}</th><td style="padding:7px;border:1px solid #d8dee8">${esc(value)}</td></tr>`
        )
        .join('')}
    </table>
    <p style="margin-top:28px">حُرِّر هذا المحرر لدى المكتب/الأمين الشرعي الموقّع أدناه، وأُثبت بمحضر رسمي بعد تلاوته على الأطراف والشهود.</p>
    <div style="display:flex;justify-content:space-between;margin-top:46px;font-size:13px">
      <span>الطرف الأول: ....................</span>
      <span>الطرف الثاني: ....................</span>
      <span>الأمين الشرعي: ....................</span>
    </div>`;
}

function blankTemplateHtml(template) {
  return `<h2 style="text-align:center">${esc(template.title)}</h2>
    <p>رقم السجل: .................... التاريخ: ....................</p>
    <p>الطرف الأول: ............................................................</p>
    <p>الطرف الثاني: ............................................................</p>
    <p>موضوع المحرر: ${esc(template.hint)}</p>
    <p style="line-height:2.2">وقد جرى الاتفاق والتراضي بين الطرفين على ما هو مبين أعلاه، وتعهدا بتنفيذ ما يترتب عليه شرعًا وقانونًا، وتحرر هذا المحرر على نسختين بيد كل طرف نسخة للعمل بموجبها عند اللزوم.</p>
    <p>الشهود: 1) .................... 2) ....................</p>
    <div style="display:flex;justify-content:space-between;margin-top:40px">
      <span>الطرف الأول</span><span>الطرف الثاني</span><span>الأمين الشرعي / المكتب</span>
    </div>`;
}

async function printDoc(env, doc) {
  const office = await readOffice(env);
  return letterheadDocumentHtml({
    office,
    title: `${doc.doc_type || 'محرر'} ${doc.doc_number || ''}`.trim(),
    bodyHtml: docBodyHtml(doc),
    autoPrint: true,
    hideActions: true,
  });
}

export async function handleNotaryRoutes({ request, env, url, path, method, seg, user, perms, sameOrigin }) {
  if (!path.startsWith('/api/notary')) return null;
  if (!canRead(perms)) return fail('لا تملك صلاحية قسم التوثيق', 403);

  /* ---- القوالب الجاهزة ---- */
  if (path === '/api/notary/templates' && method === 'GET') {
    return ok({ templates: NOTARY_TEMPLATES, categories: NOTARY_CATEGORIES, types: NOTARY_TYPES });
  }

  if (seg[2] === 'templates' && seg[3] && seg[4] === 'print' && method === 'GET') {
    const template = notaryTemplate(seg[3]);
    if (!template) return fail('القالب غير موجود', 404);
    const office = await readOffice(env);
    return new Response(
      letterheadDocumentHtml({
        office,
        title: template.title,
        bodyHtml: blankTemplateHtml(template),
        autoPrint: true,
        hideActions: true,
      }),
      { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
    );
  }

  if (path === '/api/notary/next-number' && method === 'GET') {
    return ok({ doc_number: await nextNumber(env) });
  }

  /* ---- القائمة والإنشاء ---- */
  if (path === '/api/notary' && method === 'GET') return list(env, url);

  if (path === '/api/notary' && method === 'POST') {
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    if (!canWrite(perms)) return fail('صلاحيتك للقراءة فقط — لا إنشاء محررات', 403);
    const gate = await trialGate(env);
    if (gate) return gate;
    const body = await request.json().catch(() => ({}));
    const values = clean(body);
    if (!values.doc_type) return fail('نوع المحرر مطلوب');
    if (!values.doc_date) values.doc_date = today();
    if (!values.category) {
      values.category = NOTARY_TYPES.marriage.includes(values.doc_type) ? 'marriage' : 'deed';
    }
    if (values.category === 'marriage' && !values.husband_name && !values.wife_name) {
      return fail('أدخل بيانات الزوج أو الزوجة على الأقل');
    }
    const id = crypto.randomUUID();
    const docNumber = await nextNumber(env);
    const at = stamp();
    await env.DB.prepare(
      `INSERT INTO notary_docs (id, doc_number, category, doc_type, registry_no, doc_date,
        party_a_name, party_a_id, party_a_phone, party_b_name, party_b_id, party_b_phone,
        property_desc, boundaries, area_value, area_unit, amount, amount_currency, amount_words,
        witnesses, husband_name, wife_name, guardian_name, mahr_advance, mahr_deferred,
        conditions, notes, status, file_key, file_name, file_mime, file_size,
        ocr_text, ocr_status, locked, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        id,
        docNumber,
        values.category || 'deed',
        values.doc_type,
        values.registry_no || '',
        values.doc_date,
        values.party_a_name || '',
        values.party_a_id || '',
        values.party_a_phone || '',
        values.party_b_name || '',
        values.party_b_id || '',
        values.party_b_phone || '',
        values.property_desc || '',
        values.boundaries || '',
        values.area_value,
        values.area_unit || 'متر',
        values.amount,
        values.amount_currency || 'YER',
        values.amount_words || '',
        values.witnesses || '',
        values.husband_name || '',
        values.wife_name || '',
        values.guardian_name || '',
        values.mahr_advance,
        values.mahr_deferred,
        values.conditions || '',
        values.notes || '',
        values.status || 'موثّق',
        values.file_key || '',
        values.file_name || '',
        values.file_mime || '',
        values.file_size || 0,
        '',
        values.file_key ? 'pending' : 'none',
        values.file_key ? 1 : 0,
        user.id,
        at,
        at
      )
      .run();
    const row = await env.DB.prepare('SELECT * FROM notary_docs WHERE id = ?').bind(id).first();
    return ok({ item: row }, 201);
  }

  const id = seg[2];
  if (!id || seg[3]) {
    /* /api/notary/:id/ocr و /print */
    if (seg[3] === 'ocr' && method === 'POST') {
      if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
      if (!canWrite(perms)) return fail('صلاحيتك للقراءة فقط', 403);
      const doc = await env.DB.prepare('SELECT * FROM notary_docs WHERE id = ?').bind(id).first();
      if (!doc) return fail('المحرر غير موجود', 404);
      if (!doc.file_key) return fail('لا توجد نسخة ضوئية لهذا المحرر', 422);
      try {
        const result = await recognizeStoredFile(env, {
          fileKey: doc.file_key,
          mime: doc.file_mime,
          fileName: doc.file_name,
        });
        await env.DB.prepare(
          `UPDATE notary_docs SET ocr_text = ?, ocr_status = 'ocr', locked = 1, updated_at = ? WHERE id = ?`
        )
          .bind(result.text, stamp(), id)
          .run();
        return ok({ ok: true, text: result.text, pages: result.pages });
      } catch (error) {
        await env.DB.prepare("UPDATE notary_docs SET ocr_status = 'failed', updated_at = ? WHERE id = ?")
          .bind(stamp(), id)
          .run()
          .catch(() => {});
        return fail(
          error?.status === 404
            ? 'ملف المحرر غير موجود في المخزن'
            : engineMessage(error, 'تعذّرت القراءة الضوئية لهذا المحرر'),
          error?.status || 503
        );
      }
    }

    if (seg[3] === 'print' && method === 'GET') {
      const doc = await env.DB.prepare('SELECT * FROM notary_docs WHERE id = ?').bind(id).first();
      if (!doc) return fail('المحرر غير موجود', 404);
      return new Response(await printDoc(env, doc), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    return null;
  }

  /* ---- تفاصيل / تعديل / حذف ---- */
  if (method === 'GET') {
    const doc = await env.DB.prepare('SELECT * FROM notary_docs WHERE id = ?').bind(id).first();
    return doc ? ok({ item: doc }) : fail('المحرر غير موجود', 404);
  }

  if (method === 'PATCH') {
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    if (!canWrite(perms)) return fail('صلاحيتك للقراءة فقط', 403);
    const doc = await env.DB.prepare('SELECT * FROM notary_docs WHERE id = ?').bind(id).first();
    if (!doc) return fail('المحرر غير موجود', 404);
    if (doc.locked) {
      return fail('المحرر مقفل للقراءة فقط بعد أرشفته — لا يمكن تعديله', 423);
    }
    const body = await request.json().catch(() => ({}));
    const values = clean(body);
    if (values.category && !NOTARY_CATEGORIES.some((c) => c.id === values.category)) delete values.category;
    const keys = Object.keys(values);
    if (!keys.length) return fail('لا توجد بيانات للتعديل');
    await env.DB.prepare(
      `UPDATE notary_docs SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`
    )
      .bind(...keys.map((k) => values[k] ?? ''), stamp(), id)
      .run();
    const row = await env.DB.prepare('SELECT * FROM notary_docs WHERE id = ?').bind(id).first();
    return ok({ item: row });
  }

  if (method === 'DELETE') {
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    if (user.role !== 'admin') return fail('حذف المحررات للمدير فقط', 403);
    const doc = await env.DB.prepare('SELECT locked FROM notary_docs WHERE id = ?').bind(id).first();
    if (!doc) return fail('المحرر غير موجود', 404);
    if (doc.locked) return fail('المحرر مقفل للقراءة فقط — لا يمكن حذفه', 423);
    await env.DB.prepare('DELETE FROM notary_docs WHERE id = ?').bind(id).run();
    return ok({ ok: true });
  }

  return null;
}
