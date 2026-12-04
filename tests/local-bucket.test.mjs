/**
 * مخزن الملفات المحلي يجب أن يحاكي R2ObjectBody: مسارات تنزيل PDF
 * تقرأ arrayBuffer/text مباشرة لا body فقط. غيابها كان يُرجع 500 عند التنزيل.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalBucket } from '../server/files.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whb-bucket-'));

test('LocalBucket.get يعيد body وarrayBuffer وtext لنفس البايتات', async () => {
  const bucket = new LocalBucket(tmp);
  const bytes = new TextEncoder().encode('%PDF-1.7\nاختبار');
  await bucket.put('prints/test.pdf', bytes, { httpMetadata: { contentType: 'application/pdf' } });

  const object = await bucket.get('prints/test.pdf');
  assert.ok(object);
  assert.equal(object.httpMetadata.contentType, 'application/pdf');

  const buffer = new Uint8Array(await object.arrayBuffer());
  assert.deepEqual([...buffer], [...bytes]);

  const second = await bucket.get('prints/test.pdf');
  assert.match(await second.text(), /^%PDF-1\.7/);

  const third = await bucket.get('prints/test.pdf');
  assert.deepEqual([...new Uint8Array(await new Response(third.body).arrayBuffer())], [...bytes]);

  assert.equal(await bucket.get('prints/missing.pdf'), null);
  fs.rmSync(tmp, { recursive: true, force: true });
});
