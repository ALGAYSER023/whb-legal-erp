/**
 * تخزين الأسرار داخل تطبيق أندرويد.
 *
 * على أندرويد تستخدم القيمة مفتاح AES داخل Android Keystore عبر إضافة
 * SecureStorage الأصلية، فلا تُكتب خامًا في Preferences أو localStorage.
 * على الويب (حيث لا يوجد Keystore) يبقى localStorage كبديل للتطوير فقط.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';

type SecureStoragePlugin = {
  get(options: { key: string }): Promise<{ value: string | null }>;
  set(options: { key: string; value: string }): Promise<{ ok: boolean }>;
  remove(options: { key: string }): Promise<{ ok: boolean }>;
};

const Plugin = registerPlugin<SecureStoragePlugin>('SecureStorage');

const isNative = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export async function secureGet(key: string): Promise<string | null> {
  if (isNative()) {
    try {
      const result = await Plugin.get({ key });
      return result?.value ?? null;
    } catch {
      return null;
    }
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * الكتابة على أندرويد تفشل بوضوح إن لم تتوفر الإضافة أو Keystore؛ لا نعود
 * إلى تخزين خام. على الويب نستخدم localStorage.
 */
export async function secureSet(key: string, value: string): Promise<void> {
  if (isNative()) {
    await Plugin.set({ key, value });
    return;
  }
  localStorage.setItem(key, value);
}

export async function secureRemove(key: string): Promise<void> {
  if (isNative()) {
    try {
      await Plugin.remove({ key });
    } catch {
      /* لا قيمة آمنة لحذفها */
    }
    return;
  }
  try {
    localStorage.removeItem(key);
  } catch {
    /* تخزين محجوب */
  }
}
