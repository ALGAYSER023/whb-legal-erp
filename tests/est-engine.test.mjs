/**
 * اختبار منظومة القسمة والتركات المستقلة:
 * الترقيم، وحدات المساحة اليمنية، محرك الفروض والمناسخات، التوزيع المالي
 * والمساحي، قيود الجلسات (وثيقة إثبات الورثة + القفل التسلسلي)، حوافظ
 * الورثة، ترتيب الأكليشات وقفلها، وتنبيهات المهل — مع بوابة ميدانية للعدول.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import {
  ensureEstSchema,
  handleEstRoutes,
  handleEstFieldRoutes,
  computeEstateShares,
  formatCaseNo,
  formatMinuteNo,
  formatExhibitCode,
  areaToSqm,
  areaFromSqm,
  surveyObjectionDue,
  majorityDate,
  estMinuteSignatureGroups,
} from '../worker/est-engine.js';
import { minutesPrintHtml } from '../shared/minutes-print.js';
import { queryTokenAllowed } from '../shared/print-access.js';
import QRCode from 'qrcode';
import { minuteQrPayload, signatureManifest } from '../shared/minute-integrity.js';

const LAWYER = { id: 'u-lawyer', name: 'محامي المكتب', username: 'lawyer', role: 'lawyer' };
const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
const PERMS = { modules: ['estates'], canEdit: true, canDelete: true };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-est-'));
const db = new LocalD1(path.join(tmp, 'est.db'));
const files = new Map();
const env = {
  DB: db,
  FILES: {
    head: async (key) => (String(key).startsWith('uploads/') ? { key } : null),
    put: async (key, bytes) => {
      files.set(key, bytes);
      return { key };
    },
    get: async (key) =>
      files.has(key)
        ? {
            key,
            body: files.get(key),
            arrayBuffer: async () => files.get(key),
            httpMetadata: { contentType: 'image/png' },
          }
        : null,
  },
};

async function callBytes(method, url, { user = LAWYER, perms = PERMS } = {}) {
  const pathname = url.split('?')[0];
  const request = new Request(`http://localhost${url}`, { method });
  const res = await handleEstRoutes({
    request,
    env,
    url: new URL(request.url),
    path: pathname,
    method,
    seg: pathname.split('/').filter(Boolean),
    user,
    perms,
    sameOrigin: () => true,
  });
  if (!res) return { status: 0, bytes: new Uint8Array(), headers: new Headers() };
  return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()), headers: res.headers };
}

async function call(method, url, body, { user = LAWYER, perms = PERMS } = {}) {
  const pathname = url.split('?')[0];
  const request = new Request(`http://localhost${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const res = await handleEstRoutes({
    request,
    env,
    url: new URL(request.url),
    path: pathname,
    method,
    seg: pathname.split('/').filter(Boolean),
    user,
    perms,
    sameOrigin: () => true,
  });
  if (!res) return { status: 0, data: null };
  const raw = await res.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  return { status: res.status, data };
}

async function fieldCall(method, url, body, token) {
  const pathname = url.split('?')[0];
  const request = new Request(`http://localhost${url}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { 'x-est-token': token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const res = await handleEstFieldRoutes({
    request,
    env,
    method,
    seg: pathname.split('/').filter(Boolean),
    sameOrigin: () => true,
  });
  if (!res) return { status: 0, data: null };
  const raw = await res.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  return { status: res.status, data };
}

const HEIRS = [
  { name: 'سعاد', gender: 'أنثى', relation: 'wife', status: 'حي' },
  { name: 'محمد', gender: 'ذكر', relation: 'son', status: 'حي' },
  { name: 'فاطمة', gender: 'أنثى', relation: 'daughter', status: 'حي' },
];

test('الدوال النقية: الترقيم والمساحات والمهل', () => {
  assert.equal(formatCaseNo(2026, 1), 'EST-2026-001');
  assert.equal(formatCaseNo(2026, 37), 'EST-2026-037');
  assert.equal(formatMinuteNo('EST-2026-001', 2), 'EST-2026-001-MIN-2');
  assert.equal(formatExhibitCode('EST-2026-001-MIN-1', 3, 2), 'EST-2026-001-MIN-1-H3-02');
  assert.equal(areaToSqm(2, 'قصبة هادوي'), 58.32);
  assert.equal(areaToSqm(2, 'قصبة عشاري'), 40.5);
  assert.equal(areaToSqm(150, 'متر مربع'), 150);
  assert.equal(areaFromSqm(29.16, 'قصبة هادوي'), 1);
  /* «حبل» مرادف للقصبة الهادوي، و«جزاف» بلا مساحة مقاسة */
  assert.equal(areaToSqm(2, 'حبل'), 58.32);
  assert.equal(areaToSqm(5, 'جزاف'), 0);
  assert.equal(areaFromSqm(12, 'جزاف'), 0);
  assert.equal(surveyObjectionDue('2026-03-01'), '2026-03-15');
  assert.equal(majorityDate('2012-05-10'), '2030-05-10');
});

test('محرك الإرث: الفروض والعول والتوزيع المالي والمساحي', () => {
  const result = computeEstateShares({
    heirs: HEIRS,
    school: 'shafii',
    assets: [
      { title: 'أرض', area: 2, unit: 'قصبة هادوي', area_sqm: areaToSqm(2, 'قصبة هادوي'), value: 1000000 },
    ],
    liabilities: [{ kind: 'دين للغير', title: 'دين', amount: 100000 }],
  });
  assert.equal(result.valid, true);
  assert.equal(Math.round(result.totalPercent), 100);
  assert.equal(result.totals.gross, 1000000);
  assert.equal(result.totals.debts, 100000);
  assert.equal(result.totals.net, 900000);
  const wife = result.rows.find((r) => r.name === 'سعاد');
  const son = result.rows.find((r) => r.name === 'محمد');
  const daughter = result.rows.find((r) => r.name === 'فاطمة');
  assert.ok(Math.abs(wife.percent - 12.5) < 0.01);
  assert.ok(Math.abs(son.percent - 58.3333) < 0.01);
  assert.ok(Math.abs(daughter.percent - 29.1667) < 0.01);
  assert.ok(Math.abs(son.amount + daughter.amount + wife.amount - 900000) < 0.1);
  assert.equal(result.totals.area_sqm, 58.32);
  /* تصحيح المسألة: أسهم صحيحة من أصل 24 (٣ + ١٤ + ٧) وقيمة السهم الواحد */
  assert.equal(result.totals.shares_total, 24);
  assert.equal(result.totals.shares_complete, true);
  assert.equal(wife.share, 3);
  assert.equal(son.share, 14);
  assert.equal(daughter.share, 7);
  assert.equal(result.rows.reduce((s, r) => s + (r.share || 0), 0), 24);
  assert.ok(Math.abs(result.totals.share_value - 37500) < 0.01);

  /* العول: زوج + أم + أخت شقيقة */
  const aul = computeEstateShares({
    heirs: [
      { name: 'زوج', relation: 'husband' },
      { name: 'أم', relation: 'mother' },
      { name: 'أخت', relation: 'fullSister' },
    ],
    grossValue: 600,
  });
  assert.equal(aul.valid, true);
  assert.equal(Math.round(aul.totalPercent), 100);
  assert.ok(aul.notes.some((n) => n.includes('عالت')));
  /* أصل المسألة 6 تعول إلى 8: للزوج 3/8 من 600 = 225 */
  assert.equal(aul.rows.find((r) => r.name === 'زوج').amount, 225);
});

test('المناسخات: نصيب الوارث المتوفى ينتقل إلى ورثته', () => {
  const result = computeEstateShares({
    heirs: [
      { id: 'h1', name: 'الأب', relation: 'father' },
      {
        id: 'h2',
        name: 'الابن المتوفى',
        relation: 'son',
        status: 'متوفى',
        sub_heirs: [
          { name: 'زوجة الابن', relation: 'wife' },
          { name: 'حفيد', relation: 'son' },
        ],
      },
    ],
    grossValue: 120000,
  });
  assert.equal(result.valid, true);
  assert.ok(result.rows.some((r) => r.via.includes('مناسخة')));
  /* الكسور الدقيقة: نصيب الحفيد 5/6 × 7/8 = 35/48، فتُصحَّح المسألة
     بالجامع من 6 إلى 48 سهماً بدل تقريب 17.5 إلى 18 */
  const grand = result.rows.find((r) => r.name === 'حفيد');
  const widow = result.rows.find((r) => r.name === 'زوجة الابن');
  const father = result.rows.find((r) => r.name === 'الأب');
  assert.equal(grand.share, 35);
  assert.equal(widow.share, 5);
  assert.equal(father.share, 8);
  assert.equal(result.totals.shares_original, 6);
  assert.equal(result.totals.shares_total, 48);
  assert.equal(result.totals.shares_corrected, true);
  assert.equal(result.totals.shares_complete, true);
  assert.equal(result.rows.reduce((s, r) => s + (r.share || 0), 0), 48);
  assert.equal(result.totals.manasikh.length, 1);
  assert.equal(result.totals.manasikh[0].name, 'الابن المتوفى');
  assert.equal(result.totals.manasikh[0].base_share, 5);
  assert.deepEqual(result.totals.manasikh[0].heirs, ['زوجة الابن', 'حفيد']);
  assert.equal('_frac' in grand, false);
  assert.ok(result.notes.some((n) => n.includes('مناسخة')));
  assert.ok(Math.abs(result.rows.reduce((s, r) => s + r.amount, 0) - 120000) < 0.2);

  /* مناسخة بكسر دقيق صحيح: الحفيد الوحيد يأخذ 5/6 كاملة = 5 أسهم من 6 */
  const clean = computeEstateShares({
    heirs: [
      { id: 'a', name: 'الأب', relation: 'father' },
      { id: 'b', name: 'الابن المتوفى', relation: 'son', status: 'متوفى', sub_heirs: [{ name: 'حفيد وحيد', relation: 'son' }] },
    ],
    grossValue: 120000,
  });
  const onlyGrand = clean.rows.find((r) => r.name === 'حفيد وحيد');
  assert.equal(clean.totals.shares_total, 6);
  assert.equal(clean.totals.shares_corrected, false);
  assert.equal(onlyGrand.share, 5);
  assert.equal(clean.totals.shares_complete, true);
  assert.equal(onlyGrand.amount, 100000);
});

test('القيود الكاملة: وثيقة الورثة، القفل التسلسلي، الحوافظ والأكليشات', async () => {
  await ensureEstSchema(env);
  await db
    .prepare('CREATE TABLE IF NOT EXISTS office_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT)')
    .run();
  await db
    .prepare('CREATE TABLE IF NOT EXISTS audit_trail (id TEXT PRIMARY KEY, table_name TEXT, record_id TEXT, action TEXT, actor_id TEXT, actor_name TEXT, actor_role TEXT, before_json TEXT, after_json TEXT, at TEXT)')
    .run();
  await db
    .prepare('INSERT INTO office_settings (setting_key, setting_value) VALUES (?, ?)')
    .bind('minute_letterhead', JSON.stringify({ officeName: 'مكتب البركة للمحاماة', phone: '777123456', address: 'تعز' }))
    .run();

  /* توزيع غير مكتمل يُرفض */
  const broken = await call('POST', '/api/est/cases', {
    subject: 'قسمة تركة',
    deceased: { name: 'المورث', death_date: '2026-01-01' },
    heirs: [{ name: 'أخت لأم', relation: 'maternalSister' }],
    assets: [{ title: 'أرض', area: 1, unit: 'قصبة عشاري', value: 100 }],
  });
  assert.equal(broken.status, 400);
  assert.match(broken.data.error, /100%/);

  const created = await call('POST', '/api/est/cases', {
    subject: 'قسمة تركة المرحوم عبدالله',
    request_date: '2026-02-01',
    deceased: { name: 'عبدالله', death_date: '2026-01-10', cert_no: 'WD-11', national_id: '01010101' },
    heirs: HEIRS,
    experts: [
      { role: 'قسّام', name: 'أ. قاسم', selection_party: 'المحكمة', id_number: '11' },
      {
        role: 'مهندس مساح',
        name: 'م. مساح',
        phone: '770000000',
        mobile_access: true,
        username: 'surveyor1',
        password: 'field-pass-1',
      },
    ],
    assets: [
      {
        title: 'حوش المرحوم',
        location: 'الحوبان',
        area: 2,
        unit: 'قصبة هادوي',
        value: 900000,
        boundary_north: 'شارع',
        deed_no: 'B-12',
      },
    ],
    liabilities: [{ kind: 'أتعاب مهندس', title: 'أتعاب المسح', amount: 50000 }],
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const caseId = created.data.case.id;
  assert.equal(created.data.case.case_no, 'EST-2026-001');
  assert.equal(created.data.inheritance.valid, true);
  assert.equal(created.data.experts.length, 2);

  /* لا جلسة قبل وثيقة إثبات صفة الورثة */
  const blockedSession = await call('POST', `/api/est/cases/${caseId}/sessions`, { session_date: '2026-02-05' });
  assert.equal(blockedSession.status, 409);
  assert.match(blockedSession.data.error, /صفة الورثة/);

  const withProof = await call('PATCH', `/api/est/cases/${caseId}`, {
    proof: {
      type: 'انحصار وراثة رسمي',
      date: '2026-01-20',
      source: 'محكمة تعز',
      file_key: 'uploads/2026/02/proof.pdf',
      file_name: 'انحصار.pdf',
    },
  });
  assert.equal(withProof.status, 200);
  assert.equal(withProof.data.rules.can_schedule, true);

  const first = await call('POST', `/api/est/cases/${caseId}/sessions`, { session_date: '2026-02-10', place: 'الموقع' });
  assert.equal(first.status, 201);
  assert.equal(first.data.sessions[0].minute_no, 'EST-2026-001-MIN-1');
  assert.equal(first.data.sessions[0].minute_letterhead, 'office', 'الافتراضي ترويسة المكتب');

  /* تغيير ترويسة المسودة من شاشة الجلسات يُحفظ ويُطبع به */
  const changed = await call('PATCH', `/api/est/cases/${caseId}/sessions/${first.data.sessions[0].id}`, {
    letterhead: 'ministry',
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.sessions[0].minute_letterhead, 'ministry');
  const changedPrint = await call(
    'GET',
    `/api/est/cases/${caseId}/print/minutes?session=${first.data.sessions[0].id}&pages=1`
  );
  assert.match(changedPrint.data, /وزارة العدل/);
  await call('PATCH', `/api/est/cases/${caseId}/sessions/${first.data.sessions[0].id}`, { letterhead: 'office' });

  /* لا محضر ثانٍ قبل أرشفة الأول */
  const secondBlocked = await call('POST', `/api/est/cases/${caseId}/sessions`, { session_date: '2026-02-12' });
  assert.equal(secondBlocked.status, 409);

  const sessionId = first.data.sessions[0].id;
  const exhibit = await call('POST', `/api/est/cases/${caseId}/exhibits`, {
    session_id: sessionId,
    heir_id: first.data.heirs.find((h) => h.name === 'محمد').id,
    title: 'بصيرة الأرض',
    doc_type: 'بصيرة',
    minute_page: '3',
    file_key: 'uploads/2026/02/deed.pdf',
    file_name: 'بصيرة.pdf',
  });
  assert.equal(exhibit.status, 201);
  assert.equal(exhibit.data.created, 'EST-2026-001-MIN-1-H2-01');

  /* دفعة فيها عنصر ناقص: لا يُحفظ أي مستند (تحقق قبل الإدراج) */
  const badBatch = await call('POST', `/api/est/cases/${caseId}/exhibits`, {
    session_id: sessionId,
    items: [
      { title: 'بصيرة صحيحة', file_key: 'uploads/2026/02/ok.pdf' },
      { title: 'بدون ملف' },
    ],
  });
  assert.equal(badBatch.status, 400);
  const afterBad = await call('GET', `/api/est/cases/${caseId}/exhibits`);
  assert.equal(afterBad.data.exhibits.length, 1);

  /* فشل المعاملة: لا يبقى أي صف من الدفعة */
  const realBatch = env.DB.batch;
  env.DB.batch = async () => {
    throw new Error('معاملة تجريبية فاشلة');
  };
  const failedBatch = await call('POST', `/api/est/cases/${caseId}/exhibits`, {
    session_id: sessionId,
    items: [
      { title: 'مستند أول', file_key: 'uploads/2026/02/g1.pdf' },
      { title: 'مستند ثان', file_key: 'uploads/2026/02/g2.pdf' },
    ],
  });
  env.DB.batch = realBatch;
  assert.equal(failedBatch.status, 500);
  const afterFail = await call('GET', `/api/est/cases/${caseId}/exhibits`);
  assert.equal(afterFail.data.exhibits.length, 1);

  /* رفع عدة مستندات دفعة واحدة مع بيان الطرف المقدِّم */
  const batch = await call('POST', `/api/est/cases/${caseId}/exhibits`, {
    session_id: sessionId,
    heir_id: exhibit.data.heirs.find((h) => h.name === 'محمد').id,
    presented_by: 'الطرف الثاني',
    doc_type: 'صك',
    items: [
      { title: 'صك ملكية', file_key: 'uploads/2026/02/deed2.pdf', file_name: 'صك.pdf' },
      { title: 'كروكي الأرض', file_key: 'uploads/2026/02/map.pdf', file_name: 'كروكي.pdf' },
    ],
  });
  assert.equal(batch.status, 201);
  assert.deepEqual(batch.data.created_codes, ['EST-2026-001-MIN-1-H2-02', 'EST-2026-001-MIN-1-H2-03']);
  assert.equal(batch.data.exhibits.filter((x) => x.presented_by === 'الطرف الثاني').length, 2);

  /* إعادة الطلب نفسها (انقطاع بعد الرفع): لا تكرار */
  const replay = await call('POST', `/api/est/cases/${caseId}/exhibits`, {
    session_id: sessionId,
    heir_id: exhibit.data.heirs.find((h) => h.name === 'محمد').id,
    presented_by: 'الطرف الثاني',
    doc_type: 'صك',
    items: [
      { title: 'صك ملكية', file_key: 'uploads/2026/02/deed2.pdf', file_name: 'صك.pdf' },
      { title: 'كروكي الأرض', file_key: 'uploads/2026/02/map.pdf', file_name: 'كروكي.pdf' },
    ],
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.deduped, true);
  assert.equal(replay.data.exhibits.filter((x) => x.presented_by === 'الطرف الثاني').length, 2);

  /* إعادة حفظ الورثة لا تفقد مستندات حوافظهم (معرّفات ثابتة) */
  const keepHeirs = await call('PUT', `/api/est/cases/${caseId}/heirs`, { items: batch.data.heirs });
  assert.equal(keepHeirs.status, 200);
  assert.equal(keepHeirs.data.exhibits.length, 3);
  assert.equal(keepHeirs.data.exhibits[0].ref_code, 'EST-2026-001-MIN-1-H2-01');
  /* ترقيم المستندات داخل حافظة الوارث يستمر 1، 2، 3 على مستوى القضية */
  assert.deepEqual(
    keepHeirs.data.exhibits.map((x) => x.folder_seq),
    [1, 2, 3]
  );
  const heirFolderPrint = await call(
    'GET',
    `/api/est/cases/${caseId}/print/exhibits?heir=${encodeURIComponent(keepHeirs.data.exhibits[0].heir_id)}`
  );
  assert.equal(heirFolderPrint.status, 200);
  assert.match(heirFolderPrint.data, /كشف محتويات حوافظ مستندات الورثة/);
  assert.match(heirFolderPrint.data, /حافظة 2/);

  const estData = (await call('GET', `/api/est/cases/${caseId}`)).data;
  const expectedSeal = await signatureManifest(estMinuteSignatureGroups(estData));
  files.set(
    'uploads/2026/02/minute1.pdf',
    await QRCode.toBuffer(minuteQrPayload('EST-2026-001-MIN-1', 1, 1, expectedSeal), { width: 480, margin: 4 })
  );
  const archived = await call('POST', `/api/est/cases/${caseId}/sessions/${sessionId}/archive`, {
    file_key: 'uploads/2026/02/minute1.pdf',
    file_name: 'محضر1.pdf',
  });
  assert.equal(archived.status, 200);
  assert.equal(archived.data.sessions[0].status, 'archived_locked');
  assert.equal(archived.data.exhibits[0].locked, 1);

  /* المحضر المقفل لا يُحذف ولا يُعدّل */
  const modifyLocked = await call('PATCH', `/api/est/cases/${caseId}/sessions/${sessionId}`, { place: 'تغيير' });
  assert.equal(modifyLocked.status, 423);

  const second = await call('POST', `/api/est/cases/${caseId}/sessions`, {
    session_date: '2026-02-15',
    letterhead: 'ministry',
  });
  assert.equal(second.status, 201);
  const secondSession = second.data.sessions[1];
  assert.equal(secondSession.minute_no, 'EST-2026-001-MIN-2');

  /* الترويسة تُحفظ مع الجلسة: الطباعة الأولى ثم إعادة الطباعة بلا خيار في الرابط */
  assert.equal(secondSession.minute_letterhead, 'ministry');
  const firstMinistryPrint = await call(
    'GET',
    `/api/est/cases/${caseId}/print/minutes?session=${secondSession.id}&pages=1&letterhead=ministry`
  );
  assert.match(firstMinistryPrint.data, /وزارة العدل/);
  const reprint = await call('GET', `/api/est/cases/${caseId}/print/minutes?session=${secondSession.id}&pages=1`);
  assert.equal(reprint.status, 200);
  assert.match(reprint.data, /وزارة العدل/, 'إعادة الطباعة تستخدم الترويسة المحفوظة');
  assert.doesNotMatch(reprint.data, /777123456/, 'ترويسة الوزارة بلا بيانات مكتب خاص');

  /* ترتيب الأكليشات: لا فروز قبل قفل التراكيز */
  const farzEarly = await call('POST', `/api/est/cases/${caseId}/distributions/generate`, { kind: 'farz' });
  assert.equal(farzEarly.status, 409);

  const tarkeaz = await call('POST', `/api/est/cases/${caseId}/distributions/generate`, { kind: 'tarkeaz' });
  assert.equal(tarkeaz.status, 200);
  const farzStillEarly = await call('POST', `/api/est/cases/${caseId}/distributions/generate`, { kind: 'farz' });
  assert.equal(farzStillEarly.status, 409);

  /* PDF مؤرشف من الخادم، مربوط بسجل الأكليشة ومبصوم */
  const pdfOne = await callBytes('GET', `/api/est/cases/${caseId}/pdf/tarkeaz`);
  assert.equal(pdfOne.status, 200);
  assert.equal(String.fromCharCode(...pdfOne.bytes.slice(0, 8)), '%PDF-1.4');
  const shaOne = pdfOne.headers.get('x-document-sha256');
  assert.match(shaOne, /^[0-9a-f]{64}$/);
  assert.equal(pdfOne.headers.get('x-document-version'), '1');
  const pdfRow = await db.prepare('SELECT * FROM est_distributions WHERE case_id = ? AND kind = ?').bind(caseId, 'tarkeaz').first();
  assert.equal(pdfRow.pdf_sha256, shaOne);
  assert.equal(pdfRow.pdf_version, 1);
  assert.ok(String(pdfRow.pdf_key).startsWith('prints/est/'));
  assert.ok(files.has(pdfRow.pdf_key), 'ملف PDF يُحفظ في المخزن');

  const verifyBeforeSign = await call('GET', `/api/est/cases/${caseId}/prints/tarkeaz`);
  assert.equal(verifyBeforeSign.status, 200);
  assert.equal(verifyBeforeSign.data.pdf.sha256, shaOne);
  assert.equal(verifyBeforeSign.data.signed, null);

  /* إعادة التوليد تُنشئ نسخة جديدة relatedة بالسجل نفسه */
  const pdfTwo = await callBytes('GET', `/api/est/cases/${caseId}/pdf/tarkeaz`);
  assert.equal(pdfTwo.status, 200);
  assert.equal(pdfTwo.headers.get('x-document-version'), '2');
  assert.notEqual(pdfTwo.headers.get('x-document-sha256'), shaOne);
  const savedTwo = pdfTwo.headers.get('x-document-sha256');

  /* لا تُقفل الأكليشة قبل استكمال صفة الموقّع وسند التمثيل */
  const signNoCapacity = await call('POST', `/api/est/cases/${caseId}/distributions/sign`, {
    kind: 'tarkeaz',
    file_key: 'uploads/2026/02/tarkeaz-signed.pdf',
    file_name: 'tarkeaz-signed.pdf',
  });
  assert.equal(signNoCapacity.status, 409);
  assert.match(signNoCapacity.data.error, /صفة/);

  const agencyNoBasis = await call('PUT', `/api/est/cases/${caseId}/heirs`, {
    items: created.data.heirs.map((h) => ({ ...h, signer_capacity: 'وكيل', capacity_basis: '' })),
  });
  assert.equal(agencyNoBasis.status, 200, JSON.stringify(agencyNoBasis.data));
  const signNoBasis = await call('POST', `/api/est/cases/${caseId}/distributions/sign`, {
    kind: 'tarkeaz',
    file_key: 'uploads/2026/02/tarkeaz-signed.pdf',
    file_name: 'tarkeaz-signed.pdf',
  });
  assert.equal(signNoBasis.status, 409);
  assert.match(signNoBasis.data.error, /سند التمثيل/);

  const withCapacity = await call('PUT', `/api/est/cases/${caseId}/heirs`, {
    items: created.data.heirs.map((h) => ({
      ...h,
      signer_capacity: h.relation === 'wife' ? 'حاضر شخصيًا' : 'وكيل',
      capacity_basis: h.relation === 'wife' ? '' : `وكالة رقم 55/2026 — ${h.name}`,
    })),
  });
  assert.equal(withCapacity.status, 200);
  assert.equal(withCapacity.data.heirs.find((h) => h.relation === 'son').signer_capacity, 'وكيل');
  /* ضابط الاكتمال يُرسل مع بيانات القضية لتعرضه الواجهة دون تكرار القواعد */
  assert.equal(withCapacity.data.capacity_gap.blocked, false);
  assert.deepEqual(withCapacity.data.capacity_gap.missing, []);

  const signTarkeaz = await call('POST', `/api/est/cases/${caseId}/distributions/sign`, {
    kind: 'tarkeaz',
    file_key: 'uploads/2026/02/tarkeaz-signed.pdf',
    file_name: 'تراكيز.pdf',
  });
  assert.equal(signTarkeaz.status, 200);
  assert.equal(signTarkeaz.data.distribution_locks.tarkeaz, true);

  /* التحقق: النسخة الموقّعة مربوطة ببصمة PDF التي وُقّعت */
  const verifySigned = await call('GET', `/api/est/cases/${caseId}/prints/tarkeaz`);
  assert.equal(verifySigned.data.signed.pdf_sha256_at_signing, savedTwo);
  assert.equal(verifySigned.data.signed.unchanged_since_signing, true);

  /* الموقّعة لا يُعاد توليد PDF لها إلا لمدير المكتب */
  const pdfAfterSign = await callBytes('GET', `/api/est/cases/${caseId}/pdf/tarkeaz`);
  assert.equal(pdfAfterSign.status, 423);
  const pdfAfterSignAdmin = await callBytes('GET', `/api/est/cases/${caseId}/pdf/tarkeaz`, { user: ADMIN });
  assert.equal(pdfAfterSignAdmin.status, 200);
  assert.equal(pdfAfterSignAdmin.headers.get('x-document-version'), '3');
  const verifyDrift = await call('GET', `/api/est/cases/${caseId}/prints/tarkeaz`);
  assert.equal(verifyDrift.data.signed.unchanged_since_signing, false);

  const farz = await call('POST', `/api/est/cases/${caseId}/distributions/generate`, {
    kind: 'farz',
    court_reg_no: 'ق-55',
    court_name: 'محكمة تعز',
  });
  assert.equal(farz.status, 200);

  /* الطباعة بترويسة المكتب الديناميكية */
  const print = await call('GET', `/api/est/cases/${caseId}/print/inventory`);
  assert.equal(print.status, 200);
  assert.match(print.data, /مكتب البركة للمحاماة/);
  assert.match(print.data, /بيان المسح والأثمان/);
  assert.match(print.data, /سعر الوحدة/);

  /* تراكيز الأسهم: صفحة «المتعين لـ» لكل وارث، وفَرز سردي لوارث واحد */
  const tarkeazPrint = await call('GET', `/api/est/cases/${caseId}/print/tarkeaz`);
  assert.equal(tarkeazPrint.status, 200);
  assert.match(tarkeazPrint.data, /المتعين لـسعاد/);
  assert.match(tarkeazPrint.data, /الصفة:/);
  assert.match(tarkeazPrint.data, /سند التمثيل:/);
  assert.match(tarkeazPrint.data, /سهماً/);
  const farzPrint = await call('GET', `/api/est/cases/${caseId}/print/farz?heir=${encodeURIComponent('سعاد')}`);
  assert.equal(farzPrint.status, 200);
  assert.match(farzPrint.data, /فالذي تعيّن لـ\(سعاد\)/);
  /* الصفة والسند في مطبوع الفروز */
  assert.match(farzPrint.data, /الصفة: حاضر شخصيًا/);

  /* استمارة التسليم تعرض الصفة والسند لكل وارث */
  const deliveryPrint = await call('GET', `/api/est/cases/${caseId}/print/delivery`);
  assert.equal(deliveryPrint.status, 200);
  assert.match(deliveryPrint.data, /الصفة: حاضر شخصيًا/);
  assert.match(deliveryPrint.data, /الصفة: وكيل — سند التمثيل: وكالة رقم 55\/2026/);

  const minutesPrint = await call('GET', `/api/est/cases/${caseId}/print/minutes?session=${sessionId}&pages=3`);
  assert.equal(minutesPrint.status, 200);
  /* المحضر يحمل رقمه التسلسلي وبيانات الجلسة مطبوعة، لا خانات فارغة */
  assert.match(minutesPrint.data, /EST-2026-001-MIN-1/);
  assert.match(minutesPrint.data, /محضر جلسة فرز وقسمة/);
  assert.match(minutesPrint.data, /المرجع:/);
  assert.match(minutesPrint.data, /رقم المحضر المتسلسل/);
  assert.match(minutesPrint.data, /بالجلسة المنعقدة علناً لدى القسام/);
  assert.match(minutesPrint.data, /مكان انعقاد الجلسة/);
  assert.match(minutesPrint.data, /محضر جلسة رقم 1/);
  assert.match(minutesPrint.data, /window.print\(\)/);
  assert.equal((minutesPrint.data.match(/class="sheet minute-sheet/g) || []).length, 3);
  assert.match(minutesPrint.data, /عدول القسمة والخبراء/);
  assert.match(minutesPrint.data, /توقيع أمين السر/);
  assert.match(minutesPrint.data, /مكتب البركة للمحاماة/);

  /* أسماء الموقّعين لا تُطبع: خانات مسطّرة يكتب فيها أمين السر */
  assert.doesNotMatch(minutesPrint.data, /<span class="sig-name">[^<]+<\/span>/);
  assert.match(minutesPrint.data, /<span class="sig-name"><\/span><span class="sig-space"><\/span>/);

  /* رمز الجلسة في رابط الطباعة: مسارات التركات والتحكيم تقبله، وغيرها لا */
  assert.equal(queryTokenAllowed('/api/est/cases/abc/print/minutes'), true);
  assert.equal(queryTokenAllowed('/api/arb/cases/abc/print/minutes'), true);
  assert.equal(queryTokenAllowed('/api/files/prints/est/minutes.pdf'), true);
  assert.equal(queryTokenAllowed('/api/users'), false);
  assert.equal(queryTokenAllowed('/api/est-other/cases'), false);

  /* البوابة الميدانية: دخول المهندس المساحي وتحديث المسح */
  const badLogin = await fieldCall('POST', '/api/est/field/login', { username: 'surveyor1', password: 'wrong' });
  assert.equal(badLogin.status, 401);
  const login = await fieldCall('POST', '/api/est/field/login', { username: 'surveyor1', password: 'field-pass-1' });
  assert.equal(login.status, 200, JSON.stringify(login.data));
  const token = login.data.token;
  const fieldCases = await fieldCall('GET', '/api/est/field/cases', null, token);
  assert.equal(fieldCases.status, 200);
  assert.equal(fieldCases.data.cases.length, 1);
  assert.equal(fieldCases.data.cases[0].case_no, 'EST-2026-001');

  const assetId = fieldCases.data.cases[0].id;
  const bundle = await fieldCall('GET', `/api/est/field/cases/${assetId}`, null, token);
  assert.equal(bundle.status, 200);
  const targetAsset = bundle.data.assets[0];
  const survey = await fieldCall('POST', `/api/est/field/cases/${assetId}/assets/${targetAsset.id}/survey`, {
    area: 3,
    unit: 'قصبة هادوي',
    value: 1200000,
    survey_date: '2026-02-20',
  }, token);
  assert.equal(survey.status, 200, JSON.stringify(survey.data));
  const updated = survey.data.assets.find((a) => a.id === targetAsset.id);
  assert.equal(updated.area, 3);
  assert.equal(updated.area_sqm, 87.48);
  assert.equal(updated.survey.surveyor, 'م. مساح');

  /* رفع ملف ميداني إلى المخزن المشفّر */
  const upload = await fieldCall(
    'POST',
    `/api/est/field/cases/${assetId}/files`,
    { name: 'krooki.pdf', mime: 'application/pdf', data_base64: btoa('survey-map') },
    token
  );
  assert.equal(upload.status, 201);
  assert.ok(upload.data.key.startsWith('uploads/est/'));

  /* معاينة الحاسبة قبل الحفظ */
  const preview = await call('POST', '/api/est/preview', { heirs: HEIRS, assets: [{ title: 'أرض', area: 1, unit: 'قصبة عشاري', value: 500 }] });
  assert.equal(preview.status, 200);
  assert.equal(preview.data.valid, true);
  assert.equal(Math.round(preview.data.totalPercent), 100);

  /* تنبيه اعتراض على تقرير المسح */
  const deadlines = await call('GET', '/api/est/deadlines');
  assert.equal(deadlines.status, 200);
  assert.ok(deadlines.data.alerts.some((a) => a.kind === 'survey_objection'));

  /* صلاحيات: بلا وحدة المواريث = 403 */
  const denied = await call('GET', '/api/est/cases', null, { perms: { modules: [], canEdit: false } });
  assert.equal(denied.status, 403);

  /* المدير وحده يعدّل المحضر المؤرشف */
  const adminEdit = await call('PATCH', `/api/est/cases/${caseId}/sessions/${sessionId}`, { place: 'تعديل المدير' }, { user: ADMIN });
  assert.equal(adminEdit.status, 423);

  /* تصحيح المسألة الجامع يظهر في مطبوع التراكيز (وفاة قبل القسمة) */
  const jami = await call('POST', '/api/est/cases', {
    subject: 'قسمة تركة فيها وفاة قبل القسمة',
    deceased: { name: 'المورث الثاني', death_date: '2026-03-01' },
    heirs: [
      { name: 'الأب', relation: 'father' },
      {
        name: 'الابن المتوفى',
        relation: 'son',
        status: 'متوفى',
        sub_heirs: [
          { name: 'زوجة الابن', relation: 'wife' },
          { name: 'حفيد', relation: 'son' },
        ],
      },
    ],
    assets: [{ title: 'أرض', area: 1, unit: 'قصبة هادوي', value: 1200000 }],
  });
  assert.equal(jami.status, 201, JSON.stringify(jami.data));
  const jamiCase = await call('GET', `/api/est/cases/${jami.data.case.id}`);
  assert.equal(jamiCase.data.inheritance.totals.shares_total, 48);
  assert.equal(jamiCase.data.inheritance.totals.shares_original, 6);
  assert.equal(jamiCase.data.inheritance.totals.shares_corrected, true);
  const jamiPrint = await call('GET', `/api/est/cases/${jami.data.case.id}/print/tarkeaz`);
  assert.equal(jamiPrint.status, 200);
  assert.match(jamiPrint.data, /تصحيح المسألة الجامع/);
  assert.match(jamiPrint.data, /48 سهماً/);
  assert.match(jamiPrint.data, /35 سهماً/);

  assert.ok(fs.existsSync(path.join(tmp, 'est.db')));
});

test('محضر التركات: ثلاثون وارثًا يظهرون كاملين على صفحات أطراف قبل الكتابة', async () => {
  const heirs = Array.from(
    { length: 30 },
    (_, i) => `وارث رقم ${i + 1} — أحمد عبدالله الصبري`
  );
  const html = await minutesPrintHtml({
    office: { name: 'مكتب النور للمحاماة' },
    kind: 'محضر جلسة فرز وقسمة',
    title: 'محضر جلسة فرز رقم 1',
    ref: 'EST-2026-001-MIN-1',
    dateText: '2026-02-01',
    pages: 3,
    infoRows: [['عدد الورثة', '30']],
    partySections: [
      {
        title: 'الأطراف (الورثة)',
        columns: ['#', 'الوارث', 'صلة القرابة', 'الصفة في الجلسة'],
        rows: heirs.map((name, i) => [String(i + 1), name, 'ابن', 'حاضر']),
      },
    ],
    signatureGroups: [{ label: 'الأطراف الحاضرون (الورثة)', names: heirs }],
  });

  const sheets = (html.match(/class="sheet minute-sheet/g) || []).length;
  assert.ok(sheets > 3, `صفحات الأطراف يجب أن تُضاف فوق الثلاث المطلوبة (الفعلي ${sheets})`);
  assert.match(html, /بيانات الأطراف — تابع [٠-٩]+/);
  assert.match(html, /الأطراف \(الورثة\) \(تابع [٠-٩]+\)/);
  heirs.forEach((_, i) => {
    const name = `وارث رقم ${i + 1}`;
    assert.equal(html.includes(name), true, `الوارث ${i + 1} مفقود من المحضر`);
  });
  /* كل اسم يظهر في جدول الأطراف وخانة توقيعه */
  assert.ok((html.match(/وارث رقم 30/g) || []).length >= 2);
});
