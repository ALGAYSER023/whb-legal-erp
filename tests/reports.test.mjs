/**
 * التقارير الإدارية والمالية الستة: بناء البيانات، الفلاتر، والتصدير.
 * التشغيل: node --test tests/reports.test.mjs
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureSchema } from '../worker/index.js';
import { handleReportsRoutes } from '../worker/reports-extra.js';
import { LocalD1 } from '../server/d1.js';

let dir;
let db;
let env;
const user = { id: 'admin-1', name: 'مدير المكتب', role: 'admin' };

const today = new Date().toISOString().slice(0, 10);
const shift = (days) => {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function insert(sql, values) {
  await db.prepare(sql).bind(...values).run();
}

async function call(key, query = '', action = '') {
  const url = new URL(
    `http://localhost/api/admin/reports/${key}${action ? `/${action}` : ''}${query ? `?${query}` : ''}`
  );
  const res = await handleReportsRoutes({
    request: new Request(url),
    env,
    url,
    method: 'GET',
    seg: ['api', 'admin', 'reports', key, ...(action ? [action] : [])],
    user,
  });
  return res;
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-reports-'));
  db = new LocalD1(path.join(dir, 'test.sqlite'));
  env = { DB: db, FILES: null, LICENSE: null };
  await ensureSchema(env);

  const now = new Date().toISOString();
  await insert(
    'INSERT INTO users (id, name, username, role, password_hash, active, created_at) VALUES (?,?,?,?,?,?,?)',
    ['admin-1', 'مدير المكتب', 'admin', 'admin', 'x', 1, now]
  );
  await insert(
    'INSERT INTO users (id, name, username, role, password_hash, active, created_at) VALUES (?,?,?,?,?,?,?)',
    ['lawyer-1', 'أحمد المحامي', 'ahmed', 'lawyer', 'x', 1, now]
  );
  await insert(
    'INSERT INTO clients (id, code, name, phone, created_at) VALUES (?,?,?,?,?)',
    ['client-1', 'C-001', 'موكل تجريبي', '777000111', now]
  );
  await insert(
    `INSERT INTO cases
      (id, case_number, client_id, type, court, status, subject, fee_currency, assigned_lawyer_id, opened_at, poa_number, poa_issued_at, poa_expires_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['case-1', 'CASE-001', 'client-1', 'مدني', 'المحكمة الابتدائية', 'قيد النظر', 'نزاع تجريبي', 'YER', 'lawyer-1', shift(-120), 'POA-1', shift(-400), shift(-5)]
  );
  await insert(
    `INSERT INTO cases
      (id, case_number, client_id, type, court, status, subject, fee_currency, assigned_lawyer_id, opened_at, poa_number, poa_issued_at, poa_expires_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['case-2', 'CASE-002', 'client-1', 'تجاري', 'المحكمة التجارية', 'منتهية', 'قضية منتهية', 'USD', 'lawyer-1', shift(-500), 'POA-2', shift(-700), shift(12)]
  );

  await insert(
    `INSERT INTO finance_invoices
      (id, invoice_number, seq, client_id, case_id, currency, issue_date, due_date, status, subtotal, total, paid_amount, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['invoice-1', 'INV-2026-0001', 1, 'client-1', 'case-1', 'YER', shift(-50), shift(-20), 'مستحقة', 500000, 500000, 100000, now, now]
  );
  await insert(
    `INSERT INTO finance_invoices
      (id, invoice_number, seq, client_id, case_id, currency, issue_date, due_date, status, subtotal, total, paid_amount, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['invoice-2', 'INV-2026-0002', 2, 'client-1', 'case-2', 'USD', shift(-120), shift(-100), 'مدفوعة جزئيًا', 1000, 1000, 200, now, now]
  );
  await insert(
    `INSERT INTO case_installments
      (id, case_id, seq, label, amount, due_date, paid, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    ['inst-1', 'case-1', 2, 'قسط ثانٍ', 300000, shift(-70), 0, now, now]
  );

  await insert(
    `INSERT INTO finance_transactions
      (id, direction, kind, case_id, client_id, amount, currency, method, txn_date, created_at, rate, base_amount)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['txn-1', 'قبض', 'أتعاب', 'case-1', 'client-1', 500000, 'YER', 'نقدًا', shift(-10), now, 1, 500000]
  );
  await insert(
    `INSERT INTO finance_transactions
      (id, direction, kind, case_id, client_id, amount, currency, method, txn_date, created_at, rate, base_amount)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['txn-2', 'صرف', 'مصروف', 'case-1', 'client-1', 100, 'USD', 'نقدًا', shift(-9), now, 530, 53000]
  );

  await insert(
    `INSERT INTO client_trust_transactions
      (id, client_id, direction, amount, currency, method, txn_date, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    ['trust-1', 'client-1', 'إيداع', 250000, 'YER', 'نقدًا', shift(-30), now]
  );
  await insert(
    `INSERT INTO client_trust_transactions
      (id, client_id, direction, amount, currency, method, txn_date, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
    ['trust-2', 'client-1', 'صرف', 50000, 'YER', 'نقدًا', shift(-10), now]
  );

  await insert(
    'INSERT INTO hearings (id, case_id, date, time, status, created_at) VALUES (?,?,?,?,?,?)',
    ['hearing-1', 'case-1', shift(5), '09:00', 'مجدولة', now]
  );
  await insert(
    'INSERT INTO hearings (id, case_id, date, time, status, created_at) VALUES (?,?,?,?,?,?)',
    ['hearing-2', 'case-1', shift(-20), '10:00', 'منعقدة', now]
  );
  await insert(
    'INSERT INTO tasks (id, title, assignee, due, done, created_at) VALUES (?,?,?,?,?,?)',
    ['task-1', 'مراجعة مذكرة', 'lawyer-1', shift(-3), 0, now]
  );
  await insert(
    'INSERT INTO case_deadlines (id, case_id, kind, basis, start_date, days, due_date, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    ['deadline-1', 'case-1', 'استئناف', 'حكم أول درجة', shift(-10), 15, shift(5), 'مفتوح', now, now]
  );

  await insert(
    `INSERT INTO estate_cases
      (id, ref, deceased_name, death_date, authority_type, commissioners_mode, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    ['estate-1', 'EST-001', 'المتوفى التجريبي', shift(-900), 'اختيار رضائي', 'قسّام فرد', 'قيد القسمة', now, now]
  );
});

after(async () => {
  await db?.close?.();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('التقارير الستة تُبنى من نفس البيانات وتحتوي أقسامًا وملخصًا', async () => {
  const keys = ['aging', 'revenue', 'trust', 'productivity', 'upcoming', 'registry'];
  for (const key of keys) {
    const res = await call(key);
    assert.equal(res.status, 200, `${key} status`);
    const data = await res.json();
    assert.equal(data.report.key, key);
    assert.ok(data.report.summary.length > 0, `${key} summary`);
    assert.ok(data.report.sections.length > 0, `${key} sections`);
    assert.ok(data.report.sections.some((part) => part.rows.length > 0), `${key} rows`);
  }
});

test('أعمار الديون تصنف الفواتير والأقساط في الفئات الصحيحة', async () => {
  const res = await call('aging', 'from=2020-01-01');
  const { report } = await res.json();
  const details = report.sections.find((part) => part.key === 'details');
  const invoice = details.rows.find((row) => row.record_id === 'invoice-1');
  const installment = details.rows.find((row) => row.record_id === 'inst-1');
  assert.ok(invoice);
  assert.equal(invoice.bucket, '0–30 يومًا');
  assert.equal(invoice.remaining, 400000);
  assert.equal(installment.bucket, '61–90 يومًا');
  assert.ok(report.sections.find((part) => part.key === 'aging_summary').rows.length >= 2);
});

test('فلتر العملة والمحامي يقلص النتائج', async () => {
  const usd = await call('revenue', 'currency=USD');
  const usdReport = (await usd.json()).report;
  assert.equal(usdReport.sections.find((part) => part.key === 'monthly').rows.every((r) => r.currency === 'USD'), true);

  const otherLawyer = await call('productivity', 'lawyer=missing-lawyer');
  const otherReport = (await otherLawyer.json()).report;
  assert.equal(otherReport.sections.find((part) => part.key === 'lawyers').rows.length, 0);
});

test('الإنتاجية والمواعيد تعرضان بيانات المحامي والقضايا', async () => {
  const productivity = (await (await call('productivity')).json()).report;
  const lawyer = productivity.sections.find((part) => part.key === 'lawyers').rows.find((row) => row.lawyer_id === 'lawyer-1');
  assert.ok(lawyer);
  assert.equal(lawyer.active, 1);
  assert.equal(lawyer.closed, 1);
  assert.equal(lawyer.overdue_tasks, 1);

  const upcoming = (await (await call('upcoming', 'window=7')).json()).report;
  const hearings = upcoming.sections.find((part) => part.key === 'hearings').rows;
  const deadlines = upcoming.sections.find((part) => part.key === 'deadlines').rows;
  assert.equal(hearings.length, 1);
  assert.equal(deadlines.length, 1);
  assert.equal(upcoming.summary[0].value, 2);
});

test('التركات تشمل مرحلة القسمة والمنتهية فقط ولا تشمل قيد الحصر', async () => {
  const now = new Date().toISOString();
  await insert(
    `INSERT INTO estate_cases
      (id, ref, deceased_name, death_date, authority_type, commissioners_mode, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    ['estate-2', 'EST-002', 'تركة قيد الحصر', shift(-800), 'اختيار رضائي', 'قسّام فرد', 'قيد الحصر', now, now]
  );
  const { report } = await (await call('registry')).json();
  const refs = report.sections.find((part) => part.key === 'estates').rows.map((row) => row.ref);
  assert.ok(refs.includes('EST-001'));
  assert.ok(!refs.includes('EST-002'));
});

test('التواريخ غير الواقعية وقيم التصفية الفارغة تُرفض أو تُستبدل بالافتراضي', async () => {
  const bad = await call('aging', 'from=2026-02-31');
  assert.equal(bad.status, 400);

  const blankTo = await call('aging', 'to=');
  assert.equal(blankTo.status, 200);
  const { report } = await blankTo.json();
  assert.equal(report.filters.to, new Date().toISOString().slice(0, 10));
});

test('إجماليات أعمار الديون تساوي مجموع الصفوف المعروضة', async () => {
  const { report } = await (await call('aging', 'from=2020-01-01')).json();
  const details = report.sections.find((part) => part.key === 'details').rows;
  const summaryRows = report.sections.find((part) => part.key === 'aging_summary').rows;
  const perCurrency = new Map();
  for (const row of details) perCurrency.set(row.currency, (perCurrency.get(row.currency) || 0) + row.remaining);
  for (const [currency, total] of perCurrency) {
    const item = report.summary.find((entry) => entry.currency === currency);
    assert.equal(item.value, Math.round(total * 100) / 100, currency);
    const bucketTotal = summaryRows
      .filter((row) => row.currency === currency)
      .reduce((sum, row) => sum + row.total, 0);
    assert.equal(bucketTotal, Math.round(total * 100) / 100, `${currency} buckets`);
  }
});

test('تقرير التركات يطبق فلتر التاريخ على جميع الحالات', async () => {
  const res = await call('registry', `from=${shift(1)}`);
  const { report } = await res.json();
  const estates = report.sections.find((part) => part.key === 'estates').rows;
  assert.equal(estates.length, 0);
  assert.equal(report.summary[0].value + report.summary[1].value, 0);
});

test('المحاسب يرى التقارير المالية فقط ولا يرى تقارير القضايا', async () => {
  const accountant = { id: 'accountant-1', name: 'المحاسب', role: 'accountant' };
  const url = new URL('http://localhost/api/admin/reports/productivity');
  const res = await handleReportsRoutes({
    request: new Request(url),
    env,
    url,
    method: 'GET',
    seg: ['api', 'admin', 'reports', 'productivity'],
    user: accountant,
  });
  assert.equal(res.status, 403);

  const metaUrl = new URL('http://localhost/api/admin/reports/meta');
  const metaRes = await handleReportsRoutes({
    request: new Request(metaUrl),
    env,
    url: metaUrl,
    method: 'GET',
    seg: ['api', 'admin', 'reports', 'meta'],
    user: accountant,
  });
  const meta = await metaRes.json();
  assert.ok(meta.reports.some((item) => item.key === 'aging'));
  assert.ok(!meta.reports.some((item) => item.key === 'productivity'));
});

test('صافي الريال اليمني يحوّل العملات الأجنبية بسعر المكتب لا 1:1', async () => {
  const now = new Date().toISOString();
  await insert(
    `INSERT INTO finance_transactions
      (id, direction, kind, case_id, client_id, amount, currency, method, txn_date, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ['txn-usd', 'قبض', 'أتعاب', 'case-1', 'client-1', 10, 'USD', 'نقدًا', shift(-2), now]
  );
  const rateRow = await db.prepare("SELECT rate_to_yer FROM currency_rates WHERE code = 'USD'").first();
  const rate = Number(rateRow?.rate_to_yer || 0);
  assert.ok(rate > 1, 'يجب أن يكون لسعر الدولار قيمة في جدول العملات');

  const { report } = await (await call('revenue', 'currency=USD')).json();
  const total = report.sections.find((part) => part.key === 'currency_totals').rows[0];
  /* الحركة القديمة (صرف 100 دولار) تحمل مبلغًا أساسيًا 53000، والجديدة بلا مبلغ أساسي */
  assert.equal(total.net, -90);
  assert.equal(total.net_yer, Math.round((10 * rate - 53000) * 100) / 100);
});

test('التصدير CSV وExcel والطباعة يعيدون المحتوى نفسه', async () => {
  const csv = await call('aging', 'format=csv', 'export');
  assert.equal(csv.status, 200);
  const csvText = await csv.text();
  assert.match(csvText, /أعمار الديون/);
  assert.match(csvText, /موكل تجريبي/);

  const excel = await call('revenue', 'format=excel', 'export');
  assert.equal(excel.status, 200);
  const xls = await excel.text();
  assert.match(xls, /<Workbook/);
  assert.match(xls, /الإيرادات والمصروفات/);

  const print = await call('trust', '', 'print');
  assert.equal(print.status, 200);
  const html = await print.text();
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /أمانات الموكلين/);
});
