/**
 * التحقق دون إنترنت من كود التفعيل داخل تطبيق الأندرويد.
 * يقرأ كود الجهاز من إضافة Capacitor الأصلية (ANDROID_ID + اسم الجهاز)،
 * ويحفظ كود التفعيل في تخزين التطبيق. لا يلمس أي خادم.
 */
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { offlineLicenseStatus, normalizeHardwareId, isHardwareId } from '../../../shared/offline-license.js';

const DEVICE_KEY = 'whb.device.identity.v1';
const LICENSE_KEY = 'whb.local.license.key';
const TRIAL_KEY = 'whb.local.trial.started_at';
const FALLBACK_DEVICE_KEY = 'whb.local.device.id';

type DeviceInfo = { hardwareId: string; deviceName: string };

const DeviceIdentity = registerPlugin<{
  getInfo(): Promise<{ hardwareId?: string; deviceName?: string }>;
}>('DeviceIdentity');

function randomHardwareId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return normalizeHardwareId(hex);
}

async function storedValue(key: string): Promise<string> {
  try {
    return (await Preferences.get({ key })).value || '';
  } catch {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }
}

async function storeValue(key: string, value: string): Promise<void> {
  try {
    await Preferences.set({ key, value });
  } catch {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* تخزين الجهاز غير متاح */
    }
  }
}

let cached: DeviceInfo | null = null;

/** رقم جهاز ثابت: من أندرويد إن توفر، وإلا معرّف عشوائي محفوظ لا يتغيّر */
export async function deviceIdentity(): Promise<DeviceInfo> {
  if (cached) return cached;
  let hardwareId = '';
  let deviceName = '';
  if (Capacitor.isNativePlatform()) {
    try {
      const info = await DeviceIdentity.getInfo();
      hardwareId = String(info?.hardwareId || '');
      deviceName = String(info?.deviceName || '');
    } catch {
      /* إضافة أصلية غير متاحة — نكمل بالمعرّف المحفوظ */
    }
  }
  if (!isHardwareId(hardwareId)) {
    hardwareId = normalizeHardwareId(await storedValue(FALLBACK_DEVICE_KEY));
    if (!isHardwareId(hardwareId)) {
      hardwareId = randomHardwareId();
      await storeValue(FALLBACK_DEVICE_KEY, hardwareId);
    }
  }
  deviceName = deviceName || (Capacitor.getPlatform() === 'android' ? 'هاتف أندرويد' : 'جهاز');
  cached = { hardwareId: hardwareId.toUpperCase(), deviceName };
  await storeValue(DEVICE_KEY, JSON.stringify(cached));
  return cached;
}

async function trialStart(caseCount: number): Promise<string> {
  const existing = await storedValue(TRIAL_KEY);
  if (existing && Number.isFinite(Date.parse(existing))) return existing;
  /* ترقية جهاز فيه بيانات سابقة: لا نحجب عنه التطبيق؛ تبدأ التجربة من الآن. */
  if (caseCount > 0) {
    const migrated = new Date().toISOString();
    await storeValue(TRIAL_KEY, migrated);
    return migrated;
  }
  return '';
}

export async function localLicenseStatus(caseCount = 0) {
  const device = await deviceIdentity();
  const key = await storedValue(LICENSE_KEY);
  return offlineLicenseStatus({
    key,
    hardwareId: device.hardwareId,
    deviceName: device.deviceName,
    caseCount,
    trialStartedAt: await trialStart(caseCount),
  });
}

/** يبدأ العد التنازلي للتجربة مرة واحدة فقط؛ لا يعيد ضبطه عند إعادة الفتح. */
export async function startLocalTrial(caseCount = 0) {
  const existing = await storedValue(TRIAL_KEY);
  if (!existing || !Number.isFinite(Date.parse(existing))) {
    await storeValue(TRIAL_KEY, new Date().toISOString());
  }
  return localLicenseStatus(caseCount);
}

export async function activateLocalLicense(text: string, caseCount = 0) {
  const device = await deviceIdentity();
  const checked = await offlineLicenseStatus({
    key: text,
    hardwareId: device.hardwareId,
    deviceName: device.deviceName,
    caseCount,
    trialStartedAt: await trialStart(caseCount),
  });
  if (!checked.licensed) throw new Error(checked.message || 'تعذّر تفعيل التطبيق');
  await storeValue(LICENSE_KEY, String(text || '').trim());
  return checked;
}

/** هل يعمل محرّك الجهاز المحلي الآن؟ */
export function standaloneModeEnabled(): boolean {
  try {
    return localStorage.getItem('whb.local.engine') === '1';
  } catch {
    return false;
  }
}
