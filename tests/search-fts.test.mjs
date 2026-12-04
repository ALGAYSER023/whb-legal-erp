/**
 * R-30: فهرس FTS5 للمكتبة القانونية والأرشيف مع تجريد الجذور العربية.
 *
 * يثبت أن الفهرس يُبنى تلقائيًا، وأن المشغّلات تحدّثه عند الإدراج والتعديل،
 * وأن استعلام الجذر يطابق صيغة أخرى للكلمة (الاستئناف ← استئناف).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureSchema, arabicFtsQuery } from '../worker/index.js';

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-fts-'));
  const db = new LocalD1(path.join(dir, 'whb-legal.db'));
  return {
    dir,
    db,
    env: {
      DB: db,
      FILES: { async get() { return null; } },
      ASSETS: { fetch: async () => new Response('', { status: 404 }) },
      LICENSE: { maxUsers: 10, office: 'مكتب الاختبار' },
    },
  };
}

test('استعلام FTS العربي يجرّد السوابق ويطابق البادئة', () => {
  const query = arabicFtsQuery('الاستئناف والنفقة');
  assert.match(query, /"الاستئناف"\*/);
  assert.match(query, /"استئناف"\*/);
  assert.match(query, / AND /);
  assert.equal(arabicFtsQuery('   '), '');
});

test('فهرس مكتبة القانون والأرشيف يُبنى ويُحدَّث تلقائيًا مع تعديل الصف', async () => {
  const { dir, db, env } = makeEnv();
  try {
    await ensureSchema(env);
    const indexes = await db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('legal_sources_fts','archive_documents_fts')")
      .all();
    assert.equal(indexes.results.length, 2, 'فهرسا FTS5 لم يُنشآ');

    const now = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO archive_documents (id, title, year, type, ocr_text, barcode, added_at, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)`
      )
      .bind('arc-1', 'ملف استئناف تجاري', 2026, 'حكم', 'نص الحكم', 'WHB-ARC-1', now, now, now)
      .run();

    const find = (term) =>
      db
        .prepare('SELECT rowid FROM archive_documents_fts WHERE archive_documents_fts MATCH ?')
        .bind(arabicFtsQuery(term))
        .all();

    const before = await find('الاستئناف');
    assert.equal(before.results.length, 1, 'البحث بالجذر لم يجد صف الأرشيف');

    const other = await find('الجديد');
    assert.equal(other.results.length, 0);

    // تعديل الصف يجب أن يُحدّث الفهرس تلقائيًا (مشغّل AFTER UPDATE)
    await db.prepare('UPDATE archive_documents SET title = ? WHERE id = ?').bind('عقد جديد', 'arc-1').run();
    assert.equal((await find('الاستئناف')).results.length, 0, 'الفهرس احتفظ بالنص القديم');
    assert.equal((await find('الجديد')).results.length, 1, 'الفهرس لم يلتقط التعديل');

    // المكتبة: الفهرس موجود ويحمل tokenizer يزيل التشكيل
    const sql = await db
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'legal_sources_fts'")
      .first();
    assert.match(String(sql.sql), /remove_diacritics 2/);
  } finally {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
