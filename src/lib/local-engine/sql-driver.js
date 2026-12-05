/**
 * مشغّل SQLite محلي — واجهة صغيرة تفصل منطق D1 عن تنفيذ SQLite نفسه.
 *
 * نسختان فوق الواجهة نفسها:
 *  - sql.js (WASM) داخل WebView بلا أي وحدة أصلية.
 *  - better-sqlite3 في Node/Electron (اختبارات ومنسوب المكتب).
 *
 * كل دوال الواجهة غير متزامنة لتطابق عقد D1، وإن كان sql.js متزامنًا داخليًا.
 */

export function normalizeParam(value) {
  if (value === undefined) return null;
  if (value === true) return 1;
  if (value === false) return 0;
  if (value instanceof Date) return value.toISOString();
  return value;
}

export function normalizeParams(params) {
  return Array.isArray(params) ? params.map(normalizeParam) : [];
}

function rowsFromStatement(statement) {
  const rows = [];
  while (statement.step()) rows.push(statement.getAsObject());
  return rows;
}

/**
 * مشغّل sql.js — يستقبل وحدة SQL الجاهزة (بعد initSqlJs)
 * @param {any} SQL
 * @param {{ bytes?: Uint8Array | null, onWrite?: (() => void) | null }} [options]
 */
export function createSqlJsDriver(SQL, { bytes = null, onWrite = null } = {}) {
  let db = bytes && bytes.length ? new SQL.Database(bytes) : new SQL.Database();
  const notify = () => {
    if (onWrite) onWrite();
  };

  const lastInsertId = () => {
    const result = db.exec('SELECT last_insert_rowid() AS id');
    return Number(result?.[0]?.values?.[0]?.[0] || 0);
  };

  return {
    kind: 'sql.js',
    async exec(sql) {
      db.exec(String(sql));
      notify();
    },
    async run(sql, params = []) {
      db.run(String(sql), normalizeParams(params));
      const changes = db.getRowsModified();
      const lastRowId = lastInsertId();
      notify();
      return { changes, lastInsertRowid: lastRowId };
    },
    async all(sql, params = []) {
      const statement = db.prepare(String(sql));
      try {
        statement.bind(normalizeParams(params));
        return rowsFromStatement(statement);
      } finally {
        statement.free();
      }
    },
    async get(sql, params = []) {
      const statement = db.prepare(String(sql));
      try {
        statement.bind(normalizeParams(params));
        if (!statement.step()) return null;
        return statement.getAsObject();
      } finally {
        statement.free();
      }
    },
    async close() {
      db.close();
    },
    /** بايتات القاعدة كاملة — للحفظ الدوري في تخزين الجهاز */
    export() {
      return db.export();
    },
    /** استبدال القاعدة ببايتات نسخة سبق التحقق من سلامتها. */
    async replace(nextBytes) {
      if (!nextBytes?.length) throw new Error('بايتات قاعدة البيانات فارغة');
      const previous = db;
      const next = new SQL.Database(nextBytes);
      try {
        next.exec('SELECT COUNT(*) FROM sqlite_master');
      } catch (error) {
        next.close();
        throw new Error(`قاعدة البيانات المستعادة غير صالحة: ${error?.message || error}`);
      }
      db = next;
      try {
        previous.close();
      } catch {
        /* القاعدة السابقة قد تكون مغلقة */
      }
      notify();
    },
    async transaction(fn) {
      db.run('BEGIN');
      try {
        const result = await fn();
        db.run('COMMIT');
        return result;
      } catch (error) {
        try {
          db.run('ROLLBACK');
        } catch {
          /* معاملة أُغلقت تلقائيًا */
        }
        throw error;
      }
    },
  };
}
