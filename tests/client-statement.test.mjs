/**
 * اختبار تكاملي لكشف حساب الموكل وفواتير الأتعاب.
 * التشغيل: node --test tests/client-statement.test.mjs
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureSchema } from '../worker/index.js';
import { handleClientRoutes } from '../worker/clients-extra.js';
import { handleFinanceRoutes } from '../worker/finance-extra.js';
import { LocalD1 } from '../server/d1.js';

const ADMIN = { id: 'u-admin', name: 'مدير', username: 'admin', role: 'admin' };
const PERMS = {
  modules: ['clients', 'finance'],
  canEdit: true,
  canDelete: true,
  canWrite: (mod) => ['clients', 'finance'].includes(mod),
};
let dir;
let db;
let env;

const now = new Date().toISOString();

async function call(handler, method, route, body, perms = PERMS) {
  const request = new Request(`http://localhost${route}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const url = new URL(request.url);
  const res = await handler({
    request,
    env,
    url,
    path: url.pathname,
    method,
    seg: url.pathname.split('/').filter(Boolean),
    user: ADMIN,
    perms,
    sameOrigin: () => true,
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* HTML */
  }
  return { status: res.status, data, headers: res.headers };
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-statement-'));
  db = new LocalD1(path.join(dir, 'test.sqlite'));
  env = {
    DB: db,
    FILES: { head: async () => null, get: async () => null, delete: async () => {} },
    LICENSE: { maxUsers: 20, office: 'مكتب الاختبار' },
  };
  await ensureSchema(env);
  await db
    .prepare('INSERT INTO clients (id, code, name, type, phone, status, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind('c1', 'CL-1', 'موكل الاختبار', 'فرد', '777000000', 'نشط', now)
    .run();
  await db
    .prepare(
      `INSERT INTO cases (id, case_number, client_id, type, court, status, subject, fee_total, fee_currency, opened_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('k1', 'CASE-1', 'c1', 'مدني', 'المحكمة', 'قيد النظر', 'قضية تجارية', 0, 'YER', now)
    .run();
  await db
    .prepare(
      `INSERT INTO cases (id, case_number, client_id, type, court, status, subject, fee_total, fee_currency, opened_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('k2', 'CASE-2', 'c1', 'مدني', 'المحكمة', 'قيد النظر', 'قضية دولية', 0, 'USD', now)
    .run();
  await db
    .prepare(
      `INSERT INTO case_installments (id, case_id, seq, label, amount, due_date, paid, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .bind('i1', 'k1', 1, 'القسط الأول', 1000, '2026-01-10', 0, now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO case_installments (id, case_id, seq, label, amount, due_date, paid, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    )
    .bind('i2', 'k2', 1, 'القسط الدولي', 500, '2026-02-10', 0, now, now)
    .run();
  await db
    .prepare(
      `INSERT INTO finance_transactions (id, direction, kind, case_id, client_id, amount, currency, txn_date, reference, note, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('t1', 'قبض', 'أتعاب قضية', 'k1', 'c1', 400, 'YER', '2026-01-20', 'REC-1', 'دفعة أولى', now)
    .run();
  await db
    .prepare(
      `INSERT INTO finance_transactions (id, direction, kind, case_id, client_id, amount, currency, txn_date, reference, note, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
    .bind('t2', 'صرف', 'رسوم قضائية', 'k1', 'c1', 100, 'YER', '2026-01-15', 'EXP-1', 'رسوم', now)
    .run();
  await db
    .prepare(
      `INSERT INTO client_trust_transactions (id, client_id, direction, amount, currency, txn_date, note, created_at)
       VALUES (?,?,?,?,?,?,?,?)`
    )
    .bind('tr1', 'c1', 'إيداع', 300, 'YER', '2026-01-05', 'أمانة', now)
    .run();
});

after(async () => {
  await db?.close?.();
});

test('كشف الحساب يجمع الأتعاب والمصروفات والمقبوضات والأمانات لكل عملة', async () => {
  const { status, data } = await call(handleClientRoutes, 'GET', '/api/clients/c1/statement');
  assert.equal(status, 200);
  assert.equal(data.currencies.length, 2);
  const yer = data.currencies.find((row) => row.currency === 'YER');
  assert.equal(yer.agreed_fees, 1000);
  assert.equal(yer.court_expenses, 100);
  assert.equal(yer.receipts, 400);
  assert.equal(yer.outstanding, 700);
  assert.equal(yer.trust_balance, 300);
  const usd = data.currencies.find((row) => row.currency === 'USD');
  assert.equal(usd.agreed_fees, 500);
  assert.equal(usd.outstanding, 500);
  assert.equal(usd.trust_balance, 0);
  assert.equal(data.movements.filter((row) => row.currency === 'YER').length, 3);
});

test('التصفية حسب القضية والعملة تعزل الحركات', async () => {
  const { status, data } = await call(handleClientRoutes, 'GET', '/api/clients/c1/statement?case_id=k2&currency=USD');
  assert.equal(status, 200);
  assert.equal(data.currencies.length, 1);
  assert.equal(data.currencies[0].outstanding, 500);
  assert.ok(data.movements.every((row) => row.case_id === 'k2'));
});

test('إصدار فاتورة من بند أتعاب وطباعتها ومنع التكرار', async () => {
  const created = await call(handleFinanceRoutes, 'POST', '/api/finance/invoices', {
    client_id: 'c1',
    case_id: 'k1',
    currency: 'YER',
    schedule_ids: ['i1'],
    due_date: '2027-03-01',
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.match(created.data.invoice.invoice_number, /^ف-[٠-٩]{4}-٠٠٠١$/);
  assert.equal(created.data.invoice.total, 1000);
  assert.equal(created.data.invoice.status, 'مستحقة');

  const duplicate = await call(handleFinanceRoutes, 'POST', '/api/finance/invoices', {
    client_id: 'c1',
    currency: 'YER',
    schedule_ids: ['i1'],
  });
  assert.equal(duplicate.status, 409);

  const printed = await call(handleFinanceRoutes, 'GET', `/api/finance/invoices/${created.data.invoice.id}/print`);
  assert.equal(printed.status, 200);
  assert.match(String(printed.headers.get('content-type')), /text\/html/);
  assert.match(printed.data, /فاتورة أتعاب/);
  assert.match(printed.data, /ألف/);
});

test('طباعة كشف الحساب A4 عربية', async () => {
  const { status, data, headers } = await call(handleClientRoutes, 'GET', '/api/clients/c1/statement/print');
  assert.equal(status, 200);
  assert.match(String(headers.get('content-type')), /text\/html/);
  assert.match(data, /كشف حساب الموكل الشامل/);
  assert.match(data, /الأتعاب المتفق عليها/);
  /* شريط أزرار الطباعة حُذف من الصفحة: الطباعة من الواجهة، وتُختم الصفحة بخانات التوقيع */
  assert.match(data, /<div class="sign"><div>المحاسب<\/div><div>الموكل<\/div><div>ختم المكتب<\/div><\/div>/);
});

test('منع الوصول بلا صلاحية مالية', async () => {
  const denied = await call(handleClientRoutes, 'GET', '/api/clients/c1/statement', null, {
    modules: ['clients'],
    canEdit: true,
    canDelete: false,
    canWrite: (mod) => mod === 'clients',
  });
  assert.equal(denied.status, 403);
});
