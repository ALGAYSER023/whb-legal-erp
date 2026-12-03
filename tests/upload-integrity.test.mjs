import test from 'node:test';
import assert from 'node:assert/strict';
import { idempotentUploadKey, uploadObjectName, deleteOrphanUploads } from '../worker/uploads.js';
import { uploadBatchId, uploadFileKey } from '../shared/upload-resume.js';

test('مفتاح الرفع idempotent ثابت لنفس المستخدم والمفتاح', async () => {
  const when = new Date('2026-12-02T10:00:00Z');
  const a = await idempotentUploadKey('u-1', 'batch:0', 'عقد.pdf', when);
  const b = await idempotentUploadKey('u-1', 'batch:0', 'عقد.pdf', when);
  const otherUser = await idempotentUploadKey('u-2', 'batch:0', 'عقد.pdf', when);
  const otherKey = await idempotentUploadKey('u-1', 'batch:1', 'عقد.pdf', when);
  assert.equal(a, b);
  assert.notEqual(a, otherUser);
  assert.notEqual(a, otherKey);
  assert.match(a, /^uploads\/2026\/12\/[a-f0-9]{40}-/);
  assert.equal(await idempotentUploadKey('u-1', '', 'x.pdf'), '');
});

test('اسم الكائن يمنع اجتياز المسار', () => {
  assert.equal(uploadObjectName('../../etc/passwd'), '.._.._etc_passwd');
  assert.equal(uploadObjectName(''), 'file');
});

test('تنظيف اليتيم يحذف غير المرتبط فقط', async () => {
  const referenced = new Set(['uploads/2026/12/used.pdf']);
  const deleted = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...keys) {
            return {
              all: async () => ({
                results: sql.includes('arb_exhibits')
                  ? keys.filter((key) => referenced.has(key)).map((file_key) => ({ file_key }))
                  : [],
              }),
            };
          },
        };
      },
    },
    FILES: { delete: async (key) => deleted.push(key) },
  };
  const removed = await deleteOrphanUploads(env, [
    'uploads/2026/12/used.pdf',
    'uploads/2026/12/orphan.pdf',
    'not-an-upload',
  ]);
  assert.deepEqual(deleted, ['uploads/2026/12/orphan.pdf']);
  assert.deepEqual(removed, ['uploads/2026/12/orphan.pdf']);
});

test('بصمة الدفعة تستقر عبر إعادة المحاولة وتتغير مع النطاق', () => {
  const files = [
    { name: 'a.pdf', size: 10, lastModified: 111 },
    { name: 'b.jpg', size: 20, lastModified: 222 },
  ];
  const one = uploadBatchId('/arb/cases/c1/exhibits', files);
  const two = uploadBatchId('/arb/cases/c1/exhibits', files.map((f) => ({ ...f })));
  assert.equal(one, two);
  assert.notEqual(one, uploadBatchId('/arb/cases/c2/exhibits', files));
  assert.equal(uploadFileKey(one, 1), `${one}:1`);
});
