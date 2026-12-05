/**
 * قفل التطبيق: لا تُخزَّن كلمة المرور، والخطأ يتكرر فيُقفل الإدخال مؤقتًا،
 * ورمز الاستعادة يعيّن كلمة مرور جديدة ويُبطل القديمة والبصمة القديمة،
 * وتعطيل القفل يتطلب كلمة المرور الحالية.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_LOCK_KEY,
  MAX_ATTEMPTS,
  disableAppLock,
  enableAppLock,
  isAppLockEnabled,
  readAppLock,
  resetAppLockWithRecovery,
  saveAppLockBiometric,
  validateAppLockPassword,
  verifyAppLockPassword,
  wipeAppLockAndLocalData,
} from '../src/lib/app-lock.ts';

class MemoryStorage {
  constructor(initial = {}) {
    this.map = new Map(Object.entries(initial));
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
}

const PASSWORD = 'قضية-آمنة-2026';

test('تفعيل القفل يحفظ بصمة فقط ويصدر رمز استعادة صالحًا', async () => {
  const storage = new MemoryStorage();
  const { config, recoveryCode } = await enableAppLock(PASSWORD, { storage, iterations: 1000 });

  assert.equal(isAppLockEnabled(storage), true);
  assert.match(recoveryCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.ok(config.password.hash.length > 20);
  assert.notEqual(config.password.hash, PASSWORD);
  const raw = storage.getItem(APP_LOCK_KEY);
  assert.doesNotMatch(raw, /قضية-آمنة-2026/);
  assert.doesNotMatch(raw, new RegExp(recoveryCode));
  assert.equal(readAppLock(storage)?.biometric, null);
  assert.equal(validateAppLockPassword('12345'), 'كلمة المرور يجب ألا تقل عن 6 أحرف');
  assert.equal((await verifyAppLockPassword(PASSWORD, { storage })).ok, true);
});

test('كلمة المرور الخاطئة تُقفل الإدخال بعد خمس محاولات ثم تُقبل الصحيحة بعد المهلة', async () => {
  const storage = new MemoryStorage();
  await enableAppLock(PASSWORD, { storage, iterations: 1000 });
  const now = 1_800_000_000_000;

  for (let i = 1; i < MAX_ATTEMPTS; i += 1) {
    const result = await verifyAppLockPassword('غلط', { storage, now });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'wrong');
    assert.equal(result.remaining, MAX_ATTEMPTS - i);
  }
  const locked = await verifyAppLockPassword('غلط', { storage, now });
  assert.equal(locked.ok, false);
  assert.equal(locked.reason, 'locked');
  assert.ok(locked.retry_after >= 30);

  const stillLocked = await verifyAppLockPassword(PASSWORD, { storage, now: now + 29_000 });
  assert.equal(stillLocked.ok, false);
  assert.equal(stillLocked.reason, 'locked');

  const after = await verifyAppLockPassword(PASSWORD, { storage, now: now + 31_000 });
  assert.equal(after.ok, true);
  assert.equal(readAppLock(storage)?.failed_attempts, 0);
});

test('رمز الاستعادة يعيّن كلمة مرور جديدة ويُبطل القديمة والبصمة السابقة', async () => {
  const storage = new MemoryStorage();
  const { recoveryCode } = await enableAppLock(PASSWORD, { storage, iterations: 1000 });
  saveAppLockBiometric(
    { kind: 'native', label: 'بصمة الإصبع', created_at: new Date().toISOString() },
    storage
  );
  assert.equal(readAppLock(storage)?.biometric?.kind, 'native');

  const wrong = await resetAppLockWithRecovery('AAAA-BBBB-CCCC', 'كلمة-جديدة-2026', {
    storage,
    iterations: 1000,
  });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.reason, 'wrong');

  const reset = await resetAppLockWithRecovery(recoveryCode, 'كلمة-جديدة-2026', {
    storage,
    iterations: 1000,
  });
  assert.equal(reset.ok, true);
  assert.match(reset.recoveryCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(reset.recoveryCode, recoveryCode);
  assert.equal(readAppLock(storage)?.biometric, null, 'يجب إبطال بصمة القفل القديمة');

  assert.equal((await verifyAppLockPassword(PASSWORD, { storage })).ok, false);
  assert.equal((await verifyAppLockPassword('كلمة-جديدة-2026', { storage })).ok, true);

  const usedAgain = await resetAppLockWithRecovery(recoveryCode, 'كلمة-ثالثة-2026', {
    storage,
    iterations: 1000,
  });
  assert.equal(usedAgain.ok, false, 'رمز الاستعادة المستهلك لا يعمل مرة ثانية');
});

test('تعطيل القفل يتطلب كلمة المرور الحالية، والمسح يزيل بيانات الجلسة المحلية', async () => {
  const storage = new MemoryStorage({
    'whb.auth.cache.v1': '{"user":{"id":"u1"}}',
    'whb.mobile.cache.v1': '{"data":{"hearings":[]}}',
    'whb.est.field.v1': '{"token":"est_secret"}',
  });
  await enableAppLock(PASSWORD, { storage, iterations: 1000 });

  const wrong = await disableAppLock('غلط', { storage, now: 1_800_000_000_000 });
  assert.equal(wrong.ok, false);
  assert.equal(isAppLockEnabled(storage), true);

  const off = await disableAppLock(PASSWORD, { storage, now: 1_800_000_000_000 });
  assert.equal(off.ok, true);
  assert.equal(isAppLockEnabled(storage), false);
  assert.equal(storage.getItem(APP_LOCK_KEY), null);

  await enableAppLock(PASSWORD, { storage, iterations: 1000 });
  await wipeAppLockAndLocalData(storage);
  assert.equal(isAppLockEnabled(storage), false);
  assert.equal(storage.getItem('whb.auth.cache.v1'), null);
  assert.equal(storage.getItem('whb.mobile.cache.v1'), null);
  assert.equal(storage.getItem('whb.est.field.v1'), null, 'رمز بوابة الميدان يُمسح أيضًا');
});
