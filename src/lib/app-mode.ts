/**
 * وضع تشغيل هذا الجهاز — يُحفظ محليًا ويُقرأ عند الإقلاع قبل أي شاشة.
 *
 *  - standalone: الجهاز يدير مكتبه (الدخول والبيانات على هذا الجهاز).
 *  - team: عضو فريق يعمل على بيانات خادم المكتب.
 *
 * «مكتب مستقل» على تطبيق الجوال يفعّل محرّك البيانات المحلي (المرحلة 2)،
 * أما على سطح المكتب فالخادم المحلي مدمج أصلًا ولا حاجة لتفعيله.
 */
import { getServerUrl, isNativeApp } from './connection';

export type AppMode = 'standalone' | 'team';

const MODE_KEY = 'whb.app.mode';
const LOCAL_ENGINE_KEY = 'whb.local.engine';

export const readAppMode = (): AppMode | null => {
  try {
    const value = localStorage.getItem(MODE_KEY);
    return value === 'standalone' || value === 'team' ? value : null;
  } catch {
    return null;
  }
};

export const saveAppMode = (mode: AppMode): void => {
  try {
    localStorage.setItem(MODE_KEY, mode);
    /*
     * محرّك الجهاز للتطبيق الأصلي وحده: سطح المكتب يخدمه خادمه المدمج،
     * والويب المستضاف يخدمه خادم المكتب. إزالته عند «عضو فريق» تمنع
     * أن يبقى محرّك محلي يعترض الطلبات بعد تبديل الوضع.
     */
    if (mode === 'standalone' && isNativeApp()) localStorage.setItem(LOCAL_ENGINE_KEY, '1');
    else localStorage.removeItem(LOCAL_ENGINE_KEY);
  } catch {
    /* تخزين الجهاز محجوب — يبقى الوضع لهذه الجلسة فقط */
  }
  window.dispatchEvent(new CustomEvent('whb:app-mode', { detail: { mode } }));
};

/**
 * الوضع الافتراضي: الجوال بلا خادم مكتب مسجّل = مكتب مستقل على الجهاز،
 * والجوال المرتبط بخادم (دعوة/عنوان) = عضو فريق، وسطح المكتب = مستقل.
 */
export const defaultAppMode = (): AppMode =>
  isNativeApp() && Boolean(getServerUrl()) ? 'team' : 'standalone';

/**
 * يثبّت وضع التشغيل قبل أول شاشة: يحترم ما اختاره المستخدم سابقًا، وإلا
 * يعتمد الافتراضي — فلا تظهر شاشة اختيار للوضع عند الإقلاع.
 */
export function ensureAppMode(): AppMode {
  const mode = readAppMode() || defaultAppMode();
  try {
    localStorage.setItem(MODE_KEY, mode);
    if (mode === 'standalone' && isNativeApp()) localStorage.setItem(LOCAL_ENGINE_KEY, '1');
    else localStorage.removeItem(LOCAL_ENGINE_KEY);
  } catch {
    /* تخزين محجوب */
  }
  return mode;
}

export const appModeLabel = (mode: AppMode | null): string =>
  mode === 'standalone' ? 'مكتب مستقل' : mode === 'team' ? 'عضو فريق' : 'لم يُحدَّد بعد';
