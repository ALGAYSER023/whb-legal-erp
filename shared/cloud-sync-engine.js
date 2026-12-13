/**
 * محرّك المزامنة المشترك — يعمل على الجوال (SQLite-WASM) وعلى خادم المكتب
 * (better-sqlite3) بنفس الطريقة. يعتمد واجهة D1 فقط (prepare/bind/all/run)
 * ومخزن ملفات بعقد R2 (get/put)، فلا يعرف مكان التشغيل.
 *
 * الطريقة: طابور محلي (outbox) يلتقط كل تغيير بمشغّلات SQLite، يُرفع مشفّرًا
 * إلى الوسيط السحابي عند توفر الإنترنت، ثم يُطبَّق على بقية الأجهزة. الأحدث
 * يفوز بمقارنة updated_at. لا يغادر الجهاز أي نص صريح.
 */
import {
  MAX_BATCH_ROWS,
  MAX_FILES_PER_BATCH,
  MAX_FILE_BYTES,
  SYNC_PROTOCOL,
  isFileColumn,
  isSyncableTable,
  normalizeEnvelope,
  remoteWins,
} from './cloud-sync.js';

const APP_LYING = 'applying';
const CURSOR = 'pull_cursor';
const SYNCED_FILE = (key) => `file:${key}`;

const enc = new TextEncoder();
const dec = new TextDecoder();

function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}

function fromBase64(text) {
  const raw = atob(String(text || ''));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

/** يشتق مفتاح المكتب من كلمة السر — نفس الكلمة على كل أجهزة المكتب */
async function deriveKey(passphrase, officeId) {
  if (!passphrase || passphrase.length < 10) throw new Error('كلمة سر المزامنة يجب أن تكون 10 أحرف على الأقل');
  const material = await crypto.subtle.importKey('raw', enc.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode(`whb-cloud-sync|${officeId}`), iterations: 210000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function seal(key, officeId, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(`${SYNC_PROTOCOL}|${officeId}`) },
      key,
      enc.encode(JSON.stringify(payload))
    )
  );
  const joined = new Uint8Array(iv.length + cipher.length);
  joined.set(iv, 0);
  joined.set(cipher, iv.length);
  return toBase64(joined);
}

async function openEnvelope(key, officeId, text) {
  const bytes = fromBase64(text);
  const iv = bytes.subarray(0, 12);
  const cipher = bytes.subarray(12);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`${SYNC_PROTOCOL}|${officeId}`) },
    key,
    cipher
  );
  return JSON.parse(dec.decode(plain));
}

const q = (name) => `"${String(name).replace(/"/g, '""')}"`;

export function createCloudSyncEngine({
  db,
  files,
  config,
  fetchImpl = (...args) => fetch(...args),
  onStatus = () => {},
  now = () => new Date().toISOString(),
}) {
  if (!db) throw new Error('محرّك المزامنة يحتاج قاعدة بيانات');
  const device = String(config?.deviceId || '').slice(0, 80) || `device-${Math.random().toString(36).slice(2, 10)}`;
  const hub = String(config?.hubUrl || '').replace(/\/+$/, '');
  const officeId = String(config?.officeId || '').trim().toLowerCase();
  const token = String(config?.token || '').trim();
  const passphrase = String(config?.passphrase || '');
  const enabled = Boolean(config?.enabled && hub && officeId && token && passphrase);
  let running = false;
  let columnsCache = new Map();

  const ready = () => enabled;

  async function ensureSchema() {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS cloud_sync_outbox (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          table_name TEXT NOT NULL,
          row_id TEXT NOT NULL,
          op TEXT NOT NULL,
          at TEXT NOT NULL
        )`
      )
      .run();
    await db
      .prepare('CREATE TABLE IF NOT EXISTS cloud_sync_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
      .run();
    const tables = await db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all();
    for (const row of tables.results || []) {
      const table = String(row.name || '');
      if (!isSyncableTable(table)) continue;
      const info = await db.prepare(`PRAGMA table_info(${q(table)})`).all();
      const columns = (info.results || []).map((c) => String(c.name));
      if (!columns.includes('id')) continue;
      columnsCache.set(table, columns);
      const hasId = 'id';
      const guard = `WHEN NOT EXISTS (SELECT 1 FROM cloud_sync_meta WHERE key='${APP_LYING}' AND value='1')`;
      for (const [suffix, event, body] of [
        ['ai', 'INSERT', `NEW.${q(hasId)}`],
        ['au', 'UPDATE', `NEW.${q(hasId)}`],
        ['ad', 'DELETE', `OLD.${q(hasId)}`],
      ]) {
        const op = suffix === 'ad' ? 'delete' : 'upsert';
        await db
          .prepare(
            `CREATE TRIGGER IF NOT EXISTS ${q(`cloud_sync_${table}_${suffix}`)} AFTER ${event} ON ${q(table)}
             ${guard}
             BEGIN
               INSERT INTO cloud_sync_outbox (table_name, row_id, op, at)
               VALUES ('${table.replace(/'/g, "''")}', ${body}, '${op}', datetime('now'));
             END`
          )
          .run();
      }
    }
    /* أول تفعيل: كل الصفوف القائمة تُعلَّم للرفع، فلا تبقى بيانات قديمة خارج المزامنة */
    if (!(await meta('seeded'))) {
      for (const table of columnsCache.keys()) {
        try {
          await db
            .prepare(
              `INSERT INTO cloud_sync_outbox (table_name, row_id, op, at)
               SELECT '${table}', id, 'upsert', datetime('now') FROM ${q(table)} WHERE id IS NOT NULL AND id <> ''`
            )
            .run();
        } catch {
          /* جدول قديم بلا عمود id متوافق — يُتجاوز */
        }
      }
      await setMeta('seeded', '1');
    }
    return columnsCache;
  }

  async function meta(key) {
    const row = await db.prepare('SELECT value FROM cloud_sync_meta WHERE key = ?').bind(key).first();
    return row?.value || '';
  }

  async function setMeta(key, value) {
    await db
      .prepare(
        `INSERT INTO cloud_sync_meta (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      .bind(key, String(value))
      .run();
  }

  async function tableColumns(table) {
    if (columnsCache.has(table)) return columnsCache.get(table);
    const info = await db.prepare(`PRAGMA table_info(${q(table)})`).all();
    const columns = (info.results || []).map((c) => String(c.name));
    columnsCache.set(table, columns);
    return columns;
  }

  /** أحدث تغيير لكل صف — الصفوف المتكررة تُختصر إلى الأخيرة */
  async function pendingChanges(limit = MAX_BATCH_ROWS) {
    const rows = await db
      .prepare('SELECT seq, table_name, row_id, op, at FROM cloud_sync_outbox ORDER BY seq ASC LIMIT ?')
      .bind(limit)
      .all();
    const latest = new Map();
    for (const row of rows.results || []) {
      const key = `${row.table_name}\u0000${row.row_id}`;
      latest.set(key, row);
    }
    return [...latest.values()];
  }

  async function readFilePayload(key) {
    if (!files?.get) return null;
    try {
      const object = await files.get(key);
      if (!object) return null;
      const bytes = new Uint8Array(await object.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_FILE_BYTES) return null;
      const mime = object.httpMetadata?.contentType || 'application/octet-stream';
      return { key, mime, data: toBase64(bytes) };
    } catch {
      return null;
    }
  }

  async function buildEnvelope() {
    const changes = await pendingChanges();
    if (!changes.length) return null;
    const rows = [];
    const filesOut = [];
    const seenFiles = new Set();
    for (const change of changes) {
      const table = String(change.table_name);
      if (!isSyncableTable(table)) continue;
      if (change.op === 'delete') {
        rows.push({ t: table, id: String(change.row_id), op: 'delete', at: change.at });
        continue;
      }
      let row;
      try {
        row = await db.prepare(`SELECT * FROM ${q(table)} WHERE id = ?`).bind(change.row_id).first();
      } catch {
        row = null;
      }
      if (!row) {
        rows.push({ t: table, id: String(change.row_id), op: 'delete', at: change.at });
        continue;
      }
      rows.push({ t: table, id: String(change.row_id), op: 'upsert', row, at: change.at });
      if (filesOut.length >= MAX_FILES_PER_BATCH) continue;
      for (const column of await tableColumns(table)) {
        if (!isFileColumn(column)) continue;
        const key = String(row[column] || '').trim();
        if (!key || seenFiles.has(key)) continue;
        if (await meta(SYNCED_FILE(key))) continue;
        seenFiles.add(key);
        const payload = await readFilePayload(key);
        if (payload) filesOut.push(payload);
      }
    }
    if (!rows.length && !filesOut.length) return null;
    return {
      payload: { v: 1, device, at: now(), rows, files: filesOut },
      maxSeq: changes.reduce((max, change) => Math.max(max, Number(change.seq) || 0), 0),
    };
  }

  async function deleteOutbox(maxSeq) {
    await db.prepare('DELETE FROM cloud_sync_outbox WHERE seq <= ?').bind(maxSeq).run();
  }

  async function push(key) {
    const built = await buildEnvelope();
    if (!built) return { pushed: 0 };
    const envelope = await seal(key, officeId, built.payload);
    const res = await fetchImpl(`${hub}/v1/push`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ device, envelope }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(`رفض الوسيط الحزمة: ${data?.error || res.status}`);
    }
    for (const file of built.payload.files) await setMeta(SYNCED_FILE(file.key), '1');
    await deleteOutbox(built.maxSeq);
    return { pushed: built.payload.rows.length, files: built.payload.files.length };
  }

  async function applyRows(rows) {
    if (!Array.isArray(rows) || !rows.length) return 0;
    const statements = [];
    const deletes = [];
    const ordered = [...rows].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
    for (const item of ordered) {
      const table = String(item?.t || '').toLowerCase();
      const id = String(item?.id || '');
      if (!isSyncableTable(table) || !id) continue;
      const columns = await tableColumns(table);
      if (!columns.length || !columns.includes('id')) continue;
      let local = null;
      try {
        local = await db.prepare(`SELECT * FROM ${q(table)} WHERE id = ?`).bind(id).first();
      } catch {
        local = null;
      }
      if (item.op === 'delete') {
        if (local) deletes.push({ table, id });
        continue;
      }
      const row = item.row && typeof item.row === 'object' ? item.row : null;
      if (!row) continue;
      if (!remoteWins(row, local, item.at, local?.updated_at || '')) continue;
      const cols = columns.filter((column) => Object.prototype.hasOwnProperty.call(row, column));
      if (!cols.includes('id')) continue;
      statements.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO ${q(table)} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
          )
          .bind(...cols.map((column) => row[column]))
      );
    }
    if (deletes.length) {
      for (const item of deletes) {
        statements.push(db.prepare(`DELETE FROM ${q(item.table)} WHERE id = ?`).bind(item.id));
      }
    }
    if (!statements.length) return 0;
    await setMeta(APP_LYING, '1');
    /*
     * الجهاز الآخر قد يحمل مستخدمين مختلفين (كل جهاز مدير نفسه)، ومراجع
     * created_by لا توجد محليًا. نعطّل فحص المفاتيح أثناء التطبيق فقط، ثم
     * نعيده؛ وكل صف يُطبّق وحده حتى لا يُسقط صفٌّ شاذٌّ بقية الحزمة.
     */
    try {
      await db.prepare('PRAGMA foreign_keys = OFF').run();
    } catch {
      /* مشغّل لا يدعم البراغما */
    }
    let applied = 0;
    try {
      for (const statement of statements) {
        try {
          await statement.run();
          applied += 1;
        } catch {
          /* صف غير متوافق مع نسخة مخطط أقدم — يُتجاوز */
        }
      }
    } finally {
      try {
        await db.prepare('PRAGMA foreign_keys = ON').run();
      } catch {
        /* ignore */
      }
      await setMeta(APP_LYING, '0');
    }
    return applied;
  }

  async function applyFiles(list) {
    if (!Array.isArray(list) || !list.length || !files?.put) return 0;
    let count = 0;
    for (const item of list) {
      const key = String(item?.key || '').trim();
      if (!key) continue;
      try {
        const existing = files.head ? await files.head(key).catch(() => null) : null;
        if (existing) continue;
        const bytes = fromBase64(item.data);
        await files.put(key, bytes, { httpMetadata: { contentType: item.mime || 'application/octet-stream' } });
        await setMeta(SYNCED_FILE(key), '1');
        count += 1;
      } catch {
        /* ملف تالف أو مفتاح غير مقبول — لا يوقف بقية الحزمة */
      }
    }
    return count;
  }

  async function pull(key) {
    const since = Number(await meta(CURSOR)) || 0;
    const res = await fetchImpl(`${hub}/v1/pull?since=${since}&device=${encodeURIComponent(device)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error(`تعذّر جلب المزامنة: ${res.status}`);
    const data = await res.json().catch(() => ({}));
    let applied = 0;
    let filesApplied = 0;
    let cursor = since;
    for (const item of data?.envelopes || []) {
      try {
        const payload = await openEnvelope(key, officeId, String(item.envelope || ''));
        const normalized = normalizeEnvelope(payload);
        filesApplied += await applyFiles(normalized.files);
        applied += await applyRows(normalized.rows);
      } catch (error) {
        /* حزمة جهاز بكلمة سر مختلفة: تُتجاوز ولا تُسقط المزامنة كلها */
        onStatus({ phase: 'skip', error: String(error?.message || error).slice(0, 200) });
      }
      cursor = Math.max(cursor, Number(item.seq) || 0);
    }
    if (cursor > since) await setMeta(CURSOR, String(cursor));
    return { applied, files: filesApplied, latest: Number(data?.latest) || cursor };
  }

  async function syncNow() {
    if (!ready()) return { ok: false, reason: 'not-configured' };
    if (running) return { ok: false, reason: 'busy' };
    running = true;
    try {
      await ensureSchema();
      onStatus({ phase: 'syncing' });
      const key = await deriveKey(passphrase, officeId);
      const pushed = { pushed: 0, files: 0 };
      /* عدة دفعات في المزامنة الواحدة: المكاتب الكبيرة تُرفع دون انتظار ساعات */
      for (let round = 0; round < 20; round += 1) {
        const batch = await push(key);
        pushed.pushed += Number(batch.pushed) || 0;
        pushed.files += Number(batch.files) || 0;
        if (!batch.pushed && !batch.files) break;
      }
      const pulled = await pull(key);
      onStatus({ phase: 'idle', at: now(), ...pushed, ...pulled });
      return { ok: true, ...pushed, ...pulled };
    } catch (error) {
      const message = String(error?.message || error);
      onStatus({ phase: 'error', error: message.slice(0, 300) });
      return { ok: false, error: message };
    } finally {
      running = false;
    }
  }

  return {
    enabled,
    device,
    syncNow,
    ensureSchema,
    pending: async () => {
      const row = await db.prepare('SELECT COUNT(*) AS n FROM cloud_sync_outbox').first().catch(() => null);
      return Number(row?.n) || 0;
    },
  };
}
