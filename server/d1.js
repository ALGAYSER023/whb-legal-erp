/**
 * محوّل قاعدة بيانات محلي يوفر واجهة D1 (prepare/bind/first/all/run/batch)
 * فوق better-sqlite3 — نفس استعلامات worker/index.js تعمل دون تغيير.
 * جميع دوال التنفيذ غير المتزامنة تعيد Promise، مطابقةً لعقد D1.
 *
 * الحماية الساكنة (R-16): عند تمرير مفتاح المكتب تُشفَّر الحقول الحسّاسة
 * (AES-256-GCM) بمشغّلات SQLite تحفظها مشفّرة عند الكتابة، وتُفكّ تلقائيًا
 * عند قراءة الصفوف. الهجرة تُنفَّذ مرة واحدة للصفوف القديمة.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { FIELD_MAGIC, createFieldCipher, isEncryptedField } from './field-cipher.js';

/**
 * الحقول التي تُشفَّر ساكنًا. لا تشمل أي عمود يستخدمه البحث النصي أو
 * الفهارس (الاسم/الهاتف/الرقم القومي/موضوع القضية)، حتى يبقى البحث سريعًا
 * ولا تنكسر استعلامات القوائم.
 */
export const SENSITIVE_FIELDS = {
  clients: ['email', 'address', 'notes', 'guardian_name', 'guardian_relation', 'guardian_phone'],
  case_documents: ['description'],
  archive_documents: ['judgment_summary', 'client_phone', 'judge_panel', 'experts', 'library_note'],
  case_drafts: ['body'],
  estate_documents: ['description'],
};

function normalize(value) {
  if (value === undefined) return null;
  if (value === true) return 1;
  if (value === false) return 0;
  if (value instanceof Date) return value.toISOString();
  return value;
}

function tableOf(sql) {
  const match = /(?:from|into|update)\s+["'`]?([a-zA-Z_][\w]*)["'`]?/i.exec(String(sql || ''));
  return match ? match[1].toLowerCase() : null;
}

export class LocalD1 {
  constructor(dbPath, { fieldKey = null, fieldCipher = null } = {}) {
    this.dbPath = dbPath;
    this.db = null;
    this.fieldCipher = fieldCipher || (fieldKey ? createFieldCipher(fieldKey) : null);
    this._protectionReady = false;
    this.open();
  }

  open() {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    const db = new Database(this.dbPath);
    /* WAL: قراءة وكتابة متزامنة بلا تعطيل الواجهة، مع إعدادات سرعة محلية */
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    /* كاش وفهرسة مؤقتة في الذاكرة: استعلامات القوائم والبحث أسرع بلا قرص */
    db.pragma('cache_size = -65536');
    db.pragma('temp_store = MEMORY');
    db.pragma('mmap_size = 268435456');
    /* نقاط فحص دورية أقل: كتابة أسرع، وWAL لا ينمو بلا حد */
    db.pragma('wal_autocheckpoint = 1000');
    // منع تكرار المشغّلات عند تحديث الصف داخل المشغّل نفسه
    db.pragma('recursive_triggers = OFF');
    this.db = db;
    if (this.fieldCipher) {
      db.function('whb_enc', (value) => this.fieldCipher.encrypt(value));
      db.function('whb_dec', (value) => {
        if (!isEncryptedField(value)) return value;
        try {
          return this.fieldCipher.decrypt(value);
        } catch {
          return value;
        }
      });
    } else {
      // أداة/اختبار يفتح قاعدة سبق تشفيرها بلا مفتاح: تبقى القيم كما هي
      // ولا تُفشل المشغّلات الموجودة (تُقرأ مشفّرة، ويُكتب الجديد صريحًا
      // ثم تهاجره أول عملية تشغيل بالمفتاح).
      db.function('whb_enc', (value) => value);
      db.function('whb_dec', (value) => value);
    }
    this._protectionReady = false;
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
    this._protectionReady = false;
  }

  /**
   * يعيد ربط مفتاح الحقول الحسّاسة بعد استيراد مفتاح استعادة أو استعادة
   * نسخة تحمل مفتاحًا. الدوال المسجّلة تقرأ `this.fieldCipher` عند التنفيذ،
   * فتبدأ فورًا بفك الحقول بالمفتاح الجديد دون إعادة فتح القاعدة.
   */
  setFieldKey(key) {
    if (!this.db) throw new Error('قاعدة البيانات غير مفتوحة');
    this.fieldCipher = createFieldCipher(key);
    this.db.function('whb_enc', (value) => this.fieldCipher.encrypt(value));
    this.db.function('whb_dec', (value) => {
      if (!isEncryptedField(value)) return value;
      try {
        return this.fieldCipher.decrypt(value);
      } catch {
        return value;
      }
    });
    this._protectionReady = false;
  }

  /** نسخة متسقة من قاعدة البيانات إلى ملف (بدون WAL) */
  async backup(destination) {
    await this.db.backup(destination);
  }

  /**
   * ينشئ مشغّلات التشفير ويهاجر الصفوف القديمة مرة واحدة — بعد وجود الجداول.
   * المشغّلات تكتب القيمة مشفّرة تلقائيًا لكل إدراج/تحديث، فلا يعتمد الأمر
   * على انتباه كل مسار كتابة في worker.
   */
  ensureProtection() {
    if (!this.fieldCipher || this._protectionReady || !this.db) return;
    let tables;
    try {
      tables = new Set(
        this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => String(row.name).toLowerCase())
      );
    } catch {
      return;
    }
    const wanted = Object.keys(SENSITIVE_FIELDS);
    if (!wanted.every((table) => tables.has(table))) return;

    const run = this.db.transaction(() => {
      for (const [table, configured] of Object.entries(SENSITIVE_FIELDS)) {
        // نتجاهل أي عمود غير موجود في نسخة قديمة من المخطط بدل إفشال الحماية كلها
        const existing = new Set(
          this.db.prepare(`PRAGMA table_info("${table}")`).all().map((row) => String(row.name))
        );
        const columns = configured.filter((col) => existing.has(col));
        if (!columns.length) continue;
        const assignments = columns.map((col) => `"${col}" = whb_enc("${col}")`).join(', ');
        this.db
          .prepare(
            `CREATE TRIGGER IF NOT EXISTS "whb_enc_${table}_ins" AFTER INSERT ON "${table}"
             BEGIN UPDATE "${table}" SET ${assignments} WHERE rowid = NEW.rowid; END`
          )
          .run();
        this.db
          .prepare(
            `CREATE TRIGGER IF NOT EXISTS "whb_enc_${table}_upd" AFTER UPDATE ON "${table}"
             BEGIN UPDATE "${table}" SET ${assignments} WHERE rowid = NEW.rowid; END`
          )
          .run();
        // هجرة الصفوف القائمة: كل قيمة صريحة تُشفَّر مرة واحدة
        this.db
          .prepare(
            `UPDATE "${table}" SET ${assignments}
              WHERE ${columns.map((col) => `("${col}" IS NOT NULL AND "${col}" <> '' AND "${col}" NOT LIKE '${FIELD_MAGIC}%')`).join(' OR ')}`
          )
          .run();
      }
    });
    try {
      run();
      this._protectionReady = true;
    } catch (e) {
      console.error('field encryption init failed', e?.message || e);
    }
  }

  prepare(sql) {
    if (!this.db) throw new Error('قاعدة البيانات مغلقة');
    this.ensureProtection();
    return new LocalStatement(this, sql);
  }

  /** batch داخل معاملة واحدة — مثل D1 (يعيد Promise دائمًا) */
  async batch(statements) {
    if (!this.db) throw new Error('قاعدة البيانات مغلقة');
    this.ensureProtection();
    const runAll = this.db.transaction(() => statements.map((stmt) => stmt.runSync()));
    return runAll();
  }

  /** يفكّ تشفير الحقول الحسّاسة في صف نتيجة SELECT */
  decryptRow(sql, row) {
    if (!this.fieldCipher || !row || typeof row !== 'object') return row;
    const table = tableOf(sql);
    const columns = table ? SENSITIVE_FIELDS[table] : null;
    if (!columns) return row;
    for (const column of columns) {
      if (isEncryptedField(row[column])) {
        try {
          row[column] = this.fieldCipher.decrypt(row[column]);
        } catch {
          /* يبقى مشفّرًا بدل إظهار نص تالف */
        }
      }
    }
    return row;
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
    const row = this._prepared().get(...this.params) ?? null;
    return row ? this.database.decryptRow(this.sql, row) : null;
  }

  allSync() {
    const results = this._prepared().all(...this.params);
    return {
      success: true,
      results: this.database.fieldCipher ? results.map((row) => this.database.decryptRow(this.sql, row)) : results,
      meta: {},
    };
  }

  runSync() {
    const info = this._prepared().run(...this.params);
    return {
      success: true,
      meta: { changes: info.changes, last_row_id: Number(info.lastInsertRowid) },
    };
  }
}
