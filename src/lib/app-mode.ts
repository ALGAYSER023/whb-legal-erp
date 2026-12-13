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
/* اختيار صريح من المستخدم — بدونه الجوال محلي بالكامل ولا ينتظر شبكة مكتب */
const MODE_EXPLICIT_KEY = 'whb.app.mode.explicit';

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
    localStorage.setItem(MODE_EXPLICIT_KEY, '1');
    /*
     * محرّك الجهاز للتطبيق الأصلي. في «عضو فريق» بلا خادم يبقى المحرّك
     * المحلي فعّالًا ليسجّل الدخول بحساب أنشأه المدير ويعمل دون إنترنت؛
     * وإذا حُدّد خادم مكتب يُلغى ليعمل الجهاز على بيانات الخادم.
     */
    if (isNativeApp() && (mode === 'standalone' || !getServerUrl())) {
      localStorage.setItem(LOCAL_ENGINE_KEY, '1');
    } else {
      localStorage.removeItem(LOCAL_ENGINE_KEY);
    }
  } catch {
    /* تخزين الجهاز محجوب — يبقى الوضع لهذه الجلسة فقط */
  }
  window.dispatchEvent(new CustomEvent('whb:app-mode', { detail: { mode } }));
};

/**
 * الوضع الافتراضي: التطبيق الأصلي مكتب مستقل على الجهاز دائمًا، فلا يتطلب
 * شبكة مكتب ولا يبحث عن خادم. «عضو فريق» اختيار صريح من شاشة الوضع أو الدعوة.
 */
export const defaultAppMode = (): AppMode => 'standalone';

/**
 * يثبّت وضع التشغيل قبل أول شاشة: يحترم ما اختاره المستخدم سابقًا، وإلا
 * يعتمد الافتراضي — فلا تظهر شاشة اختيار للوضع عند الإقلاع.
 */
export function ensureAppMode(): AppMode {
  let explicit = false;
  try {
    explicit = localStorage.getItem(MODE_EXPLICIT_KEY) === '1';
  } catch {
    /* تخزين محجوب */
  }
  /*
   * الجوال الجديد بلا خادم ولا اختيار صريح = محلي بالكامل، فلا شبكة مكتب.
   * من كان عضو فريق سابقًا بعنوان محفوظ يبقى كما هو حتى لا يفقد حسابه؛
   * يستطيع التحويل إلى «مكتب مستقل» من شاشة الوضع.
   */
  let mode = readAppMode() || defaultAppMode();
  if (isNativeApp() && !explicit && !getServerUrl()) mode = 'standalone';
  try {
    localStorage.setItem(MODE_KEY, mode);
    if (isNativeApp() && (mode === 'standalone' || !getServerUrl())) {
      localStorage.setItem(LOCAL_ENGINE_KEY, '1');
    } else {
      localStorage.removeItem(LOCAL_ENGINE_KEY);
    }
  } catch {
    /* تخزين محجوب */
  }
  return mode;
}

export const appModeLabel = (mode: AppMode | null): string =>
  mode === 'standalone' ? 'مكتب مستقل' : mode === 'team' ? 'عضو فريق' : 'لم يُحدَّد بعد';
