/**
 * محوّل قاعدة بيانات محلي يوفر واجهة D1 (prepare/bind/first/all/run/batch)
 * فوق better-sqlite3 — نفس استعلامات worker/index.js تعمل دون تغيير.
 * جميع دوال التنفيذ غير المتزامنة تعيد Promise، مطابقةً لعقد D1.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

function normalize(value) {
  if (value === undefined) return null;
  if (value === true) return 1;
  if (value === false) return 0;
  if (value instanceof Date) return value.toISOString();
  return value;
}

export class LocalD1 {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this.open();
  }

  open() {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const db = new Database(this.dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    this.db = db;
    return db;
  }

  close() {
    if (this.db) {
      try {
        this.db.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        /* ignore */
      }
      this.db.close();
      this.db = null;
    }
  }

  /** نسخة متسقة من قاعدة البيانات إلى ملف (بدون WAL) */
  async backup(destination) {
    await this.db.backup(destination);
  }

  prepare(sql) {
    if (!this.db) throw new Error('قاعدة البيانات مغلقة');
    return new LocalStatement(this, sql);
  }

  /** batch داخل معاملة واحدة — مثل D1 (يعيد Promise دائمًا) */
  async batch(statements) {
    if (!this.db) throw new Error('قاعدة البيانات مغلقة');
    const runAll = this.db.transaction(() => statements.map((stmt) => stmt.runSync()));
    return runAll();
  }
}

class LocalStatement {
  constructor(database, sql, params = []) {
    this.database = database;
    this.sql = sql;
    this.params = params;
  }

  bind(...params) {
    return new LocalStatement(this.database, this.sql, params.map(normalize));
  }

  _prepared() {
    if (!this.database.db) throw new Error('قاعدة البيانات مغلقة');
    return this.database.db.prepare(this.sql);
  }

  /**
   * الواجهة العامة تعيد Promise دائمًا — مثل D1 تمامًا — كي تعمل
   * استدعاءات .catch(...) و await في worker/index.js دون استثناء متزامن.
   */
  async first() {
    return this.firstSync();
  }

  async all() {
    return this.allSync();
  }

  async run() {
    return this.runSync();
  }

  firstSync() {
    return this._prepared().get(...this.params) ?? null;
  }

  allSync() {
    return { success: true, results: this._prepared().all(...this.params), meta: {} };
  }

  runSync() {
    const info = this._prepared().run(...this.params);
    return {
      success: true,
      meta: { changes: info.changes, last_row_id: Number(info.lastInsertRowid) },
    };
  }
}
