/**
 * اختبار تكاملي لمنظومة التحكيم المستقلة:
 * المخطط، القيود الإلزامية، القفل التسلسلي للمحاضر، ترقيم الحوافظ،
 * محرك الحكم، والقفل النهائي، وسجل التسليم والإيداع — إضافة إلى
 * الطباعة بترويسة المكتب الديناميكية.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import {
  ensureArbSchema,
  handleArbRoutes,
  formatCaseNo,
  formatMinuteNo,
  formatExhibitCode,
  addMonths,
  annulmentDeadline,
  arbMinuteSignatureGroups,
} from '../worker/arb-engine.js';
import { minutesPrintHtml } from '../shared/minutes-print.js';
import { runInsertBatch } from '../worker/batch.js';
import QRCode from 'qrcode';
import { minuteQrPayload, signatureManifest } from '../shared/minute-integrity.js';

const LAWYER = { id: 'u-lawyer', name: 'محامي المكتب', username: 'lawyer', role: 'lawyer' };
const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
const PERMS = { modules: ['arbitration'], canEdit: true, canDelete: true };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-arb-'));
const db = new LocalD1(path.join(tmp, 'arb.db'));
const env = {
  DB: db,
  // مخزن وهمي: يكفي للتحقق من وجود مفتاح الرفع
  FILES: {
    head: async (key) => (String(key).startsWith('uploads/') ? { key } : null),
    get: async (key) => {
      const bytes = env.signedFiles.get(key);
      return bytes ? { arrayBuffer: async () => bytes, httpMetadata: { contentType: 'image/png' } } : null;
    },
    delete: async (key) => env.deletedFiles.push(key),
  },
  deletedFiles: [],
  signedFiles: new Map(),
};

async function call(method, url, body, { user = LAWYER, perms = PERMS } = {}) {
  const pathname = url.split('?')[0];
  const request = new Request(`http://localhost${url}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const res = await handleArbRoutes({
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
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

test('الدوال النقية: الترقيم والمهل', async () => {
  assert.equal(formatCaseNo(2026, 1), 'ARB-2026-001');
  assert.equal(formatCaseNo(2026, 42), 'ARB-2026-042');
  assert.equal(formatMinuteNo('ARB-2026-001', 2), 'ARB-2026-001-MIN-2');
  assert.equal(formatExhibitCode('ARB-2026-001', 1, 'CL', 1), 'ARB-2026-001-MIN1-CL-01');
  assert.equal(formatExhibitCode('ARB-2026-001', 3, 'RE', 12), 'ARB-2026-001-MIN3-RE-12');
  assert.equal(formatExhibitCode('ARB-2026-001', 2, 'CO', 4), 'ARB-2026-001-MIN2-CO-04');
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2026-11-30', 6), '2027-05-30');
  assert.equal(annulmentDeadline('2026-03-01'), '2026-03-31');

  /* التراجع التعويضي عندما لا يوفر المحوّل batch: تُحذف الصفوف المدرجة */
  const deleted = [];
  const fakeEnv = {
    DB: {
      prepare: () => ({
        bind: (id) => ({ run: async () => deleted.push(id) }),
      }),
    },
  };
  const statements = [
    { run: async () => {} },
    { run: async () => { throw new Error('فشل في المنتصف'); } },
    { run: async () => {} },
  ];
  await assert.rejects(() =>
    runInsertBatch(fakeEnv, statements, { table: 'arb_exhibits', ids: ['a', 'b', 'c'] })
  );
  assert.deepEqual(deleted, ['a']);
});

test('منظومة التحكيم: من فتح الملف إلى إيداع الحكم', async () => {
  await ensureArbSchema(env);
  await db
    .prepare('CREATE TABLE IF NOT EXISTS office_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT)')
    .run();
  await db
    .prepare('INSERT INTO office_settings (setting_key, setting_value) VALUES (?, ?)')
    .bind('minute_letterhead', JSON.stringify({ officeName: 'مكتب النور للمحاماة', phone: '777000111', address: 'صنعاء' }))
    .run();

  /* --- وثيقة الاتفاق إلزامية --- */
  const noAgreement = await call('POST', '/api/arb/cases', {
    subject: 'نزاع مقاولة',
    parties: [{ side: 'CL', name: 'شركة الأمل' }, { side: 'RE', name: 'مؤسسة البناء' }],
  });
  assert.equal(noAgreement.status, 400);
  assert.match(noAgreement.data.error, /اتفاق التحكيم/);

  /* --- إنشاء الملف --- */
  const created = await call('POST', '/api/arb/cases', {
    subject: 'نزاع مقاولة على مستحقات',
    applicable_law: 'القانون اليمني',
    request_date: '2026-01-05',
    parties: [
      { side: 'CL', name: 'شركة الأمل', representative: 'المحامي أحمد' },
      { side: 'RE', name: 'مؤسسة البناء', representative: 'المحامي سالم' },
    ],
    agreement: { type: 'مشارطة تحكيم مستقلة', date: '2026-01-02', author: 'الطرفان', file_key: 'uploads/2026/01/agreement.pdf', file_name: 'اتفاق.pdf' },
    tribunal_type: 'هيئة ثلاثية',
    secretary: 'أمين السر',
    arbitrators: [
      { name: 'د. علي', role: 'رئيس الهيئة' },
      { name: 'أ. سامي', role: 'محكم' },
      { name: 'أ. هدى', role: 'محكم' },
    ],
    deadline_months: 6,
    deadline_start: '2026-01-05',
  });
  assert.equal(created.status, 201);
  const caseId = created.data.case.id;
  assert.equal(created.data.case.case_no, 'ARB-2026-001');
  assert.equal(created.data.deadline.due, '2026-07-05');
  assert.equal(created.data.parties.length, 2);
  assert.equal(created.data.tribunal.arbitrators.length, 3);
  assert.equal(created.data.rules.can_schedule, true);

  /* --- محاولة الحكم قبل أي جلسة --- */
  const earlyAward = await call('POST', `/api/arb/cases/${caseId}/award/generate`);
  assert.equal(earlyAward.status, 409);

  /* --- الجلسة الأولى --- */
  const s1 = await call('POST', `/api/arb/cases/${caseId}/sessions`, { session_date: '2026-02-01', place: 'قاعة التحكيم' });
  assert.equal(s1.status, 201);
  const session1 = s1.data.sessions[0];
  assert.equal(session1.minute_no, 'ARB-2026-001-MIN-1');
  assert.equal(session1.status, 'draft');

  /* تغيير ترويسة المسودة من شاشة الجلسات يُحفظ ويُطبع به */
  const changed = await call('PATCH', `/api/arb/cases/${caseId}/sessions/${session1.id}`, { letterhead: 'ministry' });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.sessions[0].minute_letterhead, 'ministry');
  const changedPrint = await call('GET', `/api/arb/cases/${caseId}/print/minutes?session=${session1.id}&pages=1`);
  assert.match(changedPrint.data, /الجمهورية اليمنية/);
  await call('PATCH', `/api/arb/cases/${caseId}/sessions/${session1.id}`, { letterhead: 'office' });

  /* --- مستند في الجلسة الأولى بكود مرجعي --- */
  const exhibit = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session1.id,
    side: 'CL',
    title: 'عقد المقاولة',
    doc_type: 'سند رسمي',
    minute_page: '3',
    file_key: 'uploads/2026/02/contract.pdf',
    file_name: 'عقد.pdf',
  });
  assert.equal(exhibit.status, 201);
  assert.equal(exhibit.data.created, 'ARB-2026-001-MIN1-CL-01');
  const second = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session1.id,
    side: 'CL',
    title: 'محضر معاينة',
    file_key: 'uploads/2026/02/site.pdf',
  });
  assert.equal(second.data.created, 'ARB-2026-001-MIN1-CL-02');

  /* --- دفعة فيها عنصر ناقص: لا يُحفظ أي مستند (تحقق قبل الإدراج) --- */
  const badBatch = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session1.id,
    side: 'RE',
    items: [
      { title: 'مذكرة صحيحة', file_key: 'uploads/2026/02/ok.pdf' },
      { title: 'بدون ملف' },
    ],
  });
  assert.equal(badBatch.status, 400);
  const afterBad = await call('GET', `/api/arb/cases/${caseId}/exhibits`);
  assert.equal(afterBad.data.exhibits.filter((x) => x.side === 'RE').length, 0);

  /* --- فشل المعاملة: لا يبقى أي صف من الدفعة --- */
  const realBatch = env.DB.batch;
  env.DB.batch = async () => {
    throw new Error('معاملة تجريبية فاشلة');
  };
  const failedBatch = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session1.id,
    side: 'RE',
    items: [
      { title: 'مستند أول', file_key: 'uploads/2026/02/f1.pdf' },
      { title: 'مستند ثان', file_key: 'uploads/2026/02/f2.pdf' },
    ],
  });
  env.DB.batch = realBatch;
  assert.equal(failedBatch.status, 500);
  const afterFail = await call('GET', `/api/arb/cases/${caseId}/exhibits`);
  assert.equal(afterFail.data.exhibits.filter((x) => x.side === 'RE').length, 0);
  assert.ok(env.deletedFiles.includes('uploads/2026/02/f1.pdf'));
  assert.ok(env.deletedFiles.includes('uploads/2026/02/f2.pdf'));

  /* --- رفع دفعة مستندات للطرف الثاني برقم واحد متسلسل --- */
  const batch = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session1.id,
    side: 'RE',
    doc_type: 'مذكرة',
    items: [
      { title: 'مذكرة الدفاع', file_key: 'uploads/2026/02/defense.pdf', file_name: 'دفاع.pdf' },
      { title: 'مرفق المذكرة', file_key: 'uploads/2026/02/annex.pdf', file_name: 'مرفق.pdf' },
    ],
  });
  assert.equal(batch.status, 201);
  assert.deepEqual(batch.data.created_codes, ['ARB-2026-001-MIN1-RE-01', 'ARB-2026-001-MIN1-RE-02']);
  assert.equal(batch.data.exhibits.filter((x) => x.side === 'RE').length, 2);

  /* --- إعادة الطلب نفسها (انقطاع بعد الرفع): لا تكرار --- */
  const replay = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session1.id,
    side: 'RE',
    doc_type: 'مذكرة',
    items: [
      { title: 'مذكرة الدفاع', file_key: 'uploads/2026/02/defense.pdf', file_name: 'دفاع.pdf' },
      { title: 'مرفق المذكرة', file_key: 'uploads/2026/02/annex.pdf', file_name: 'مرفق.pdf' },
    ],
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.deduped, true);
  assert.deepEqual(replay.data.created_codes, ['ARB-2026-001-MIN1-RE-01', 'ARB-2026-001-MIN1-RE-02']);
  assert.equal(replay.data.exhibits.filter((x) => x.side === 'RE').length, 2);

  /* --- الحوافظ: ترقيم كل حافظة مستقل على مستوى القضية --- */
  const clDocs = replay.data.exhibits.filter((x) => x.side === 'CL');
  assert.deepEqual(clDocs.map((x) => x.folder_no), [1, 1]);
  assert.deepEqual(clDocs.map((x) => x.folder_seq), [1, 2]);
  const reDocs = replay.data.exhibits.filter((x) => x.side === 'RE');
  assert.deepEqual(reDocs.map((x) => x.folder_no), [2, 2]);
  assert.deepEqual(reDocs.map((x) => x.folder_seq), [1, 2]);
  const indexCl = await call('GET', `/api/arb/cases/${caseId}/print/exhibits?side=CL`);
  assert.equal(indexCl.status, 200);
  assert.match(indexCl.data, /كشف محتويات حافظة المستندات/);
  assert.match(indexCl.data, /حافظة رقم 1/);

  /* --- القفل التسلسلي: لا جلسة ثانية قبل أرشفة الأولى --- */
  const blocked = await call('POST', `/api/arb/cases/${caseId}/sessions`, { session_date: '2026-03-01' });
  assert.equal(blocked.status, 409);
  assert.match(blocked.data.error, /أرشفة/);

  const archiveNoFile = await call('POST', `/api/arb/cases/${caseId}/sessions/${session1.id}/archive`, { decisions: 'استمعت' });
  assert.equal(archiveNoFile.status, 400);
  /* نسخة تحمل بصمة محضر آخر: تُرفض ولا تُقفل الجلسة */
  const arbData = (await call('GET', `/api/arb/cases/${caseId}`)).data;
  const expectedSeal = await signatureManifest(arbMinuteSignatureGroups(arbData));
  env.signedFiles.set(
    'uploads/2026/02/wrong.pdf',
    await QRCode.toBuffer(minuteQrPayload('ARB-2026-001-MIN-9', 1, 1, expectedSeal), { width: 480, margin: 4 })
  );
  const wrongSeal = await call('POST', `/api/arb/cases/${caseId}/sessions/${session1.id}/archive`, {
    file_key: 'uploads/2026/02/wrong.pdf',
    file_name: 'محضر خاطئ.pdf',
  });
  assert.equal(wrongSeal.status, 400);
  assert.match(wrongSeal.data.error, /مرجع محضر آخر/);
  /* نسخة طُبعت قبل تغيّر الأسماء/التوقيعات: تُرفض ولا تُقفل */
  const staleSeal = await signatureManifest([{ names: ['اسم قديم'] }]);
  env.signedFiles.set(
    'uploads/2026/02/stale.pdf',
    await QRCode.toBuffer(minuteQrPayload('ARB-2026-001-MIN-1', 1, 1, staleSeal), { width: 480, margin: 4 })
  );
  const stale = await call('POST', `/api/arb/cases/${caseId}/sessions/${session1.id}/archive`, {
    file_key: 'uploads/2026/02/stale.pdf',
    file_name: 'محضر قديم.pdf',
  });
  assert.equal(stale.status, 400);
  assert.match(stale.data.error, /تغيّرت بعد الطباعة/);
  env.signedFiles.set(
    'uploads/2026/02/min1.pdf',
    await QRCode.toBuffer(minuteQrPayload('ARB-2026-001-MIN-1', 1, 1, expectedSeal), { width: 480, margin: 4 })
  );
  const archived1 = await call('POST', `/api/arb/cases/${caseId}/sessions/${session1.id}/archive`, {
    decisions: 'تقديم المستندات وتحديد جلسة خبرة',
    tags: 'خبرة، مستندات',
    file_key: 'uploads/2026/02/min1.pdf',
    file_name: 'محضر1.pdf',
  });
  assert.equal(archived1.status, 200);
  assert.equal(archived1.data.sessions[0].status, 'archived_locked');
  assert.equal(archived1.data.exhibits.every((x) => x.locked === 1), true);

  /* --- الجلسة الثانية ثم أرشفتها --- */
  const s2 = await call('POST', `/api/arb/cases/${caseId}/sessions`, {
    session_date: '2026-03-10',
    letterhead: 'ministry',
    minute_court: 'استئناف صنعاء',
    minute_judge: 'أحمد الحكيمي',
  });
  assert.equal(s2.status, 201);
  const session2 = s2.data.sessions[1];
  assert.equal(session2.minute_no, 'ARB-2026-001-MIN-2');
  assert.equal(session2.minute_court, 'استئناف صنعاء');

  /* مستند للمحكمة في جلسة ثانية: يبقى في حافظة 3 بترقيم جديد */
  const courtDoc = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session2.id,
    side: 'CO',
    items: [{ title: 'تقرير الخبرة', file_key: 'uploads/2026/03/expert.pdf', file_name: 'expert.pdf', mime: 'application/pdf', size: 1000 }],
  });
  assert.equal(courtDoc.status, 201);
  const coRow = courtDoc.data.exhibits.find((x) => x.file_key === 'uploads/2026/03/expert.pdf');
  assert.equal(coRow.folder_no, 3);
  assert.equal(coRow.folder_seq, 1);

  /* مستند مدعٍ جديد في جلسة ثانية: الترقيم داخل الحافظة يستمر 3 لا يعود إلى 1 */
  const clThird = await call('POST', `/api/arb/cases/${caseId}/exhibits`, {
    session_id: session2.id,
    side: 'CL',
    items: [{ title: 'مذكرة رد', file_key: 'uploads/2026/03/reply.pdf', file_name: 'reply.pdf', mime: 'application/pdf', size: 900 }],
  });
  const clThirdRow = clThird.data.exhibits.find((x) => x.file_key === 'uploads/2026/03/reply.pdf');
  assert.equal(clThirdRow.folder_seq, 3);
  assert.equal(clThirdRow.ref_code, 'ARB-2026-001-MIN2-CL-01');
  const indexAll = await call('GET', `/api/arb/cases/${caseId}/print/exhibits`);
  assert.match(indexAll.data, /حافظة رقم 3/);
  assert.match(indexAll.data, /تقرير الخبرة/);

  /* القالب الرسمي للمحكمة: الترويسة والبيانات المحفوظة تظهر في الطباعة */
  const courtPrint = await call(
    'GET',
    `/api/arb/cases/${caseId}/print/minutes?session=${session2.id}&pages=1&letterhead=court`
  );
  assert.equal(courtPrint.status, 200);
  assert.match(courtPrint.data, /الجمهورية اليمنية/);
  assert.match(courtPrint.data, /وزارة العدل/);
  assert.match(courtPrint.data, /محكمة استئناف صنعاء/);
  assert.match(courtPrint.data, /برئاسة القاضي أحمد الحكيمي/);
  assert.doesNotMatch(courtPrint.data, /777000111/);

  /* الترويسة تُحفظ مع الجلسة: الطباعة الأولى ثم إعادة الطباعة بلا خيار في الرابط */
  assert.equal(session2.minute_letterhead, 'ministry');
  const firstMinistryPrint = await call(
    'GET',
    `/api/arb/cases/${caseId}/print/minutes?session=${session2.id}&pages=1&letterhead=ministry`
  );
  assert.match(firstMinistryPrint.data, /الجمهورية اليمنية/);
  const reprint = await call('GET', `/api/arb/cases/${caseId}/print/minutes?session=${session2.id}&pages=1`);
  assert.equal(reprint.status, 200);
  assert.match(reprint.data, /الجمهورية اليمنية/, 'إعادة الطباعة تستخدم الترويسة المحفوظة');
  assert.doesNotMatch(reprint.data, /777000111/, 'ترويسة الوزارة بلا هاتف مكتب خاص');
  const delArchived = await call('DELETE', `/api/arb/cases/${caseId}/sessions/${session1.id}`);
  assert.equal(delArchived.status, 423);

  const beforeArchiveAward = await call('POST', `/api/arb/cases/${caseId}/award/generate`);
  assert.equal(beforeArchiveAward.status, 409);
  env.signedFiles.set(
    'uploads/2026/03/min2.pdf',
    await QRCode.toBuffer(minuteQrPayload('ARB-2026-001-MIN-2', 1, 1, expectedSeal), { width: 480, margin: 4 })
  );
  const archived2 = await call('POST', `/api/arb/cases/${caseId}/sessions/${s2.data.sessions[1].id}/archive`, {
    decisions: 'ختام المرافعة وحجز القضية للحكم',
    file_key: 'uploads/2026/03/min2.pdf',
    file_name: 'محضر2.pdf',
  });
  assert.equal(archived2.status, 200);

  /* --- توليد الحكم --- */
  const generated = await call('POST', `/api/arb/cases/${caseId}/award/generate`);
  assert.equal(generated.status, 200);
  assert.equal(generated.data.case.status, 'محجوز للحكم');
  assert.equal(generated.data.award.snapshot.sessions.length, 2);
  assert.equal(generated.data.award.snapshot.counts.exhibits, 6);

  const issueEmpty = await call('POST', `/api/arb/cases/${caseId}/award/issue`);
  assert.equal(issueEmpty.status, 400);

  const saved = await call('PUT', `/api/arb/cases/${caseId}/award`, {
    reasons: 'حيث إن العقد صحيح وملزم…',
    operative: 'ألزمت المؤسسة بأداء المبلغ…',
  });
  assert.equal(saved.status, 200);

  const issued = await call('POST', `/api/arb/cases/${caseId}/award/issue`);
  assert.equal(issued.status, 200);
  assert.equal(issued.data.award.status, 'issued');
  assert.equal(issued.data.case.status, 'حكم قطعي صادر');

  /* --- رفض تسليم حكم غير موقّع --- */
  const earlyDelivery = await call('POST', `/api/arb/cases/${caseId}/post-award/delivery`, {
    delivered_at: '2026-04-01',
    receipt_key: 'uploads/2026/04/delivery.pdf',
  });
  assert.equal(earlyDelivery.status, 409);

  /* --- الإقفال بالنسخة الموقّعة --- */
  const signedNoFile = await call('POST', `/api/arb/cases/${caseId}/award/sign`, {});
  assert.equal(signedNoFile.status, 400);
  const signed = await call('POST', `/api/arb/cases/${caseId}/award/sign`, {
    file_key: 'uploads/2026/04/award-signed.pdf',
    file_name: 'حكم.pdf',
  });
  assert.equal(signed.status, 200);
  assert.equal(signed.data.case.award_locked, 1);
  assert.equal(signed.data.award.status, 'signed');

  /* --- القفل: المحامي لا يعدّل، المدير يستطيع --- */
  const lawyerEdit = await call('PATCH', `/api/arb/cases/${caseId}`, { subject: 'تغيير' });
  assert.equal(lawyerEdit.status, 423);
  const adminEdit = await call('PATCH', `/api/arb/cases/${caseId}`, { secretary: 'أمين سر جديد' }, { user: ADMIN });
  assert.equal(adminEdit.status, 200);

  /* --- التسليم وعدّاد البطلان --- */
  const delivery = await call('POST', `/api/arb/cases/${caseId}/post-award/delivery`, {
    delivered_at: '2026-04-10',
    receipt_key: 'uploads/2026/04/receipt.pdf',
    receipt_name: 'سند.pdf',
    notes: 'تسلّم الطرفان',
  });
  assert.equal(delivery.status, 200);
  assert.equal(delivery.data.postAward.annulment_deadline, '2026-05-10');

  /* --- الإيداع --- */
  const depositNoNumber = await call('POST', `/api/arb/cases/${caseId}/post-award/deposit`, {
    filed_at: '2026-04-15',
    receipt_key: 'uploads/2026/04/court.pdf',
  });
  assert.equal(depositNoNumber.status, 400);
  const deposit = await call('POST', `/api/arb/cases/${caseId}/post-award/deposit`, {
    filed_at: '2026-04-15',
    filing_no: '4521',
    court: 'محكمة استئناف صنعاء',
    final_status: 'محصّن',
    receipt_key: 'uploads/2026/04/court.pdf',
  });
  assert.equal(deposit.status, 200);
  assert.equal(deposit.data.case.status, 'مودع بالمحكمة');
  assert.equal(deposit.data.postAward.filing_no, '4521');

  /* --- الطباعة بترويسة المكتب الديناميكية --- */
  const print = await call('GET', `/api/arb/cases/${caseId}/print/case`);
  assert.equal(print.status, 200);
  assert.match(print.data, /مكتب النور للمحاماة/);
  assert.match(print.data, /ARB-2026-001/);
  const awardPrint = await call('GET', `/api/arb/cases/${caseId}/print/award-final`);
  assert.match(awardPrint.data, /حيث إن العقد صحيح وملزم/);
  assert.match(awardPrint.data, /مكتب النور للمحاماة/);
  assert.doesNotMatch(awardPrint.data, /وَهْب ليكس/);

  /* --- المحضر الورقي متعدد الصفحات: ترويسة في كل ورقة وخانات توقيع --- */
  const minutePrint = await call(
    'GET',
    `/api/arb/cases/${caseId}/print/minutes?session=${session1.id}&pages=2`
  );
  assert.equal(minutePrint.status, 200);
  assert.equal((minutePrint.data.match(/class="sheet minute-sheet/g) || []).length, 2);
  assert.match(minutePrint.data, /مكتب النور للمحاماة/);
  assert.match(minutePrint.data, /ARB-2026-001-MIN-1/);
  assert.match(minutePrint.data, /محضر جلسة رقم 1/);
  assert.match(minutePrint.data, /بالجلسة المنعقدة علناً لدى المحكم/);
  assert.match(minutePrint.data, /window\.print\(\)/);
  assert.match(minutePrint.data, /توقيعات الأطراف المحتكمة/);
  assert.match(minutePrint.data, /توقيع أمين السر/);
  assert.match(minutePrint.data, /رقم الصفحة \( \.\.\.\.\.\. \)/);
  assert.doesNotMatch(minutePrint.data, /class="pn"/);
  assert.equal((minutePrint.data.match(/class="min-qr"/g) || []).length, 2);

  /* ترويسة المحضر قابلة للاختيار: هذا الاختبار يمر بأخذ الخيار من الرابط */
  const ministryPrint = await call(
    'GET',
    `/api/arb/cases/${caseId}/print/minutes?session=${session1.id}&pages=2&letterhead=ministry`
  );
  assert.equal(ministryPrint.status, 200);
  assert.match(ministryPrint.data, /الجمهورية اليمنية/);
  assert.match(ministryPrint.data, /وزارة العدل/);
  /* ترويسة الوزارة لا تحمل هاتف المكتب ولا عنوانه */
  assert.doesNotMatch(ministryPrint.data, /777000111/);
  assert.doesNotMatch(ministryPrint.data, /شارع القصر/);

  /* --- كثرة الأطراف: خانات التوقيع تنتقل إلى صفحات مستقلة بدل قصّها --- */
  const crowded = await minutesPrintHtml({
    office: { name: 'مكتب النور للمحاماة' },
    kind: 'محضر جلسة تحكيم',
    title: 'محضر جلسة تحكيم رقم 1',
    ref: 'ARB-2026-001-MIN-1',
    dateText: '2026-02-01',
    pages: 2,
    signatureGroups: [
      { label: 'الأطراف الحاضرون', names: Array.from({ length: 10 }, (_, i) => `طرف ${i + 1}`) },
      { label: 'أعضاء هيئة التحكيم', names: ['محكم 1', 'محكم 2'] },
    ],
  });
  /* بعد ملء عمودي صفحة التوقيع صار 12 اسمًا في صفحة واحدة بدل صفحتين شبه فارغتين */
  assert.equal((crowded.match(/class="sheet minute-sheet/g) || []).length, 2);
  assert.equal((crowded.match(/class="sheet minute-sheet min-signature-sheet/g) || []).length, 1);
  assert.match(crowded, /class="min-sign"/);
  assert.match(crowded, /محكم 2/);
  assert.match(crowded, /طرف 10/);
  assert.match(crowded, /خانات التوقيع/);
  assert.match(crowded, /الأطراف الحاضرون \(تابع [٠-٩]+\)/);

  /* --- ستة موقّعين وأسماء طويلة: العدد المطلوب يبقى كليًا وكل الأسماء تظهر --- */
  const longNames = Array.from({ length: 20 }, (_, i) => `الموقّع رقم ${i + 1} — ${'اسم طويل '.repeat(3)}`);
  const longMinute = await minutesPrintHtml({
    office: { name: 'مكتب النور للمحاماة' },
    title: 'محضر جلسة تحكيم رقم 1',
    ref: 'ARB-2026-001-MIN-1',
    pages: 3,
    signatureGroups: [{ label: 'الأطراف الحاضرون', names: longNames }],
  });
  /* 20 اسمًا طويلًا: صفحتا توقيع بعمودين + صفحة كتابة، ولا يُفقد اسم */
  assert.equal((longMinute.match(/class="sheet minute-sheet/g) || []).length >= 3, true);
  longNames.forEach((name) => assert.equal(longMinute.includes(name.trim()), true));
  assert.match(longMinute, /الأطراف الحاضرون \(تابع [٠-٩]+\)/);

  /* --- العزل: بلا صلاحية تحكيم يرفض الخادم --- */
  const denied = await call('GET', '/api/arb/cases', null, { perms: { modules: ['cases'], canEdit: true } });
  assert.equal(denied.status, 403);
});

test('تنبيهات مهل التحكيم: إصدار الحكم والطعن بالبطلان', async () => {
  await ensureArbSchema(env);
  const iso = (offset) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);

  const created = await call('POST', '/api/arb/cases', {
    subject: 'نزاع وكالة تجارية',
    parties: [{ side: 'CL', name: 'شركة اليمن للتجارة' }, { side: 'RE', name: 'مؤسسة الساحل' }],
    agreement: { file_key: 'uploads/2026/01/agreement2.pdf', file_name: 'اتفاق2.pdf' },
    deadline_months: 1,
    deadline_start: iso(-30),
  });
  assert.equal(created.status, 201);
  const caseId = created.data.case.id;
  await db.prepare('UPDATE arb_cases SET deadline_due = ? WHERE id = ?').bind(iso(4), caseId).run();

  /* مهلة إصدار الحكم تظهر قبل انتهائها */
  let res = await call('GET', '/api/arb/deadlines');
  assert.equal(res.status, 200);
  const awardAlert = res.data.alerts.find((a) => a.case_id === caseId && a.kind === 'award');
  assert.ok(awardAlert);
  assert.equal(awardAlert.days_left, 4);
  assert.equal(awardAlert.passed, false);
  assert.equal(awardAlert.due, iso(4));
  assert.match(awardAlert.text, /مهلة إصدار الحكم/);
  assert.match(awardAlert.text, /متبقٍ 4 أيام/);
  assert.equal(res.data.alerts.some((a) => a.case_id === caseId && a.kind === 'annulment'), false);

  /* تسليم الحكم يفتح مهلة الطعن بالبطلان */
  const now = new Date().toISOString();
  await db
    .prepare('INSERT INTO arb_post_award (case_id, delivered_at, annulment_deadline, created_at, updated_at) VALUES (?,?,?,?,?)')
    .bind(caseId, iso(-1), iso(2), now, now)
    .run();
  res = await call('GET', '/api/arb/deadlines');
  const annulmentAlert = res.data.alerts.find((a) => a.case_id === caseId && a.kind === 'annulment');
  assert.ok(annulmentAlert);
  assert.equal(annulmentAlert.days_left, 2);
  assert.equal(annulmentAlert.due, iso(2));
  assert.match(annulmentAlert.text, /مهلة الطعن بالبطلان/);

  /* الإيداع يُنهي تنبيه البطلان */
  await db.prepare('UPDATE arb_post_award SET filed_at = ? WHERE case_id = ?').bind(iso(0), caseId).run();
  res = await call('GET', '/api/arb/deadlines');
  assert.equal(res.data.alerts.some((a) => a.case_id === caseId && a.kind === 'annulment'), false);

  /* العزل: بلا صلاحية تحكيم لا تُكشف المهل */
  const denied = await call('GET', '/api/arb/deadlines', null, { perms: { modules: ['cases'], canEdit: true } });
  assert.equal(denied.status, 403);
});

test('حذف مسودة جلسة: متاح للمحامي ومسجَّل في سجل التدقيق', async () => {
  await ensureArbSchema(env);
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS audit_trail (id TEXT PRIMARY KEY, table_name TEXT, record_id TEXT, action TEXT,
        actor_id TEXT, actor_name TEXT, actor_role TEXT, before_json TEXT, after_json TEXT, at TEXT)`
    )
    .run();
  const lawyer = { perms: { modules: ['arbitration'], canEdit: true, canDelete: false } };

  const created = await call('POST', '/api/arb/cases', {
    subject: 'نزاع إيجار',
    parties: [{ side: 'CL', name: 'المؤجر' }],
    agreement: { file_key: 'uploads/2026/05/ag3.pdf', file_name: 'اتفاق3.pdf' },
    deadline_months: 6,
    deadline_start: '2026-02-01',
  });
  assert.equal(created.status, 201);
  const caseId = created.data.case.id;

  const s1 = await call('POST', `/api/arb/cases/${caseId}/sessions`, { session_date: '2026-02-10', place: 'قاعة أولى' }, lawyer);
  assert.equal(s1.status, 201);
  const sessionId = s1.data.sessions[0].id;

  /* المحامي بلا صلاحية حذف عامة يحذف المسودة */
  const removed = await call('DELETE', `/api/arb/cases/${caseId}/sessions/${sessionId}`, null, lawyer);
  assert.equal(removed.status, 200);
  assert.equal(removed.data.sessions.length, 0);

  const audit = await db
    .prepare("SELECT * FROM audit_trail WHERE record_id = ? AND action = 'حذف مسودة جلسة تحكيم'")
    .bind(caseId)
    .all();
  assert.equal((audit.results || []).length, 1);
  assert.match(audit.results[0].after_json, /ARB-/);

  /* الحذف يحرر التسلسل لإنشاء جلسة بديلة */
  const again = await call('POST', `/api/arb/cases/${caseId}/sessions`, { session_date: '2026-02-11' }, lawyer);
  assert.equal(again.status, 201);
  assert.equal(again.data.sessions[0].seq, 1);

  /* المحضر المؤرشف يبقى محميًا من الحذف */
  const reloaded = (await call('GET', `/api/arb/cases/${caseId}`)).data;
  const expectedSeal = await signatureManifest(arbMinuteSignatureGroups(reloaded));
  env.signedFiles.set(
    'uploads/2026/05/min3.pdf',
    await QRCode.toBuffer(minuteQrPayload(again.data.sessions[0].minute_no, 1, 1, expectedSeal), { width: 480, margin: 4 })
  );
  const archived = await call(
    'POST',
    `/api/arb/cases/${caseId}/sessions/${again.data.sessions[0].id}/archive`,
    { file_key: 'uploads/2026/05/min3.pdf', file_name: 'محضر3.pdf', decisions: 'ختم المرافعة' },
    lawyer
  );
  assert.equal(archived.status, 200);
  const blocked = await call('DELETE', `/api/arb/cases/${caseId}/sessions/${again.data.sessions[0].id}`, null, lawyer);
  assert.equal(blocked.status, 423);
  assert.match(blocked.data.error, /مؤرشف/);
});

test.after(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});
