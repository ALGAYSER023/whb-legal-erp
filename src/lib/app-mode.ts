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

/**
 * يكتب الوضع ومعه علم محرّك الجهاز. الجوال بلا خادم مكتب يعمل محليًا حتى
 * في «عضو فريق»، ليسجّل الدخول بحساب أنشأه المدير دون إنترنت؛ ويُلغى العلم
 * متى حُدّد خادم مكتب ليعمل الجهاز على بياناته.
 */
function rememberMode(mode: AppMode): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
    if (isNativeApp() && (mode === 'standalone' || !getServerUrl())) {
      localStorage.setItem(LOCAL_ENGINE_KEY, '1');
    } else {
      localStorage.removeItem(LOCAL_ENGINE_KEY);
    }
  } catch {
    /* تخزين الجهاز محجوب — يبقى الوضع لهذه الجلسة فقط */
  }
}

export const saveAppMode = (mode: AppMode): void => {
  rememberMode(mode);
  window.dispatchEvent(new CustomEvent('whb:app-mode', { detail: { mode } }));
};

/**
 * يثبّت وضع التشغيل قبل أول شاشة: يحترم الوضع المحفوظ (مثل «عضو فريق»)،
 * وإلا فالمكتب المستقل — فلا شاشة اختيار للوضع عند الإقلاع.
 */
export function ensureAppMode(): AppMode {
  const mode = readAppMode() || 'standalone';
  rememberMode(mode);
  return mode;
}

export const appModeLabel = (mode: AppMode | null): string =>
  mode === 'standalone' ? 'مكتب مستقل' : mode === 'team' ? 'عضو فريق' : 'لم يُحدَّد بعد';
