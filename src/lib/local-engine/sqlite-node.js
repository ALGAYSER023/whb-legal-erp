/**
 * مشغّل SQLite لـ Node/Electron فوق better-sqlite3 — للمنسوب المكتبي والاختبارات.
 * لا يُستورد من حزمة المتصفح أبدًا؛ راية محرّك الجهاز تستخدم نسخة WASM.
 */
import Database from 'better-sqlite3';

export function createNodeDriver(databasePath = ':memory:') {
  const db = new Database(databasePath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');

  return {
    kind: 'better-sqlite3',
    async exec(sql) {
      db.exec(String(sql));
    },
    async run(sql, params = []) {
      const info = db.prepare(String(sql)).run(...params);
      return { changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
    },
    async all(sql, params = []) {
      return db.prepare(String(sql)).all(...params);
    },
    async get(sql, params = []) {
      return db.prepare(String(sql)).get(...params) ?? null;
    },
    async close() {
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        /* ignore */
      }
      db.close();
    },
    export() {
      return db.serialize();
    },
    async transaction(fn) {
      const run = db.transaction(() => fn());
      return run();
    },
  };
}
