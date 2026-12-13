/**
 * تخزين الأسرار داخل تطبيق أندرويد.
 *
 * على أندرويد تستخدم القيمة مفتاح AES داخل Android Keystore عبر إضافة
 * SecureStorage الأصلية، فلا تُكتب خامًا في Preferences أو localStorage.
 * على الويب (حيث لا يوجد Keystore) يبقى localStorage كبديل للتطوير فقط.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { getDesktopBridge } from './desktop';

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

const isDesktop = (): boolean => {
  try {
    return Boolean(getDesktopBridge()?.secureStorage);
  } catch {
    return false;
  }
};

function desktopVault() {
  return getDesktopBridge()?.secureStorage;
}

export async function secureGet(key: string): Promise<string | null> {
  if (isNative()) {
    try {
      const result = await Plugin.get({ key });
      return result?.value ?? null;
    } catch {
      return null;
    }
  }
  if (isDesktop()) {
    try {
      const result = await desktopVault()!.get(key);
      if (result?.error) return null;
      if (result?.value != null) return result.value;
      // ترحيل من localStorage القديم (إن وُجد) إلى خزانة النظام.
      try {
        const legacy = localStorage.getItem(key);
        if (legacy) {
          await desktopVault()!.set(key, legacy);
          try {
            localStorage.removeItem(key);
          } catch {
            /* ignore */
          }
          return legacy;
        }
      } catch {
        /* ignore */
      }
      return null;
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
  if (isDesktop()) {
    const result = await desktopVault()!.set(key, value);
    if (result?.error) throw new Error(result.error);
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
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
  if (isDesktop()) {
    try {
      await desktopVault()!.remove(key);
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
