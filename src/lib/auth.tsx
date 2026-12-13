import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, clearAccessTokens, isNetworkError, refreshAccessTokens } from './api';
import { clearDeviceToken, isNativeApp, isRememberLogin } from './connection';
import { clearOfflineCredential, getInviteProfile, verifyOfflineCredential } from './offline-auth';

export type Staff = {
  id: string;
  full_name: string;
  username: string;
  email?: string | null;
  role: string;
  title?: string | null;
  can_delete: number;
};

export type LicenseStatus = {
  licensed: boolean;
  hardware_id: string;
  office?: string | null;
  license_id?: string | null;
  issued_at?: string | null;
  expires_at?: string | null;
  perpetual?: boolean;
  days_left?: number | null;
  grace_days_left?: number | null;
  days_since_expiry?: number | null;
  state?: 'active' | 'grace' | 'read_only';
  read_only?: boolean;
  warning?: boolean;
  max_users?: number | null;
  active_users?: number | null;
  reason?: string | null;
  message?: string | null;
  detail?: string | null;
  license_hardware_id?: string | null;
  device_name?: string | null;
  trial?: boolean;
  trial_days_left?: number | null;
  trial_started_at?: string | null;
  trial_expired?: boolean;
  activation_required?: boolean;
  trial_limit?: number | null;
  free_cases_limit?: number | null;
  free_cases_used?: number | null;
  free_cases_left?: number | null;
  can_create_case?: boolean;
};

type Perms = { modules: string[]; canDelete: boolean; canEdit: boolean };
/** إعدادات المكتب المرسلة مع bootstrap — أهمها الصفة المهنية للأقسام والترويسة. */
export type OfficeSettings = {
  profession?: string;
  office_name?: string;
  notary_register?: string;
  notary_area?: string;
  [key: string]: any;
};

type Ctx = {
  user: Staff | null;
  perms: Perms | null;
  needsSetup: boolean;
  license: LicenseStatus | null;
  settings: OfficeSettings | null;
  loading: boolean;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  /** دخول محلي بكلمة المرور نفسها عند انقطاع الاتصال بخادم المكتب. */
  offlineLogin: (username: string, password: string) => Promise<void>;
};

/**
 * آخر جلسة ناجحة — تُستخدم لعرض التطبيق دون إنترنت بعد زيارة واحدة.
 * لا تمنح أي صلاحية: كل طلب API يبقى بحاجة لجلسة صالحة على الخادم،
 * وفك تشفير/تشفير حزم الجلسات يجري محليًا على الجهاز.
 */
const AUTH_CACHE_KEY = 'whb.auth.cache.v1';

type CachedAuth = { user: Staff; perms: Perms; license: LicenseStatus; at: string };

function readAuthCache(): CachedAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.user?.id || !Array.isArray(parsed?.perms?.modules)) return null;
    return parsed as CachedAuth;
  } catch {
    return null;
  }
}

function saveAuthCache(user: Staff, perms: Perms, license: LicenseStatus) {
  try {
    localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify({ user, perms, license, at: new Date().toISOString() }));
  } catch {
    /* التخزين المحلي قد يكون معطّلًا */
  }
}

function clearAuthCache() {
  try {
    localStorage.removeItem(AUTH_CACHE_KEY);
    // بيانات الجوال المحفوظة للعمل دون اتصال تحتوي أسماء موكلين وقضايا — تُمسح مع الخروج
    localStorage.removeItem('whb.mobile.cache.v1');
  } catch {
    /* ignore */
  }
}

const AuthContext = createContext<Ctx>({
  user: null,
  perms: null,
  needsSetup: false,
  license: null,
  settings: null,
  loading: true,
  logout: async () => {},
  refresh: async () => {},
  offlineLogin: async () => {
    throw new Error('الدخول دون إنترنت غير متاح');
  },
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Staff | null>(null);
  const [perms, setPerms] = useState<Perms | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [license, setLicense] = useState<LicenseStatus | null>(null);
  const [settings, setSettings] = useState<OfficeSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    // داخل التطبيق وقبل ربط الخادم لا يوجد أصل خادم أصلًا: لا نُطلق طلبات إلى
    // https://localhost/api ونترك شاشة الربط تُعرض فورًا بدل تعليق شاشة التحميل.
    let localStandalone = false;
    try {
      localStandalone = localStorage.getItem('whb.local.engine') === '1';
    } catch {
      /* تخزين محجوب */
    }
    /*
     * الجوال لا ينتظر الشبكة عند الإقلاع: مكتب مستقل يرد محليًا فورًا،
     * وعضو فريق يفتح من الجلسة المحفوظة (أو شاشة البداية) ثم يُحدَّث لاحقًا.
     * هذا يمنع شاشة تحميل طويلة عند غياب الإنترنت أو خادم المكتب.
     */
    if (isNativeApp() && !localStandalone) {
      const cached = (await isRememberLogin()) ? readAuthCache() : null;
      setUser(cached?.user || null);
      setPerms(cached?.perms || null);
      setLicense(cached?.license || null);
      setNeedsSetup(false);
      setLoading(false);
      return;
    }
    try {
      let lic: LicenseStatus | null = null;
      try {
        lic = await api.get('/license');
        setLicense(lic);
      } catch (e) {
        // انقطاع الشبكة يُعامل كالمعتاد (عرض نسخة محفوظة). أما خادم لا يوفّر
        // مسار الترخيص (نسخة مستضافة) فلا يجوز أن يمنع تسجيل الدخول.
        if (isNetworkError(e)) throw e;
        setLicense(null);
      }
      if (lic && !lic.licensed) {
        // لا تُطلب جلسة قبل التفعيل — شاشة التفعيل هي الأولى
        setNeedsSetup(false);
        setUser(null);
        setPerms(null);
        return;
      }
      const status = await api.get('/auth/status');
      setNeedsSetup(Boolean(status.needsSetup));
      if (status.user) {
        const boot = await api.get('/bootstrap');
        setUser(boot.user);
        setPerms(boot.perms);
        setSettings(boot.settings || null);
        if (lic) saveAuthCache(boot.user, boot.perms, lic);
        // جهّز رموز روابط الملفات والطباعة قبل عرض الصفحات التي تبنيها.
        await refreshAccessTokens();
      } else {
        setUser(null);
        setPerms(null);
        setSettings(null);
        clearAuthCache();
      }
    } catch (e) {
      // دون اتصال: يُعرض آخر مستخدم/صلاحيات محفوظة محليًا (قراءة فقط فعليًا)
      const remembered = !isNativeApp() || (await isRememberLogin());
      const cached = isNetworkError(e) && remembered ? readAuthCache() : null;
      if (cached) {
        setUser(cached.user);
        setPerms(cached.perms);
        setLicense(cached.license);
        setNeedsSetup(false);
      } else {
        setUser(null);
        setPerms(null);
        setLicense(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // جدّد رموز الروابط قبل انتهائها، وعند عودة التطبيق إلى الواجهة.
  useEffect(() => {
    if (!user) {
      clearAccessTokens();
      return;
    }
    void refreshAccessTokens();
    const timer = window.setInterval(() => void refreshAccessTokens(), 4 * 60 * 1000);
    const onFocus = () => void refreshAccessTokens();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshAccessTokens();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user]);

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    await clearDeviceToken();
    await clearOfflineCredential();
    clearAccessTokens();
    clearAuthCache();
    setUser(null);
    setPerms(null);
  }, []);

  /**
   * دخول ميداني دون إنترنت: يتحقق من مشتقة كلمة المرور المحفوظة من آخر
   * دخول ناجح، ثم يفتح آخر صلاحيات/بيانات مخزّنة. لا يمنح أي صلاحية جديدة.
   */
  const offlineLogin = useCallback(async (username: string, password: string) => {
    const ok = await verifyOfflineCredential(username, password);
    if (!ok) throw new Error('بيانات الدخول المحفوظة غير مطابقة — يلزم اتصال بالخادم أول مرة');
    const cached = readAuthCache();
    if (cached) {
      setUser(cached.user);
      setPerms(cached.perms);
      setLicense(cached.license);
      setNeedsSetup(false);
      return;
    }
    // أول دخول بعد رابط الدعوة: الدور والصلاحيات محفوظان من الدعوة نفسها.
    const invited = await getInviteProfile();
    if (!invited) throw new Error('لا توجد جلسة محفوظة على هذا الجهاز — افتح رابط دعوة المكتب أو سجّل الدخول مع اتصال');
    setUser({
      id: `invite:${invited.username}`,
      full_name: invited.name,
      username: invited.username,
      role: invited.role,
      can_delete: 0,
    });
    setPerms({ modules: invited.modules, canDelete: false, canEdit: true });
    setLicense({ licensed: true, hardware_id: '', office: invited.office });
    setNeedsSetup(false);
  }, []);

  return (
    <AuthContext.Provider value={{ user, perms, needsSetup, license, settings, loading, logout, refresh, offlineLogin }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
