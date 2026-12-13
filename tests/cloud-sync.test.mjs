/**
 * المزامنة السحابية: جهازان مستقلان + وسيط وهمي.
 * يتحقق من: التقاط التغييرات، التشفير، الرفع والجلب، تحديث الأحدث، والحذف.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { createLocalEngine } from '../src/lib/local-engine/engine.js';
import { createSqlJsDriver } from '../src/lib/local-engine/sql-driver.js';
import { createMemoryStore } from '../src/lib/local-engine/memory-store.js';
import { createCloudSyncEngine } from '../shared/cloud-sync-engine.js';

const require = createRequire(import.meta.url);
const WASM = require.resolve('sql.js/dist/sql-wasm.wasm');
const SQL = await initSqlJs({ locateFile: () => WASM });

const envelopeStore = [];
let seq = 0;

const hubFetch = async (url, init = {}) => {
  const parsed = new URL(url);
  if (parsed.pathname === '/v1/push') {
    const body = JSON.parse(String(init.body || '{}'));
    envelopeStore.push({ seq: (seq += 1), device: body.device, envelope: body.envelope });
    return Response.json({ ok: true, seq });
  }
  if (parsed.pathname === '/v1/pull') {
    const since = Number(parsed.searchParams.get('since')) || 0;
    const device = parsed.searchParams.get('device') || '';
    return Response.json({
      ok: true,
      envelopes: envelopeStore.filter((item) => item.seq > since && item.device !== device),
      latest: seq,
    });
  }
  return Response.json({ error: 'not found' }, { status: 404 });
};

async function device(name) {
  const store = createMemoryStore();
  const driver = createSqlJsDriver(SQL, { bytes: null, onWrite: () => {} });
  const local = await createLocalEngine({ driver, store });
  const sync = createCloudSyncEngine({
    db: local.DB,
    files: local.FILES,
    config: {
      enabled: true,
      hubUrl: 'https://hub.test',
      officeId: 'office-1',
      token: 'token-12345678901234567890',
      passphrase: 'office-secret-passphrase',
      deviceId: name,
    },
    fetchImpl: hubFetch,
  });
  await sync.ensureSchema();
  return { local, sync };
}

test('المزامنة: تغيير جهاز يظهر في الجهاز الآخر ثم ينحذف', { timeout: 120000 }, async () => {
  const a = await device('laptop');
  const b = await device('phone');

  await a.local.DB.prepare(
    "INSERT INTO notifications (id, text, kind, at, unread) VALUES ('n-1', 'إشعار من اللابتوب', 'نظام', '2026-12-11T10:00:00.000Z', 1)"
  ).run();

  const pushed = await a.sync.syncNow();
  assert.equal(pushed.ok, true, JSON.stringify(pushed));
  assert.ok(envelopeStore.length >= 1);
  assert.ok(!String(envelopeStore[0].envelope).includes('إشعار'), 'المغلّف مشفّر ولا يحوي النص');

  const pulled = await b.sync.syncNow();
  assert.equal(pulled.ok, true, JSON.stringify(pulled));
  const onPhone = await b.local.DB.prepare("SELECT * FROM notifications WHERE id = 'n-1'").first();
  assert.equal(onPhone?.text, 'إشعار من اللابتوب');

  /* تحديث: الأحدث يفوز */
  await a.local.DB.prepare(
    "UPDATE notifications SET text = 'نسخة محدّثة', at = '2026-12-11T11:00:00.000Z' WHERE id = 'n-1'"
  ).run();
  await a.sync.syncNow();
  await b.sync.syncNow();
  const updated = await b.local.DB.prepare("SELECT * FROM notifications WHERE id = 'n-1'").first();
  assert.equal(updated?.text, 'نسخة محدّثة');

  /* حذف ينتقل أيضًا */
  await a.local.DB.prepare("DELETE FROM notifications WHERE id = 'n-1'").run();
  await a.sync.syncNow();
  await b.sync.syncNow();
  const gone = await b.local.DB.prepare("SELECT * FROM notifications WHERE id = 'n-1'").first();
  assert.equal(gone, null);

  /* ملف مرفق: يُنقل مع الصف ويُفكّ ويُعاد تشفيره بمفتاح الجهاز الآخر */
  await a.local.FILES.put('uploads/test/contract.txt', new TextEncoder().encode('نص العقد'), {
    httpMetadata: { contentType: 'text/plain' },
  });
  await a.local.DB.prepare(
    `INSERT INTO arb_cases (id, case_no, opened_at, subject, status, tribunal_type, deadline_start, deadline_due,
       agreement_file_key, created_at, updated_at)
     VALUES ('arb-file-1', 'ARB-SYNC-1', '2026-12-01', 'نزاع تجريبي', 'قيد التداول', 'محكم فرد',
       '2026-12-01', '2027-06-01', 'uploads/test/contract.txt', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`
  ).run();
  await a.sync.syncNow();
  await b.sync.syncNow();
  const remoteCase = await b.local.DB.prepare("SELECT * FROM arb_cases WHERE id = 'arb-file-1'").first();
  assert.equal(remoteCase?.case_no, 'ARB-SYNC-1');
  const remoteFile = await b.local.FILES.get('uploads/test/contract.txt');
  assert.ok(remoteFile, 'الملف المرفق لم يصل');
  assert.equal(await remoteFile.text(), 'نص العقد');
});
