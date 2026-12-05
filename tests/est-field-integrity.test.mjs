/**
 * فحص سلامة تقارير الميدان في ملفات التركة:
 * يجمع تقارير المسح والتثمين من كل الملفات، ويقارن SHA-256 والحجم
 * بما هو مسجل، ويعيد المفقود والمستبدل. الفحص للقراءة فقط:
 * لا يولّد PDF ولا يكتب في المخزن أو سجلات التقارير.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalD1 } from '../server/d1.js';
import { ensureEstSchema, handleEstRoutes } from '../worker/est-engine.js';

const ADMIN = { id: 'u-admin', name: 'مدير المكتب', username: 'admin', role: 'admin' };
const SURVEYOR = { id: 'u-surveyor', name: 'مهندس المسح', username: 'surveyor', role: 'surveyor' };
const PERMS = { modules: ['estates'], canEdit: true, canDelete: true };
const FIELD_PERMS = { modules: ['estates', 'tasks'], canEdit: false, canDelete: false };
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

test('فحص تقارير الميدان يجمع الملفات ويحدد المفقود والمستبدل دون تعديل', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-est-integrity-'));
  const db = new LocalD1(path.join(dataDir, 'est.db'));
  const objects = new Map();
  let writes = 0;
  const env = {
    DB: db,
    FILES: {
      get: async (key) => {
        if (!objects.has(key)) return null;
        return { arrayBuffer: async () => objects.get(key) };
      },
      put: async (key, bytes) => {
        writes += 1;
        objects.set(key, bytes);
        return { key };
      },
    },
  };

  try {
    await ensureEstSchema(env);
    const now = '2026-12-05T10:00:00.000Z';
    for (const [id, caseNo, name] of [
      ['case-a', 'EST-2026-0001', 'عبدالله علي'],
      ['case-b', 'EST-2026-0002', 'محمد يحيى'],
    ]) {
      await db
        .prepare(
          `INSERT INTO est_cases (id, case_no, opened_at, subject, deceased_name, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?)`
        )
        .bind(id, caseNo, now, 'قسمة تركة', name, now, now)
        .run();
    }

    const matchBytes = Buffer.from('%PDF-1.4\nمطابق\n%%EOF');
    const tamperedBytes = Buffer.from('%PDF-1.4\nاستُبدل بعد التسجيل\n%%EOF');
    const matchKey = 'prints/est/case-a/survey-v1-match.pdf';
    const missingKey = 'prints/est/case-a/valuation-v1-missing.pdf';
    const replacedKey = 'prints/est/case-b/survey-v1-replaced.pdf';
    objects.set(matchKey, matchBytes);
    objects.set(replacedKey, tamperedBytes);
    const replacedRecordedSha = sha(Buffer.from('%PDF-1.4\nالنسخة الأصلية\n%%EOF'));

    const reports = [
      ['rep-ok', 'case-a', 'survey', matchKey, sha(matchBytes), matchBytes.length, 1],
      ['rep-missing', 'case-a', 'valuation', missingKey, sha(Buffer.from('مفقود')), 10, 1],
      ['rep-replaced', 'case-b', 'survey', replacedKey, replacedRecordedSha, 24, 1],
    ];
    for (const [id, caseId, kind, key, digest, size, version] of reports) {
      await db
        .prepare(
          `INSERT INTO est_field_reports
             (id, case_id, user_id, kind, status, data, created_at, updated_at,
              pdf_key, pdf_sha256, pdf_size, pdf_version, pdf_generated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .bind(id, caseId, ADMIN.id, kind, 'مرفوع للمكتب', '{}', now, now, key, digest, size, version, now)
        .run();
    }
    await db
      .prepare(
        `INSERT INTO est_field_reports
           (id, case_id, user_id, kind, status, data, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?)`
      )
      .bind('rep-draft', 'case-b', ADMIN.id, 'valuation', 'مسودة', '{}', now, now)
      .run();

    const snapshot = await db
      .prepare(
        `SELECT id, pdf_key, pdf_sha256, pdf_size, pdf_version, updated_at
           FROM est_field_reports ORDER BY id`
      )
      .all();

    const request = new Request('http://localhost/api/est/reports/integrity');
    const res = await handleEstRoutes({
      request,
      env,
      url: new URL(request.url),
      path: '/api/est/reports/integrity',
      method: 'GET',
      seg: ['api', 'est', 'reports', 'integrity'],
      user: ADMIN,
      perms: PERMS,
      sameOrigin: () => true,
    });
    assert.ok(res, 'يجب أن يعالج الموجّه مسار فحص تقارير الميدان');
    assert.equal(res.status, 200);
    const body = await res.json();

    assert.equal(body.read_only, true);
    assert.equal(body.totals.cases, 2);
    assert.equal(body.totals.reports, 4);
    assert.equal(body.totals.with_pdf, 3);
    assert.equal(body.totals.ok, 1);
    assert.equal(body.totals.missing, 1);
    assert.equal(body.totals.replaced, 1);
    assert.equal(body.totals.not_generated, 1);
    assert.equal(body.issues.length, 2);

    const missing = body.missing[0];
    assert.equal(missing.report_id, 'rep-missing');
    assert.equal(missing.kind, 'valuation');
    assert.equal(missing.actual_sha256, '');
    assert.match(missing.reason, /غير موجود/);

    const replaced = body.replaced[0];
    assert.equal(replaced.report_id, 'rep-replaced');
    assert.equal(replaced.recorded_sha256, replacedRecordedSha);
    assert.notEqual(replaced.actual_sha256, replacedRecordedSha);
    assert.match(replaced.reason, /لا يطابق/);

    const okItem = body.items.find((item) => item.report_id === 'rep-ok');
    assert.equal(okItem.status, 'ok');
    assert.equal(okItem.actual_sha256, sha(matchBytes));

    /* للقراءة فقط: لا توليد ولا كتابة، وسجلات التقارير لم تتغير. */
    assert.equal(writes, 0, 'يجب ألا يكتب الفحص أي ملف جديد');
    const after = await db
      .prepare(
        `SELECT id, pdf_key, pdf_sha256, pdf_size, pdf_version, updated_at
           FROM est_field_reports ORDER BY id`
      )
      .all();
    assert.deepEqual(after.results, snapshot.results);
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('مهندس المسح الميداني يرى عدم تطابق بصمة PDF ولا يولّد نسخة بديلة', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-est-field-verify-'));
  const db = new LocalD1(path.join(dataDir, 'est.db'));
  const recordedBytes = Buffer.from('%PDF-1.4\nالنسخة التي وُلّدت وسُجّلت\n%%EOF');
  const tamperedBytes = Buffer.from('%PDF-1.4\nملف استُبدل بعد التسجيل\n%%EOF');
  let writes = 0;
  const key = 'prints/est/case-field/survey-v1-test.pdf';
  const env = {
    DB: db,
    FILES: {
      get: async (requested) =>
        requested === key ? { arrayBuffer: async () => tamperedBytes } : null,
      put: async () => {
        writes += 1;
        throw new Error('يجب ألا يعيد فحص البصمة توليد أي ملف');
      },
    },
  };

  try {
    await ensureEstSchema(env);
    await db
      .prepare('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT, username TEXT, role TEXT)')
      .run();
    const now = '2026-12-05T11:00:00.000Z';
    await db
      .prepare(
        `INSERT INTO est_cases (id, case_no, opened_at, subject, deceased_name, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?)`
      )
      .bind('case-field', 'EST-2026-0099', now, 'قسمة تركة', 'سالم أحمد', now, now)
      .run();
    await db
      .prepare(
        `INSERT INTO est_case_assignments (id, case_id, user_id, duty, assigned_by, created_at)
         VALUES (?,?,?,?,?,?)`
      )
      .bind('assign-field', 'case-field', SURVEYOR.id, 'survey', ADMIN.id, now)
      .run();
    await db
      .prepare(
        `INSERT INTO est_field_reports
           (id, case_id, user_id, kind, status, data, created_at, updated_at,
            pdf_key, pdf_sha256, pdf_size, pdf_version, pdf_generated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .bind(
        'rep-field',
        'case-field',
        SURVEYOR.id,
        'survey',
        'مرفوع للمكتب',
        '{}',
        now,
        now,
        key,
        sha(recordedBytes),
        recordedBytes.length,
        3,
        now
      )
      .run();

    const request = new Request('http://localhost/api/est/cases/case-field/survey/verify');
    const res = await handleEstRoutes({
      request,
      env,
      url: new URL(request.url),
      path: '/api/est/cases/case-field/survey/verify',
      method: 'GET',
      seg: ['api', 'est', 'cases', 'case-field', 'survey', 'verify'],
      user: SURVEYOR,
      perms: FIELD_PERMS,
      sameOrigin: () => true,
    });
    assert.ok(res, 'يجب أن يصل المساح إلى مسار التحقق من الميدان');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, false);
    assert.equal(body.match, false);
    assert.equal(body.pdf_version, 3);
    assert.equal(body.pdf_sha256, sha(recordedBytes));
    assert.equal(body.actual_sha256, sha(tamperedBytes));
    assert.match(body.reason, /لا يطابق/);
    assert.equal(writes, 0, 'التحقق الميداني للقراءة فقط ولا يعيد التوليد');
  } finally {
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
