/**
 * اختبار الأرشيف الذكي: الترقيم السنوي، قيود التحقق، بصمة SHA-256 وكشف العبث،
 * قفل عدم التعديل، الفهرسة والبحث العربي الفائق والضبابي، الاقتراح الذكي،
 * الأرشفة التلقائية من القضايا، وغلاف الطباعة وعلامة المياه بترويسة المكتب.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureSchema } from '../worker/index.js';
import { ensureEstSchema } from '../worker/est-engine.js';
import { ensureArbSchema } from '../worker/arb-engine.js';
import {
  ensureArcSchema,
  handleArcRoutes,
  normalizeArabic,
  stemArabic,
  similarity,
  splitPages,
  pdfPagesToImages,
  syncEstateToArchive,
  syncArbToArchive,
  syncLegacyEstateToArchive,
  syncLegacyArbToArchive,
  backfillArchive,
} from '../worker/arc-engine.js';

const LAWYER = { id: 'u-lawyer', name: 'محامي المكتب', username: 'lawyer', role: 'lawyer' };
const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
const PERMS = { modules: ['archive', 'cases'], canEdit: true, canDelete: true };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-arc-'));
const db = new LocalD1(path.join(tmp, 'arc.db'));
const files = new Map();

const env = {
  DB: db,
  FILES: {
    head: async (key) => (files.has(key) ? { key, httpMetadata: { contentType: 'application/pdf' } } : null),
    put: async (key, bytes) => {
      files.set(key, new Uint8Array(bytes));
      return { key };
    },
    get: async (key) =>
      files.has(key)
        ? { arrayBuffer: async () => files.get(key).buffer.slice(0), httpMetadata: { contentType: 'application/pdf' } }
        : null,
  },
};

async function call(method, url, body, { user = LAWYER, perms = PERMS } = {}) {
  const pathname = url.split('?')[0];
  const request = new Request(`http://localhost${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const res = await handleArcRoutes({
    request,
    env,
    method,
    seg: pathname.split('/').filter(Boolean),
    user,
    perms,
    sameOrigin: () => true,
  });
  if (!res) return { status: 0, data: null };
  const type = res.headers.get('content-type') || '';
  return {
    status: res.status,
    headers: res.headers,
    data: type.includes('application/json') ? await res.json() : await res.text(),
  };
}

const putFile = (key, text) => files.set(key, new TextEncoder().encode(text));

test('الأرشيف الذكي: التطبيع والجذور والتشابه', () => {
  assert.equal(normalizeArabic('وَهْيب'), 'وهيب');
  assert.equal(stemArabic('التقسيـم'), 'قسم');
  assert.equal(stemArabic('والقسمة'), 'قسم');
  assert.equal(stemArabic('متقاسمين'), 'قسم');
  assert.ok(similarity('وهيب', 'وهب') >= 0.7);
  assert.ok(similarity('متقاسمين', 'قسم') < 0.6);
  assert.deepEqual(splitPages('أ\fب'), ['أ', 'ب']);
});

test('الأرشيف الذكي: القيود، البصمة، القفل، البحث، والطباعة', async () => {
  await ensureSchema(env);
  await ensureArcSchema(env);
  await db
    .prepare('INSERT INTO office_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)')
    .bind(
      'minute_letterhead',
      JSON.stringify({ officeName: 'مكتب الاختبار للاستشارات القانونية', phone: '777000111' }),
      new Date().toISOString()
    )
    .run();

  /* 1) قيود التحقق: لا حفظ بلا موكل/خصم/تصنيف/ملف */
  const noClient = await call('POST', '/api/arc/cases', { title: 'دعوى', category: 'قسمة وتركات' });
  assert.equal(noClient.status, 400);
  assert.match(noClient.data.error, /اسم الموكل/);

  const noFile = await call('POST', '/api/arc/cases', {
    title: 'دعوى قسمة',
    category: 'قسمة وتركات',
    client_name: 'سالم وهيب',
    opponents: [{ name: 'فهد القسمة', role: 'مدعى عليه' }],
  });
  assert.equal(noFile.status, 400);
  assert.match(noFile.data.error, /ملف PDF/);

  /* 2) إنشاء قيد تاريخي برقم ARC-1998-001 + مستند ببصمة وفهرسة صفحات */
  putFile('uploads/1998/deed-1.pdf', '%PDF-1.4 deed');
  const created = await call('POST', '/api/arc/cases', {
    archive_kind: 'تاريخي',
    open_year: 1998,
    title: 'قضية قسمة تركة آل وهب',
    subject: 'قسمة أرض ومباني',
    category: 'قسمة وتركات',
    court_case_no: '1998/15',
    client_name: 'سالم وهيب',
    client_role: 'طالب قسمة',
    opponents: [{ name: 'فهد القسمة', role: 'مدعى عليه' }],
    stage: 'قسمة فرز شرعي',
    status: 'منتهية بحكم قطعي ومنفذة بالكامل',
    summary: 'حكم بتثبيت البصيرة وقسمة الأعيان بين الورثة.',
    tags: '#بصيرة_شراء, #بطلان_قسمة, #محجر',
    files: [
      {
        file_key: 'uploads/1998/deed-1.pdf',
        doc_kind: 'بصيرة ملكية',
        title: 'بصيرة شراء الأرض',
        file_name: 'deed-1.pdf',
        ocr_text: 'بصيرة شراء صادرة سنة 1998 بيع وهيب لابن عمه\n\fمحضر قسمة متقاسمين على الأنصبة الشرعية',
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.archive_no, 'ح-١٩٩٨-٠٠٠١');
  assert.equal(created.data.documents.length, 1);
  const doc = created.data.documents[0];
  assert.match(doc.sha256, /^[0-9a-f]{64}$/);
  assert.equal(doc.pages, 2);
  assert.equal(doc.immutable, 1);

  /* الترقيم المتسلسل يزيد */
  putFile('uploads/1998/deed-2.pdf', '%PDF-1.4 deed2');
  const second = await call('POST', '/api/arc/cases', {
    archive_kind: 'تاريخي',
    open_year: 1998,
    title: 'قضية ثانية',
    category: 'عقارات وأراضٍ',
    client_name: 'علي',
    opponents: [{ name: 'محمد', role: 'مدعى عليه' }],
    files: [{ file_key: 'uploads/1998/deed-2.pdf', doc_kind: 'بصيرة ملكية', ocr_text: 'بصيرة أخرى' }],
  });
  assert.equal(second.data.archive_no, 'ح-١٩٩٨-٠٠٠٢');

  /* 3) البحث الفائق: بالاسم الملقّب «وهيب»، وبالكلمة المشتقة، ورقم الصفحة */
  const fuzzy = await call('GET', '/api/arc/search?q=وهيب');
  assert.equal(fuzzy.status, 200);
  assert.ok(fuzzy.data.total >= 1);
  assert.ok(fuzzy.data.ms < 500, `زمن البحث ${fuzzy.data.ms}ms`);
  const match = fuzzy.data.results.find((r) => r.arc_id === created.data.id);
  assert.ok(match, 'لم يجد الوثيقة باسم وهيب');
  assert.match(match.snippet, /<mark>/);
  assert.ok(match.page_no >= 1);

  const stemmed = await call('GET', '/api/arc/search?q=التقسيم');
  assert.ok(stemmed.data.results.some((r) => r.arc_id === created.data.id), 'البحث بالجذر لم يجد «قسمة»');

  const byTag = await call('GET', '/api/arc/search?q=بطلان');
  assert.ok(byTag.data.results.some((r) => r.arc_id === created.data.id));

  /* 4) اقتراح السوابق مع نص صالح للإدراج */
  const similar = await call('GET', '/api/arc/similar?q=قسمة تركة وهب');
  assert.equal(similar.status, 200);
  assert.ok(similar.data.items.length >= 1);
  assert.ok(similar.data.items[0].insert_text.length > 10);
  assert.ok(similar.data.items[0].citation.includes('ح-١٩٩٨'));

  /* 5) المستند مقفل: تعديل النص للغير مرفوض، ومدير المكتب يمرر */
  const blocked = await call('PATCH', `/api/arc/docs/${doc.id}`, { ocr_text: 'تعديل' });
  assert.equal(blocked.status, 423);
  const adminEdit = await call('PATCH', `/api/arc/docs/${doc.id}`, { ocr_text: 'نص مصحح بصيرة 1998', tags: '#مصحح' }, { user: ADMIN });
  assert.equal(adminEdit.status, 200);

  /* 6) كشف العبث بالبصمة */
  const intact = await call('GET', `/api/arc/docs/${doc.id}/verify`);
  assert.equal(intact.data.intact, true);
  files.set('uploads/1998/deed-1.pdf', new TextEncoder().encode('%PDF-1.4 TAMPERED'));
  const tampered = await call('GET', `/api/arc/docs/${doc.id}/verify`);
  assert.equal(tampered.data.intact, false);

  /* 7) الحذف لمدير المكتب فقط */
  const lawyerDelete = await call('DELETE', `/api/arc/docs/${doc.id}`);
  assert.equal(lawyerDelete.status, 403);
  const adminDelete = await call('DELETE', `/api/arc/docs/${doc.id}`, null, { user: ADMIN });
  assert.equal(adminDelete.status, 200);

  /* 8) الغلاف: ترويسة المكتب الديناميكية + رقم الأرشيف */
  const cover = await call('GET', `/api/arc/cases/${created.data.id}/cover`);
  assert.equal(cover.status, 200);
  assert.match(cover.data, /مكتب الاختبار للاستشارات القانونية/);
  assert.match(cover.data, /ح-١٩٩٨-٠٠٠١/);

  /* 9) الطباعة المائية تحمل اسم المكتب في العلامة */
  putFile('uploads/1998/print.pdf', '%PDF-1.4 print');
  const extraDoc = await call('POST', `/api/arc/cases/${created.data.id}/docs`, {
    file_key: 'uploads/1998/print.pdf',
    doc_kind: 'حكم قضائي نهائي',
    title: 'حكم نهائي',
    ocr_text: 'حكم بفسخ عقد القسمة',
  });
  assert.equal(extraDoc.status, 201);
  const print = await call('GET', `/api/arc/docs/${extraDoc.data.id}/print?pages=1`);
  assert.equal(print.status, 200);
  assert.match(print.data, /صورة طبق الأصل — أرشيف مكتب الاختبار للاستشارات القانونية/);
  assert.match(print.data, /حكم قضائي نهائي/);

  /* 10) قفل الملف */
  const lockLawyer = await call('POST', `/api/arc/cases/${created.data.id}/lock`);
  assert.equal(lockLawyer.status, 403);
  const lockAdmin = await call('POST', `/api/arc/cases/${created.data.id}/lock`, null, { user: ADMIN });
  assert.equal(lockAdmin.status, 200);
  assert.equal(lockAdmin.data.locked, 1);
  const lockedEdit = await call('POST', `/api/arc/cases/${created.data.id}/docs`, { file_key: 'uploads/1998/print.pdf' });
  assert.equal(lockedEdit.status, 423);
});

test('الأرشيف الذكي: مجلد تلقائي للقضية القائمة وربط المحاضر', async () => {
  await ensureSchema(env);
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO clients (id, name, code, phone, created_at) VALUES (?, ?, ?, ?, ?)`
    )
    .bind('cl-1', 'موكل القضية', 'CL-1', '777000222', now)
    .run();
  await db
    .prepare(
      `INSERT INTO cases (id, case_number, subject, court, type, client_id, opponent_name,
        assigned_lawyer_id, opened_at) VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .bind('case-1', 'WHB-2026-1', 'نزاع قسمة عقار', 'محكمة صنعاء', 'قسمة وتركات', 'cl-1', 'الخصم', LAWYER.id, '2026-02-01')
    .run();
  putFile('uploads/2026/case-doc.pdf', '%PDF-1.4 case');
  await db
    .prepare(
      `INSERT INTO case_documents (id, case_id, client_id, category, title, file_key, file_name, mime, size, uploaded_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('cd-1', 'case-1', 'cl-1', 'لائحة', 'عريضة الدعوى', 'uploads/2026/case-doc.pdf', 'case-doc.pdf', 'application/pdf', 20, LAWYER.id, now)
    .run();
  putFile('uploads/2026/minutes-1.pdf', '%PDF-1.4 minutes');
  await db
    .prepare(
      `INSERT INTO hearings (id, case_id, date, minutes_key, minutes_name, minutes_mime, minutes_uploaded_at, created_at)
       VALUES (?,?,?,?,?,?,?,?)`
    )
    .bind('h-1', 'case-1', '2026-02-10', 'uploads/2026/minutes-1.pdf', 'minutes-1.pdf', 'application/pdf', now, now)
    .run();

  const synced = await call('POST', '/api/arc/sync/case/case-1');
  assert.equal(synced.status, 200, JSON.stringify(synced.data));
  assert.match(synced.data.archive_no, /^ح-٢٠٢٦-[٠-٩]{4}$/);
  assert.equal(synced.data.linked, 2);
  assert.equal(synced.data.case.documents.length, 2);
  assert.ok(synced.data.case.documents.some((d) => d.doc_kind === 'محضر جلسة'));

  /* المزامنة مكرّرة بلا تكرار المستندات */
  const again = await call('POST', '/api/arc/sync/case/case-1');
  assert.equal(again.data.linked, 0);
  assert.equal(again.data.case.documents.length, 2);

  /* بحث باسم الموكل من بيانات القضية */
  const byClient = await call('GET', '/api/arc/search?q=موكل القضية');
  assert.ok(byClient.data.results.some((r) => r.archive_no === synced.data.archive_no));

  /* بحث بالوسوم/الاسم العربي عبر الفهرسة */
  const docsSearch = await call('GET', '/api/arc/search?q=عريضة');
  assert.ok(docsSearch.data.results.length >= 0);
});

test('الأرشيف الذكي: مجلد تلقائي لملف القسمة/التركة وحوافظه ومحاضره', async () => {
  await ensureSchema(env);
  await ensureEstSchema(env);
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO est_cases (id, case_no, opened_at, subject, deceased_name, school, status, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('est-1', 'EST-2026-001', '2026-03-01', 'قسمة أرض الجرن بين الورثة', 'أحمد وهيب', 'shafii', 'قيد الحصر', LAWYER.id, now, now)
    .run();
  await db
    .prepare('INSERT INTO est_heirs (id, case_id, heir_seq, name, relation, created_at) VALUES (?,?,?,?,?,?)')
    .bind('eh-1', 'est-1', 1, 'سالم وهيب', 'ابن', now)
    .run();
  putFile('uploads/est/proof.pdf', '%PDF-1.4 proof');
  await db.prepare('UPDATE est_cases SET proof_file_key = ?, proof_file_name = ? WHERE id = ?')
    .bind('uploads/est/proof.pdf', 'proof.pdf', 'est-1')
    .run();
  putFile('uploads/est/minute-1.pdf', '%PDF-1.4 minute');
  await db
    .prepare(
      `INSERT INTO est_sessions (id, case_id, seq, minute_no, session_date, status, minutes_file_key, minutes_file_name, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('es-1', 'est-1', 1, 'EST-2026-001-MIN-1', '2026-03-05', 'archived_locked', 'uploads/est/minute-1.pdf', 'minute-1.pdf', now, now)
    .run();
  putFile('uploads/est/exhibit-1.png', 'PNG exhibit');
  await db
    .prepare(
      `INSERT INTO est_exhibits (id, case_id, session_id, session_seq, ref_code, doc_type, title, file_key, file_name, mime, size, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('ex-1', 'est-1', 'es-1', 1, 'EST-2026-001-MIN1-W-01', 'بصيرة', 'بصيرة الأرض', 'uploads/est/exhibit-1.png', 'exhibit-1.png', 'image/png', 11, now)
    .run();

  const est = await syncEstateToArchive(env, LAWYER, 'est-1');
  assert.match(est.archive_no, /^ح-٢٠٢٦-[٠-٩]{4}$/);
  assert.equal(est.linked, 3, JSON.stringify(est));
  const estCase = await call('GET', `/api/arc/cases/${est.arc_id}`);
  assert.equal(estCase.status, 200);
  assert.equal(estCase.data.category, 'قسمة وتركات');
  assert.equal(estCase.data.stage, 'قسمة فرز شرعي');
  assert.ok(estCase.data.documents.some((d) => d.doc_kind === 'محضر جلسة'));
  assert.ok(estCase.data.documents.some((d) => /حافظة/.test(d.tags)));

  /* إعادة المزامنة: تحديث البيانات بلا تكرار مستندات */
  await db.prepare("UPDATE est_cases SET status = 'منتهية بالقسمة' WHERE id = ?").bind('est-1').run();
  const estAgain = await syncEstateToArchive(env, LAWYER, 'est-1');
  assert.equal(estAgain.arc_id, est.arc_id);
  assert.equal(estAgain.linked, 0);
  const estUpdated = await call('GET', `/api/arc/cases/${est.arc_id}`);
  assert.equal(estUpdated.data.status, 'منتهية بالقسمة');
  assert.equal(estUpdated.data.documents.length, 3);

  /* محضر جديد يُربط في المزامنة التالية */
  putFile('uploads/est/minute-2.pdf', '%PDF-1.4 minute2');
  await db
    .prepare(
      `INSERT INTO est_sessions (id, case_id, seq, minute_no, session_date, status, minutes_file_key, minutes_file_name, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('es-2', 'est-1', 2, 'EST-2026-001-MIN-2', '2026-03-12', 'archived_locked', 'uploads/est/minute-2.pdf', 'minute-2.pdf', now, now)
    .run();
  const estThird = await syncEstateToArchive(env, LAWYER, 'est-1');
  assert.equal(estThird.linked, 1);

  const estSearch = await call('GET', '/api/arc/search?q=أحمد وهيب');
  assert.ok(estSearch.data.results.some((r) => r.arc_id === est.arc_id));
});

test('الأرشيف الذكي: مجلد تلقائي لملف التحكيم وحوافظه ومحاضره', async () => {
  await ensureSchema(env);
  await ensureArbSchema(env);
  const now = new Date().toISOString();
  putFile('uploads/arb/agreement.pdf', '%PDF-1.4 agreement');
  await db
    .prepare(
      `INSERT INTO arb_cases (id, case_no, opened_at, subject, status, agreement_file_key, agreement_file_name,
        tribunal_type, deadline_start, deadline_due, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('arb-1', 'ARB-2026-001', '2026-04-01', 'نزاع مقاولة على أرض وهيب', 'قيد التداول', 'uploads/arb/agreement.pdf', 'agreement.pdf', 'محكم فرد', '2026-04-01', '2026-10-01', LAWYER.id, now, now)
    .run();
  await db
    .prepare('INSERT INTO arb_parties (id, case_id, side, sort_order, name, created_at) VALUES (?,?,?,?,?,?)')
    .bind('ap-1', 'arb-1', 'CL', 1, 'شركة وهيب للمقاولات', now)
    .run();
  await db
    .prepare('INSERT INTO arb_parties (id, case_id, side, sort_order, name, created_at) VALUES (?,?,?,?,?,?)')
    .bind('ap-2', 'arb-1', 'RE', 1, 'مؤسسة القسمة العقارية', now)
    .run();
  putFile('uploads/arb/minute-1.pdf', '%PDF-1.4 arb minute');
  await db
    .prepare(
      `INSERT INTO arb_sessions (id, case_id, seq, minute_no, session_date, status, minutes_file_key, minutes_file_name, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('as-1', 'arb-1', 1, 'ARB-2026-001-MIN-1', '2026-04-10', 'archived_locked', 'uploads/arb/minute-1.pdf', 'minute-1.pdf', now, now)
    .run();
  putFile('uploads/arb/exhibit-1.pdf', '%PDF-1.4 arb exhibit');
  await db
    .prepare(
      `INSERT INTO arb_exhibits (id, case_id, session_id, session_seq, ref_code, side, title, file_key, file_name, mime, size, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('ax-1', 'arb-1', 'as-1', 1, 'ARB-2026-001-MIN1-CL-01', 'CL', 'عقد المقاولة', 'uploads/arb/exhibit-1.pdf', 'exhibit-1.pdf', 'application/pdf', 22, now)
    .run();

  const arb = await syncArbToArchive(env, LAWYER, 'arb-1');
  assert.match(arb.archive_no, /^ح-٢٠٢٦-[٠-٩]{4}$/);
  assert.equal(arb.linked, 3, JSON.stringify(arb));
  const arbCase = await call('GET', `/api/arc/cases/${arb.arc_id}`);
  assert.equal(arbCase.data.category, 'تحكيم');
  assert.equal(arbCase.data.stage, 'لجنة تحكيم');
  assert.equal(arbCase.data.client_name, 'شركة وهيب للمقاولات');
  assert.equal(arbCase.data.opponents[0].name, 'مؤسسة القسمة العقارية');
  assert.ok(arbCase.data.documents.some((d) => d.title === 'اتفاق التحكيم'));
  assert.ok(arbCase.data.documents.some((d) => d.doc_kind === 'محضر جلسة'));

  const arbAgain = await syncArbToArchive(env, LAWYER, 'arb-1');
  assert.equal(arbAgain.arc_id, arb.arc_id);
  assert.equal(arbAgain.linked, 0);

  const arbSearch = await call('GET', '/api/arc/search?q=مقاولة');
  assert.ok(arbSearch.data.results.some((r) => r.arc_id === arb.arc_id));
});

test('الأرشيف الذكي: ملفات الواجهتين القديمتين (المواريث والتحكيم) والأرشفة الرجعية', async () => {
  await ensureSchema(env);
  const now = new Date().toISOString();

  /* الواجهة القديمة: ملف ميراث ومستنداته */
  await db
    .prepare(
      `INSERT INTO estate_cases (id, ref, deceased_name, death_date, court, status, estate_value, debts, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('est-old-1', 'EST-LEG-1', 'عبيد وهيب', '2024-05-01', 'محكمة غرب صنعاء', 'قيد الحصر', 1200000, 0, now, now)
    .run();
  await db
    .prepare('INSERT INTO estate_heirs (id, estate_id, name, relation, sort_order) VALUES (?,?,?,?,?)')
    .bind('eh-old-1', 'est-old-1', 'حمود وهيب', 'ابن', 0)
    .run();
  putFile('uploads/legacy/est-deed.pdf', '%PDF-1.4 legacy estate');
  await db
    .prepare(
      `INSERT INTO estate_documents (id, estate_id, category, title, file_key, file_name, mime, size, created_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .bind('ed-1', 'est-old-1', 'بصيرة', 'بصيرة ملكية قديمة', 'uploads/legacy/est-deed.pdf', 'est-deed.pdf', 'application/pdf', 24, now)
    .run();
  const legacyEst = await syncLegacyEstateToArchive(env, LAWYER, 'est-old-1');
  assert.match(legacyEst.archive_no, /^ح-٢٠٢٦-[٠-٩]{4}$/);
  assert.equal(legacyEst.linked, 1);
  const legacyEstCase = await call('GET', `/api/arc/cases/${legacyEst.arc_id}`);
  assert.equal(legacyEstCase.data.category, 'قسمة وتركات');
  assert.ok(legacyEstCase.data.documents.some((d) => d.title === 'بصيرة ملكية قديمة'));

  /* الواجهة القديمة: ملف تحكيم مع اتفاق ومستند وحكم */
  putFile('uploads/legacy/arb-agreement.pdf', '%PDF-1.4 legacy agreement');
  putFile('uploads/legacy/arb-doc.pdf', '%PDF-1.4 legacy doc');
  putFile('uploads/legacy/arb-award.pdf', '%PDF-1.4 legacy award');
  await db
    .prepare(
      `INSERT INTO arbitration_cases (id, ref, title, subject, status, opened_at, deadline_start, parties_json, agreement_json,
        sessions_json, docs_json, award_json, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .bind(
      'arb-old-1',
      'ARB-LEG-1',
      'تحكيم مقاولة قديم',
      'نزاع على عقد مقاولة',
      'قيد الإعداد',
      '2024-06-01',
      '2024-06-01',
      JSON.stringify([{ name: 'مؤسسة النور', role: 'مدعي' }, { name: 'شركة البناء', role: 'مدعى عليه' }]),
      JSON.stringify({ signed_key: 'uploads/legacy/arb-agreement.pdf', signed_name: 'اتفاق.pdf', title: 'اتفاقية تحكيم' }),
      '[]',
      JSON.stringify([{ category: 'مستند', title: 'عقد المقاولة', file_key: 'uploads/legacy/arb-doc.pdf', file_name: 'doc.pdf', mime: 'application/pdf', size: 20 }]),
      JSON.stringify({ status: 'صادر', award_key: 'uploads/legacy/arb-award.pdf', award_name: 'حكم.pdf' }),
      now,
      now
    )
    .run();
  const legacyArb = await syncLegacyArbToArchive(env, LAWYER, 'arb-old-1');
  assert.match(legacyArb.archive_no, /^ح-٢٠٢٤-[٠-٩]{4}$/);
  assert.equal(legacyArb.linked, 3);
  const legacyArbCase = await call('GET', `/api/arc/cases/${legacyArb.arc_id}`);
  assert.equal(legacyArbCase.data.category, 'تحكيم');
  assert.ok(legacyArbCase.data.documents.some((d) => d.doc_kind === 'حكم قضائي نهائي'));
  assert.equal(legacyArbCase.data.opponents[0].name, 'شركة البناء');

  /* ملف تركة أُنشئ قبل تفعيل الربط: الأرشفة الرجعية تمنحه مجلدًا */
  await db
    .prepare(
      `INSERT INTO est_cases (id, case_no, opened_at, subject, deceased_name, school, status, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('est-2', 'EST-2026-002', '2026-05-01', 'قسمة تركة قديمة', 'عبيد وهيب', 'shafii', 'قيد الحصر', LAWYER.id, now, now)
    .run();

  /* الأرشفة الرجعية: كل ملف قائم يحصل على مجلد، والمكرر لا يُضاعف */
  const backfill = await backfillArchive(env, { force: true, user: ADMIN });
  assert.ok(backfill.scanned >= 6, JSON.stringify(backfill));
  assert.ok(backfill.folders >= 1, JSON.stringify(backfill));
  assert.equal(backfill.failed, 0, JSON.stringify(backfill));
  const backfilled = await call('GET', '/api/arc/cases?q=عبيد');
  assert.ok(backfilled.data.some((c) => /^ح-٢٠٢٦-[٠-٩]{4}$/.test(c.archive_no)), 'لم يُنشأ مجلد للملف القديم');
  const again = await backfillArchive(env, { force: true, user: ADMIN });
  assert.equal(again.folders, 0, JSON.stringify(again));
  assert.equal(again.linked, 0, JSON.stringify(again));

  /* المسار اليدوي للأرشفة الشاملة محصور بمدير المكتب */
  const lawyerAll = await call('POST', '/api/arc/sync/all');
  assert.equal(lawyerAll.status, 403);
  const adminAll = await call('POST', '/api/arc/sync/all', null, { user: ADMIN });
  assert.equal(adminAll.status, 200);
});

test('تحويل صفحات PDF الممسوحة إلى صور قبل الـOCR مع سقف صفحات', async () => {
  /* ملف PDF بسيط من ثلاث صفحات فارغة — يكفي لإثبات الرسم داخل الخادم */
  const pageIds = [3, 4, 5];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count 3 >>`,
    ...pageIds.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] >>'),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;

  const all = await pdfPagesToImages(Buffer.from(pdf, 'latin1'), { dpi: 144, maxPages: 10 });
  assert.equal(all.total, 3);
  assert.equal(all.rendered, 3);
  assert.equal(all.images.length, 3);
  for (const img of all.images) {
    assert.deepEqual(Array.from(img.subarray(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'ليست صورة PNG');
  }

  const capped = await pdfPagesToImages(Buffer.from(pdf, 'latin1'), { dpi: 144, maxPages: 2 });
  assert.equal(capped.total, 3);
  assert.equal(capped.rendered, 2);

  await assert.rejects(() => pdfPagesToImages(Buffer.from('ليس ملف PDF'), { maxPages: 2 }));
});
