/**
 * النسخ الاحتياطي المستقل: يُصدّر قاعدة SQLite ومفتاح المرفقات في ملف واحد،
 * ويُصدّر المستندات في ZIP، ثم يستعيد الكل على جهاز نظيف (مخزن وقاعدة جديدة)
 * ويتحقق من الدخول والقضية والمستند بالبايتات نفسها. كما يرفض نسخة معدّلة.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import initSqlJs from 'sql.js';
import { createLocalEngine } from '../src/lib/local-engine/engine.js';
import { createSqlJsDriver } from '../src/lib/local-engine/sql-driver.js';
import { createMemoryStore } from '../src/lib/local-engine/memory-store.js';
import { createFileCrypto } from '../src/lib/local-engine/file-crypto.js';
import {
  createDatabaseBackup,
  createDocumentsBackup,
  restoreDatabaseBackup,
  restoreDocumentsBackup,
} from '../src/lib/local-engine/backup.ts';
import { readZip } from '../src/lib/local-engine/zip.ts';

const require = createRequire(import.meta.url);
const SQL = await initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') });
const ORIGIN = 'http://localhost';
const PASSWORD = 'Standalone-Backup-2026!';
const BACKUP_PASSPHRASE = 'Backup-Passphrase-2026!';
const SOURCE_KEY = new Uint8Array(32).fill(7);
const CLEAN_KEY = new Uint8Array(32).fill(9);

function toBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

function fromBase64(value) {
  return new Uint8Array(Buffer.from(value, 'base64'));
}

async function decryptBackupPayload(text, passphrase) {
  const envelope = JSON.parse(text);
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: fromBase64(envelope.kdf.salt),
      iterations: Number(envelope.kdf.iterations),
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromBase64(envelope.cipher.iv),
      additionalData: new TextEncoder().encode(`whb-standalone-backup|${envelope.version}`),
    },
    key,
    fromBase64(envelope.cipher.data)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}

async function encryptBackupPayloadForTest(payload, passphrase, version = 3) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 310_000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const data = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode(`whb-standalone-backup|${version}`),
    },
    key,
    new TextEncoder().encode(JSON.stringify(payload))
  );
  return JSON.stringify({
    format: 'whb-standalone-backup',
    version,
    encrypted: true,
    created_at: payload.created_at,
    kdf: { name: 'PBKDF2-SHA256', iterations: 310_000, salt: toBase64(salt) },
    cipher: { name: 'AES-256-GCM', iv: toBase64(iv), data: toBase64(new Uint8Array(data)) },
  });
}

async function api(engine, method, route, { token, body, headers = {} } = {}) {
  const res = await engine.fetch(
    new Request(ORIGIN + route, {
      method,
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  );
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data, text };
}

async function makeEngine({ bytes = null, rawKey }) {
  const store = createMemoryStore();
  const driver = createSqlJsDriver(SQL, { bytes });
  let activeKey = toBase64(rawKey);
  const engine = await createLocalEngine({
    driver,
    store,
    fileCrypto: await createFileCrypto(rawKey),
  });
  /* الواجهة التي يضيفها محرّك WebView لإدارة المفتاح */
  engine.exportFileKey = async () => activeKey;
  engine.setFileKey = async (value) => {
    const next = fromBase64(value);
    assert.equal(next.length, 32);
    activeKey = value;
    engine.setFileCrypto(await createFileCrypto(next));
  };
  return { engine, store, driver };
}

test('استعادة قاعدة ومفاتيح ومستندات على جهاز نظيف تعيد كل البيانات', async () => {
  const source = await makeEngine({ rawKey: SOURCE_KEY });

  const setup = await api(source.engine, 'POST', '/api/auth/setup', {
    body: { username: 'admin', password: PASSWORD, full_name: 'مدير الجهاز' },
  });
  assert.equal(setup.status, 200, setup.text);
  const login = await api(source.engine, 'POST', '/api/auth/login', {
    body: { username: 'admin', password: PASSWORD, device: true },
  });
  assert.equal(login.status, 200, login.text);
  const token = login.data.token;

  const client = await api(source.engine, 'POST', '/api/clients', {
    token,
    body: { name: 'موكل النسخة الاحتياطية', type: 'فرد', phone: '777123456' },
  });
  assert.equal(client.status, 201, client.text);

  const created = await api(source.engine, 'POST', '/api/cases', {
    token,
    body: {
      subject: 'قضية على جهاز مستقل',
      type: 'مدني',
      client_id: client.data.item.id,
      venue_type: 'first',
      venue_governorate: 'sanaa',
      venue_entity: 'محكمة صنعاء الابتدائية',
      court_section: 'مدني',
    },
  });
  assert.equal(created.status, 201, created.text);

  const pdf = new TextEncoder().encode('%PDF-1.4\nمستند مستقل\n%%EOF');
  const form = new FormData();
  form.append('file', new Blob([pdf], { type: 'application/pdf' }), 'عقد-مستقل.pdf');
  const uploaded = await source.engine.fetch(
    new Request(`${ORIGIN}/api/files`, {
      method: 'POST',
      headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` },
      body: form,
    })
  );
  const uploadedData = await uploaded.json();
  assert.equal(uploaded.status, 200, JSON.stringify(uploadedData));

  await assert.rejects(
    createDatabaseBackup(source.engine, 'short'),
    /12 حرفًا على الأقل/
  );
  const database = await createDatabaseBackup(source.engine, BACKUP_PASSPHRASE);
  const documents = await createDocumentsBackup(source.engine);
  assert.equal(database.stats.cases, 1);
  assert.equal(database.stats.clients, 1);
  assert.equal(database.stats.files, 1);
  assert.equal(documents.count, 1);
  assert.equal(documents.bytes[0], 0x50, 'ZIP يبدأ بتوقيع PK');
  assert.ok(database.text.length > 1000);
  const envelope = JSON.parse(database.text);
  assert.equal(envelope.encrypted, true);
  assert.equal(envelope.version, 3);
  assert.equal(database.text.includes('file_key'), false, 'لا يُكتب مفتاح الملفات خارج الحمولة المشفرة');

  const payload = await decryptBackupPayload(database.text, BACKUP_PASSPHRASE);
  assert.equal(payload.keys.file_key, undefined, 'لا يُضمَّن مفتاح الملفات خامًا حتى بعد فك التشفير');
  assert.ok(payload.keys.wrapped_file_key, 'يُضمَّن مفتاح الملفات مغلّفًا فقط');
  assert.equal(
    JSON.stringify(payload.keys).includes(toBase64(SOURCE_KEY)),
    false,
    'المفتاح الخام لا يظهر داخل حمولة النسخة'
  );

  /* حتى لو أعاد كاتب النسخة وضع المفتاح الخام في حمولة مشفرة v3، ترفضه الاستعادة. */
  const rawKeyPayload = { ...payload, keys: { file_key: toBase64(SOURCE_KEY) } };
  const rawKeyEnvelope = await encryptBackupPayloadForTest(rawKeyPayload, BACKUP_PASSPHRASE, 3);

  /* ZIP مستندات محمول: الملف داخله نص عادي وليس مشفّرًا بمفتاح الجهاز */
  const zipFiles = readZip(documents.bytes);
  assert.ok(zipFiles.has('manifest.json'));
  assert.deepEqual(new Uint8Array(zipFiles.get(`documents/${uploadedData.key}`)), pdf);

  /* جهاز نظيف تمامًا: قاعدة جديدة ومخزن ملفات جديد ومفتاح مختلف */
  const clean = await makeEngine({ rawKey: CLEAN_KEY });
  const before = await api(clean.engine, 'GET', '/api/clients', { token });
  assert.equal(before.status, 401, 'الجهاز النظيف لا يملك الجلسة قبل الاستعادة');

  /* نسخة معدّلة تُرفض قبل أي كتابة */
  const tampered = JSON.parse(database.text);
  tampered.cipher.data = `${String(tampered.cipher.data).slice(0, -4)}AAAA`;
  await assert.rejects(
    restoreDatabaseBackup(clean.engine, JSON.stringify(tampered), BACKUP_PASSPHRASE),
    /كلمة السر غير صحيحة أو النسخة تالفة/
  );
  await assert.rejects(
    restoreDatabaseBackup(clean.engine, database.text, 'Wrong-Passphrase-2026!'),
    /كلمة السر غير صحيحة أو النسخة تالفة/
  );
  await assert.rejects(
    restoreDatabaseBackup(
      clean.engine,
      JSON.stringify({ format: 'whb-standalone-backup', version: 1, encrypted: false }),
      BACKUP_PASSPHRASE
    ),
    /نسخة قديمة غير مشفّرة/
  );
  await assert.rejects(
    restoreDatabaseBackup(clean.engine, rawKeyEnvelope, BACKUP_PASSPHRASE),
    /مفتاحًا خامًا/,
    'النسخة الحديثة لا تقبل مفتاح ملفات خامًا داخل الحمولة'
  );
  const stillEmpty = await api(clean.engine, 'GET', '/api/clients');
  assert.equal(stillEmpty.status, 401, 'الرفض لم يغيّر قاعدة الجهاز النظيف');

  const restored = await restoreDatabaseBackup(clean.engine, database.text, BACKUP_PASSPHRASE);
  assert.equal(restored.stats.cases, 1);
  const docsRestored = await restoreDocumentsBackup(clean.engine, documents.bytes);
  assert.equal(docsRestored.count, 1);

  const clients = await api(clean.engine, 'GET', '/api/clients', { token });
  assert.equal(clients.status, 200, clients.text);
  assert.ok(clients.data.items.some((row) => row.name === 'موكل النسخة الاحتياطية'));

  const cases = await api(clean.engine, 'GET', '/api/cases', { token });
  assert.equal(cases.status, 200, cases.text);
  assert.ok(cases.data.items.some((row) => row.id === created.data.item.id));

  const route = `/api/files/${String(uploadedData.key).split('/').map(encodeURIComponent).join('/')}`;
  const fetched = await clean.engine.fetch(
    new Request(ORIGIN + route, {
      headers: { Origin: ORIGIN, Authorization: `Bearer ${token}` },
    })
  );
  assert.equal(fetched.status, 200);
  assert.deepEqual(new Uint8Array(await fetched.arrayBuffer()), pdf);

  /* المستند أُعيد تشفيره على الجهاز الجديد بمفتاح النسخة، لا نصًا صريحًا */
  const stored = await clean.store.get(uploadedData.key);
  assert.equal(new TextDecoder().decode(stored.slice(0, 5)), 'WHBF1');

  const loginAgain = await api(clean.engine, 'POST', '/api/auth/login', {
    body: { username: 'admin', password: PASSWORD, device: true },
  });
  assert.equal(loginAgain.status, 200, loginAgain.text);

  /* النسخ v2 المشفّرة القديمة تبقى قابلة للاستعادة للتوافق فقط. */
  const legacy = await makeEngine({ rawKey: new Uint8Array(32).fill(5) });
  const legacyPayload = { ...payload, version: 2, keys: { file_key: toBase64(SOURCE_KEY) } };
  const legacyText = await encryptBackupPayloadForTest(legacyPayload, BACKUP_PASSPHRASE, 2);
  const legacyRestored = await restoreDatabaseBackup(legacy.engine, legacyText, BACKUP_PASSPHRASE);
  assert.equal(legacyRestored.stats.cases, 1);
  await legacy.engine.close();

  await source.engine.close();
  await clean.engine.close();
});
