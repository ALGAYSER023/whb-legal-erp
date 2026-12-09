/**
 * حارس صلاحيات الأدوار (RBAC) — الأدوار السبعة وعزل ملفات التركة.
 *
 * يتحقق أن الأدوار الميدانية (مساح/مثمّن/قسّام/أمين سر) لا ترى إلا ملفات
 * التركة المكلّفة بها، وأن كل دور لا يكتب إلا نوع بياناته، وأن المحاسب
 * والمحامي والمتدرب لا تتسع صلاحياتهم إلى وقائع التركات والقضايا العامة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureEstSchema, handleEstRoutes, areaToSqm } from '../worker/est-engine.js';
import { ROLE_LABELS, ROLE_PERMS, ROLE_ORDER, ESTATE_DUTIES } from '../shared/modules.js';
import { LAND_UNITS, toSquareMeters } from '../shared/land-units.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-rbac-'));
const db = new LocalD1(path.join(tmp, 'rbac.db'));
const env = { DB: db };

const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
const PERMS = { modules: ['estates'], canEdit: true, canDelete: true };
const SURVEYOR = { id: 'u-survey', name: 'م. مساح', username: 'surveyor1', role: 'surveyor' };
const APPRAISER = { id: 'u-worth', name: 'م. مثمّن', username: 'appraiser1', role: 'appraiser' };
const DIVIDER = { id: 'u-divide', name: 'عدل قسمة', username: 'divider1', role: 'divider' };
const CLERK = { id: 'u-clerk', name: 'أمين سر', username: 'clerk1', role: 'clerk' };

async function call(method, url, { user = ADMIN, body } = {}) {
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
    perms: PERMS,
    sameOrigin: () => true,
  });
  if (!res) return { status: 0 };
  const raw = await res.text();
  let data = raw;
  try {
    data = JSON.parse(raw);
  } catch {
    /* HTML */
  }
  return { status: res.status, data, contentType: res.headers.get('content-type') || '' };
}

const HEIRS = [
  { name: 'سعاد', gender: 'أنثى', relation: 'wife', status: 'حي' },
  { name: 'محمد', gender: 'ذكر', relation: 'son', status: 'حي' },
  { name: 'فاطمة', gender: 'أنثى', relation: 'daughter', status: 'حي' },
];

async function createCase(subject) {
  const res = await call('POST', '/api/est/cases', {
    body: {
      subject,
      request_date: '2026-03-01',
      deceased: { name: 'المورث', death_date: '2026-01-01' },
      heirs: HEIRS,
      assets: [{ title: 'أرض', area: 1, unit: 'قصبة هادوي', value: 1000000 }],
      liabilities: [],
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return res.data.case.id;
}

async function assign(caseId, userId, duty) {
  await db
    .prepare(
      'INSERT OR REPLACE INTO est_case_assignments (id, case_id, user_id, duty, assigned_by, created_at) VALUES (?,?,?,?,?,?)'
    )
    .bind(`as-${caseId}-${userId}`, caseId, userId, duty, ADMIN.id, new Date().toISOString())
    .run();
}

test('الأدوار السبعة الرسمية ومعاملات الوحدات اليمنية', () => {
  for (const role of ROLE_ORDER) {
    assert.ok(ROLE_LABELS[role], `الدور ${role} بلا تسمية`);
    assert.ok(Array.isArray(ROLE_PERMS[role]) || role === 'admin', `الدور ${role} بلا صلاحيات`);
  }
  assert.equal(ROLE_ORDER.length, 7);
  assert.equal(ROLE_LABELS.appraiser, 'مهندس مثمّن');
  assert.deepEqual(ROLE_PERMS.surveyor, ['estates', 'tasks']);
  assert.deepEqual(ROLE_PERMS.appraiser, ['estates', 'tasks']);
  assert.deepEqual(ROLE_PERMS.divider, ['estates', 'tasks']);
  assert.ok(!ROLE_PERMS.accountant.includes('cases'));
  assert.ok(!ROLE_PERMS.accountant.includes('estates'));
  assert.ok(ROLE_PERMS.clerk.includes('estates'));
  /* أمين السر يطبع محاضر التحكيم المكلّف بها ويرفع الموقّع — لا ينشئها */
  assert.ok(ROLE_PERMS.clerk.includes('arbitration'));
  assert.equal(ESTATE_DUTIES.surveyor, 'survey');
  assert.equal(ESTATE_DUTIES.appraiser, 'valuation');
  assert.equal(ESTATE_DUTIES.divider, 'divider');

  /* التحويلات: لبنة صنعاني 44.44، قصبة هادوي 29.16، عشاري 20.25، فدان 4200 */
  assert.equal(toSquareMeters(10, 'لبنة عشاري'), 444.4);
  assert.equal(toSquareMeters(2, 'قصبة هادوي'), 58.32);
  assert.equal(toSquareMeters(1, 'فدان'), 4200);
  assert.equal(LAND_UNITS.length, 6);
  assert.equal(areaToSqm(1, 'لبنة عشاري'), 44.44);
});

test('عزل ملفات التركة: المساح والمثمّن والقسمة وأمين السر', async () => {
  await ensureEstSchema(env);
  await db.prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, role TEXT)').run();
  await db.prepare('CREATE TABLE IF NOT EXISTS office_settings (setting_key TEXT PRIMARY KEY, setting_value TEXT)').run();
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS audit_trail (id TEXT PRIMARY KEY, table_name TEXT, record_id TEXT, action TEXT, actor_id TEXT, actor_name TEXT, actor_role TEXT, before_json TEXT, after_json TEXT, at TEXT)'
    )
    .run();
  await db
    .prepare('INSERT OR REPLACE INTO users (id, name, role) VALUES (?,?,?), (?,?,?)')
    .bind(SURVEYOR.id, SURVEYOR.name, 'surveyor', APPRAISER.id, APPRAISER.name, 'appraiser')
    .run();

  const caseA = await createCase('قسمة تركة أ');
  const caseB = await createCase('قسمة تركة ب');
  await assign(caseA, SURVEYOR.id, 'survey');
  await assign(caseB, APPRAISER.id, 'valuation');
  await assign(caseA, DIVIDER.id, 'divider');
  await assign(caseA, CLERK.id, 'clerk');

  /* قائمة التركات محصورة بالتكليف */
  const list = await call('GET', '/api/est/cases', { user: SURVEYOR });
  assert.equal(list.status, 200);
  assert.deepEqual(
    list.data.cases.map((c) => c.id),
    [caseA]
  );

  /* ملف غير مكلّف به = 403 */
  const denied = await call('GET', `/api/est/cases/${caseB}`, { user: SURVEYOR });
  assert.equal(denied.status, 403);

  /* المساح يكتب تقرير المسح فقط — لا التثمين ولا الجرد */
  const survey = await call('POST', `/api/est/cases/${caseA}/field-survey`, {
    user: SURVEYOR,
    body: {
      report: {
        match: { status: 'مطابقة تامة', notes: 'طوبقت البصائر' },
        area: { quantity: '10', unit: 'لبنة عشاري' },
        quality: 'أرض سكنية داخلية',
        divisibility: { verdict: 'قابل للقسمة والفرز العيني' },
        easements: { passages: 'ممر 3م', floods: 'منزل سيول', water: 'شِرب نصف يوم', windows: 'مطلات 2م' },
      },
      status: 'مرفوع للمكتب',
    },
  });
  assert.equal(survey.status, 200, JSON.stringify(survey.data));
  assert.equal(survey.data.data.quality, 'أرض سكنية داخلية');

  const readSurvey = await call('GET', `/api/est/cases/${caseA}/field-survey`, { user: SURVEYOR });
  assert.equal(readSurvey.status, 200);
  assert.equal(readSurvey.data.report.status, 'مرفوع للمكتب');
  assert.equal(readSurvey.data.units.length, 6);

  const surveyValuation = await call('POST', `/api/est/cases/${caseA}/valuation`, {
    user: SURVEYOR,
    body: { report: { final_value: 1 } },
  });
  assert.equal(surveyValuation.status, 403);

  /* المثمّن: تثمين ملفه فقط، وممنوع من المسح */
  const valuation = await call('POST', `/api/est/cases/${caseB}/valuation`, {
    user: APPRAISER,
    body: {
      report: {
        legal: { deed_no: 'D-1', violations: 'لا مخالفات' },
        field: { land_area: 400, building_area: 250, age: 12, depreciation_pct: 15 },
        methods: { cost: { rebuild_cost: 9000000, depreciation: 1350000, land_value: 6000000 } },
        final_value: 13650000,
      },
    },
  });
  assert.equal(valuation.status, 200, JSON.stringify(valuation.data));
  assert.equal(valuation.data.data.final_value, 13650000);

  const appraiserSurvey = await call('POST', `/api/est/cases/${caseB}/field-survey`, {
    user: APPRAISER,
    body: { report: { quality: 'عقار مبني' } },
  });
  assert.equal(appraiserSurvey.status, 403);

  /* القسّام: جرد الأصول والمسح مسموح، وتعديل الورثة ممنوع */
  const dividerAssets = await call('PUT', `/api/est/cases/${caseA}/assets`, {
    user: DIVIDER,
    body: { items: [{ title: 'حوش', area: 2, unit: 'قصبة هادوي', value: 500000 }] },
  });
  assert.equal(dividerAssets.status, 200, JSON.stringify(dividerAssets.data));

  const dividerHeirs = await call('PUT', `/api/est/cases/${caseA}/heirs`, {
    user: DIVIDER,
    body: { items: HEIRS },
  });
  assert.equal(dividerHeirs.status, 403);

  /* أمين السر: يقرأ الملف المكلّف، ولا يعدّل المسح */
  const clerkRead = await call('GET', `/api/est/cases/${caseA}`, { user: CLERK });
  assert.equal(clerkRead.status, 200);
  const clerkSurvey = await call('POST', `/api/est/cases/${caseA}/field-survey`, {
    user: CLERK,
    body: { report: { quality: 'عقار مبني' } },
  });
  assert.equal(clerkSurvey.status, 403);

  /* طباعة التقرير: HTML بمقاس A4 بترويسة المكتب */
  const print = await call('GET', `/api/est/cases/${caseA}/print/survey`, { user: SURVEYOR });
  assert.equal(print.status, 200);
  assert.match(String(print.data), /تقرير المسح الميداني/);
  assert.match(String(print.data), /10 لبنة عشاري|مطابقة تامة/);
});
