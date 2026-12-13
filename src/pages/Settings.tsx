import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { api, apiCredentials, apiUrl, authHeaders, fileUrl, uiLocale } from '../lib/api';
import { LETTERHEAD_TEMPLATES, LETTERHEAD_FONTS, letterheadDocumentHtml } from '../../shared/letterhead-theme.js';
import { PROFESSIONS, professionInfo } from '../../shared/professions.js';
import { useAuth } from '../lib/auth';
import { useI18n } from '../lib/i18n';
import StaffManager from '../components/StaffManager';
import LanguageSwitch from '../components/LanguageSwitch';
import CloudBackups from '../components/CloudBackups';
import CloudSyncCard from '../components/CloudSyncCard';
import KeyRecoveryPanel from '../components/KeyRecoveryPanel';
import { ROLE_LABELS } from '../../shared/modules.js';
import BrandLogo, { SupportContact } from '../components/BrandLogo';
import OfficeLinks from '../components/OfficeLinks';
import AppModeCard from '../components/AppModeCard';
import AppLockSettings from '../components/AppLockSettings';
import LicenseActivationCard from '../components/LicenseActivationCard';
import DesktopDriveBackup from '../components/DesktopDriveBackup';
import DesktopDriveFolder from '../components/DesktopDriveFolder';
import StorageSettings from '../components/StorageSettings';
import { isElectronDesktop } from '../lib/desktop';
import { isNativeApp } from '../lib/connection';
import { BRAND } from '../../shared/brand.js';

const SETTINGS_TABS = ['office', 'staff', 'storage', 'security', 'reminders', 'remote', 'db', 'about'] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];

export default function Settings() {
  const { user, refresh } = useAuth();
  const { t } = useI18n();
  const isAdmin = user?.role === 'admin';
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') as SettingsTab | null;
  const [settings, setSettings] = useState<any>({});
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [schema, setSchema] = useState<any>(null);
  const [tab, setTab] = useState<SettingsTab>(
    requestedTab && SETTINGS_TABS.includes(requestedTab) ? requestedTab : 'office'
  );

  useEffect(() => {
    if (requestedTab && SETTINGS_TABS.includes(requestedTab)) setTab(requestedTab);
  }, [requestedTab]);
  const [smsToken, setSmsToken] = useState('');
  const [remote, setRemote] = useState<any>(null);
  const [remoteMode, setRemoteMode] = useState<'cloudflared' | 'tailscale'>('cloudflared');
  const [remoteMsg, setRemoteMsg] = useState('');
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [backupMsg, setBackupMsg] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [safetyKey, setSafetyKey] = useState('');
  const [serverInfo, setServerInfo] = useState<any>(null);
  const [zipMsg, setZipMsg] = useState('');
  const [zipBusy, setZipBusy] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [licenseInfo, setLicenseInfo] = useState<any>(null);
  const [licenseKey, setLicenseKey] = useState('');
  const [licenseMsg, setLicenseMsg] = useState('');
  const [transferMsg, setTransferMsg] = useState('');
  const [transferCert, setTransferCert] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [resetUser, setResetUser] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetMsg, setResetMsg] = useState('');
  const [inviteStaff, setInviteStaff] = useState<any[]>([]);
  const [inviteId, setInviteId] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteMsg, setInviteMsg] = useState('');
  const [inviteText, setInviteText] = useState('');
  const [inviteQr, setInviteQr] = useState('');

  useEffect(() => {
    api
      .get('/bootstrap')
      .then((b) => setSettings(b.settings || {}))
      .catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    api
      .get('/server/info')
      .then(setServerInfo)
      .catch(() => setServerInfo(null));
    api
      .get('/license')
      .then(setLicenseInfo)
      .catch(() => setLicenseInfo(null));
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin || tab !== 'remote') return;
    api
      .get('/admin/remote-access')
      .then(setRemote)
      .catch((e) => setRemoteMsg(e.message));
    api
      .get('/staff')
      .then((res) =>
        setInviteStaff(
          (res.items || []).filter(
            (u: any) => Number(u.active) !== 0 && (u.role === 'lawyer' || u.role === 'trainee')
          )
        )
      )
      .catch(() => setInviteStaff([]));
  }, [isAdmin, tab]);

  /** عنوان الاستضافة الذي سيُرسل للمحامي: نفق خارجي إن وجد، وإلا عنوان الشبكة المحلية. */
  const inviteBase =
    remote?.running?.mobile_url || serverInfo?.mobile_urls?.[0] || remote?.server?.mobile_urls?.[0] || '';

  useEffect(() => {
    let alive = true;
    if (!inviteBase) {
      setInviteQr('');
      return;
    }
    QRCode.toDataURL(inviteBase, {
      width: 260,
      margin: 1,
      color: { dark: '#0f3b33', light: '#ffffff' },
    })
      .then((url) => alive && setInviteQr(url))
      .catch(() => alive && setInviteQr(''));
    return () => {
      alive = false;
    };
  }, [inviteBase]);

  const shareInvite = async () => {
    const target = inviteStaff.find((u) => u.id === inviteId);
    if (!target) {
      setInviteMsg('اختر المحامي أولًا.');
      return;
    }
    if (!inviteBase) {
      setInviteMsg('لا يوجد عنوان استضافة جاهز — شغّل النفق أو تحقق من اتصال الشبكة المحلية.');
      return;
    }
    setInviteBusy(true);
    setInviteMsg('');
    try {
      const res = await api.post(`/staff/${target.id}/invite`, {
        server: inviteBase,
        tunnel: remote?.running?.url || '',
        office: serverInfo?.office || '',
      });
      const text = String(res?.message || '');
      if (!text) throw new Error('لم يُرجع الخادم رسالة الدعوة');
      setInviteText(text);
      let shared = false;
      if (navigator.share) {
        try {
          await navigator.share({ title: `دعوة الدخول إلى ${BRAND.full}`, text });
          shared = true;
        } catch (e: any) {
          if (e?.name === 'AbortError') {
            setInviteMsg('أُلغيت المشاركة. رمز الدعوة ظاهر أدناه ويمكنك نسخه وإرساله يدويًا.');
            setInviteBusy(false);
            return;
          }
        }
      }
      let copied = false;
      if (!shared && navigator.clipboard) {
        try {
          await navigator.clipboard.writeText(text);
          copied = true;
        } catch {
          /* المتصفح قد يمنع الحافظة — نُبقي الرسالة ظاهرة للنسخ اليدوي */
        }
      }
      setInviteMsg(
        shared || copied
          ? 'أُرسلت دعوة برمز لمرة واحدة. يضع المحامي كلمة مروره عند فتح الرابط، والرمز ينتهي بعد وقت قصير.'
          : 'تعذّرت المشاركة التلقائية. انسخ رسالة الدعوة الظاهرة أدناه وأرسلها للمحامي.'
      );
    } catch (e: any) {
      setInviteMsg(e?.message || 'تعذّر تجهيز الدعوة.');
    } finally {
      setInviteBusy(false);
    }
  };

  const loadRemote = async () => {
    try {
      setRemote(await api.get('/admin/remote-access'));
    } catch (e: any) {
      setRemoteMsg(e.message);
    }
  };

  const startRemote = async () => {
    if (
      !window.confirm(
        'سيُنشأ رابط خارجي مؤقت يصل إلى نظام المكتب من الإنترنت، محميًا بتسجيل الدخول فقط. أوقفه فور انتهاء الجلسات. هل تريد المتابعة؟'
      )
    )
      return;
    setRemoteBusy(true);
    setRemoteMsg('جارٍ تشغيل النفق الآمن… قد يستغرق حتى 30 ثانية.');
    try {
      const res = await api.post('/admin/remote-access/start', { mode: remoteMode });
      setRemote(res);
      setRemoteMsg('✔ النفق يعمل — شارك رمز QR أو الرابط مع المحامين.');
    } catch (e: any) {
      setRemoteMsg(e.message);
      loadRemote();
    } finally {
      setRemoteBusy(false);
    }
  };

  const stopRemote = async () => {
    setRemoteBusy(true);
    setRemoteMsg('جارٍ إيقاف النفق…');
    try {
      const res = await api.post('/admin/remote-access/stop');
      setRemote(res);
      setRemoteMsg('تم إيقاف النفق — لم يعد النظام متاحًا من خارج المكتب.');
    } catch (e: any) {
      setRemoteMsg(e.message);
    } finally {
      setRemoteBusy(false);
    }
  };

  const renewLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setLicenseMsg('');
    try {
      const res = await api.post('/license/activate', { key: licenseKey });
      setLicenseInfo(res.license);
      setLicenseKey('');
      setLicenseMsg('✔ تم تفعيل المفتاح بنجاح');
    } catch (e: any) {
      setLicenseMsg(e.message || 'تعذر تفعيل المفتاح');
    }
  };

  const transferLicense = async () => {
    if (
      !window.confirm(
        'سيتم إلغاء ربط هذا الجهاز بالترخيص وتوليد شهادة إخلاء موقّعة لنقل الاشتراك إلى جهاز جديد. سيتوقف هذا الجهاز عن العمل حتى تفعّله بمفتاح جديد. هل تريد المتابعة؟'
      )
    ) {
      return;
    }
    setTransferBusy(true);
    setTransferMsg('جارٍ توليد شهادة الإخلاء…');
    setTransferCert('');
    try {
      const res = await api.post('/license/transfer', { confirm: true, reason: 'نقل إلى جهاز جديد' });
      setTransferCert(res.certificate || '');
      setLicenseInfo(res.license);
      setTransferMsg('✔ تم إلغاء ربط هذا الجهاز. أرسل شهادة الإخلاء إلى مزوّد النظام مع رقم الجهاز الجديد.');
    } catch (e: any) {
      setTransferMsg(e.message || 'تعذر نقل الترخيص');
    } finally {
      setTransferBusy(false);
    }
  };

  const downloadTransferCert = () => {
    if (!transferCert) return;
    const blob = new Blob([transferCert], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `whb-license-transfer-${(licenseInfo?.hardware_id || 'device').replace(/[^A-Za-z0-9-]/g, '')}.cert`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadZip = async () => {
    if (backupPassphrase && backupPassphrase.length < 8) {
      setZipMsg('كلمة سر النسخة يجب أن تكون 8 أحرف على الأقل');
      return;
    }
    setZipBusy(true);
    setZipMsg('جارٍ تجهيز النسخة المشفّرة…');
    try {
      const res = await fetch(apiUrl('/admin/backup/zip'), {
        credentials: apiCredentials(),
        headers: {
          ...authHeaders(),
          ...(backupPassphrase ? { 'X-Backup-Passphrase': backupPassphrase } : {}),
        },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'تعذر تجهيز النسخة');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `whb-legal-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setZipMsg('تم تنزيل نسخة مشفّرة AES-256. احفظ كلمة السر في مكان آمن — بدونها لا يمكن فتح النسخة.');
    } catch (e: any) {
      setZipMsg(e.message);
    } finally {
      setZipBusy(false);
    }
  };

  const restoreZip = async (file: File | null) => {
    if (!file) return;
    if (
      !window.confirm(
        'سيتم استبدال قاعدة البيانات ومجلد الملفات بالكامل بمنتك هذه النسخة. تُحفظ نسخة أمان تلقائية قبل الاستبدال. هل أنت متأكد؟'
      )
    )
      return;
    setZipBusy(true);
    setZipMsg('جارٍ رفع النسخة وفحصها واستعادتها… قد يستغرق هذا دقائق.');
    try {
      const res = await fetch(apiUrl('/admin/restore/zip?confirm=replace-local-data'), {
        method: 'POST',
        credentials: apiCredentials(),
        headers: {
          'Content-Type': 'application/zip',
          ...authHeaders(),
          ...(backupPassphrase ? { 'X-Backup-Passphrase': backupPassphrase } : {}),
        },
        body: file,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'فشلت الاستعادة');
      setZipMsg(`تمت الاستعادة بنجاح. ${data.note || ''}`);
      setZipBusy(false);
      if (data.key_recovery_required) {
        /* لا نعيد التحميل حتى يستورد المدير المفتاح في اللوحة أدناه ويفحص العينة. */
        return;
      }
      setTimeout(() => window.location.reload(), 1800);
    } catch (e: any) {
      setZipMsg(e.message);
      setZipBusy(false);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved('');
    setError('');
    try {
      const res = await api.patch('/settings', settings);
      if (res.settings) setSettings(res.settings);
      await refresh();
      setSaved('تم حفظ بيانات المكتب — حُدّثت الأقسام والترويسة وفق الصفة المهنية.');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const uploadLogo = async (file?: File | null) => {
    if (!file) return;
    setSaved('');
    setError('');
    try {
      const uploaded = await api.upload(file);
      setSettings((s: any) => ({ ...s, logo_key: uploaded.key }));
      setSaved('رُفع الشعار — اضغط «حفظ التغييرات» لتثبيته في الترويسة.');
    } catch (e: any) {
      setError(e.message);
    }
  };

  const saveReminderSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaved('');
    setError('');
    try {
      const res = await api.patch('/settings', {
        reminder_days: Number(settings.reminder_days) === 4 ? 4 : 3,
        reminder_template: settings.reminder_template ?? '',
        sms_enabled: Boolean(settings.sms_enabled),
        sms_url: String(settings.sms_url || '').trim(),
        auto_client_reminder: Boolean(settings.auto_client_reminder),
        ...(smsToken.trim() ? { sms_token: smsToken.trim() } : {}),
      });
      if (res.settings) setSettings(res.settings);
      setSmsToken('');
      setSaved('حُفظت إعدادات التنبيهات المسبقة.');
    } catch (err: any) {
      setError(err.message);
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg('');
    try {
      await api.post('/auth/password', { current_password: currentPassword, password });
      setCurrentPassword('');
      setPassword('');
      setPwMsg('تم تغيير كلمة المرور وتسجيل الخروج من الجلسات الأخرى.');
      await refresh();
    } catch (e: any) {
      setPwMsg(e.message);
    }
  };

  const loadSchema = async () => {
    try {
      setSchema(await api.get('/admin/schema'));
    } catch (e: any) {
      setError(e.message);
    }
  };

  const downloadBackup = async () => {
    setBackupMsg('جارٍ تجهيز النسخة الاحتياطية الكاملة…');
    try {
      const res = await fetch(apiUrl('/admin/backup'), {
        credentials: apiCredentials(),
        headers: authHeaders(),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || 'فشل إنشاء النسخة الاحتياطية');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `whb-backup-${new Date().toISOString().slice(0, 10)}.ndjson`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupMsg('تم تنزيل نسخة كاملة من قاعدة البيانات.');
    } catch (e: any) {
      setBackupMsg(e.message);
    }
  };

  const PART_SIZE = 8 * 1024 * 1024;

  const restoreBackup = async (file: File | null) => {
    if (!file) return;
    if (
      !window.confirm(
        'سيتم استبدال بيانات قاعدة البيانات بالنسخة المختارة. تُنشأ نسخة أمان تلقائية في المخزن قبل البدء، ويُتراجع إليها تلقائيًا إن فشلت الاستعادة. هل أنت متأكد؟'
      )
    )
      return;

    setRestoring(true);
    setBackupMsg('إنشاء جلسة استعادة…');
    let session = '';
    let parts = 0;
    try {
      const begin = await api.post('/admin/restore/begin');
      session = begin.session_id;
      parts = Math.max(1, Math.ceil(file.size / PART_SIZE));
      for (let i = 0; i < parts; i++) {
        setBackupMsg(`رفع الجزء ${i + 1} من ${parts}… (${Math.round(file.size / 1024 / 1024)} م.ب)`);
        const part = file.slice(i * PART_SIZE, Math.min(file.size, (i + 1) * PART_SIZE));
        const res = await fetch(
          apiUrl(`/admin/restore/part?session=${encodeURIComponent(session)}&index=${i}`),
          { method: 'PUT', credentials: apiCredentials(), headers: authHeaders(), body: part }
        );
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || `فشل رفع الجزء ${i + 1}`);
        }
      }
      setBackupMsg('التحقق من النسخة، إنشاء نسخة الأمان، ثم الاستعادة…');
      const res = await fetch(apiUrl('/admin/restore/commit'), {
        method: 'POST',
        credentials: apiCredentials(),
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ session_id: session, parts }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const key = data?.safety_key ? ` — نسخة الأمان: ${data.safety_key}` : '';
        throw new Error(`${data?.error || 'فشلت الاستعادة'}${key}`);
      }
      setBackupMsg(
        `تمت الاستعادة (${data.rows || 0} صفًا). نسخة الأمان: ${data.safety_key || '—'}` +
          (data.reauth_required ? ' — سجّل الدخول من جديد ببيانات مدير النسخة.' : '')
      );
      await refresh();
    } catch (e: any) {
      if (session) {
        fetch(apiUrl('/admin/restore/cancel'), {
          method: 'POST',
          credentials: apiCredentials(),
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ session_id: session, parts }),
        }).catch(() => {});
      }
      setBackupMsg(e.message);
    } finally {
      setRestoring(false);
    }
  };

  const lhOffice = {
    name: settings.office_name,
    nameEn: settings.name_en,
    specialties: settings.specialties,
    manager: settings.manager_name,
    managerTitle: settings.manager_title,
    license: settings.license_no,
    profession: settings.profession,
    notaryRegister: settings.notary_register,
    notaryArea: settings.notary_area,
    address: settings.address,
    phone: settings.phone,
    mobile: settings.mobile,
    whatsapp: settings.whatsapp,
    email: settings.email,
    website: settings.website,
    template: settings.template,
    mark: settings.mark,
    logo: settings.logo_key ? fileUrl(settings.logo_key) : '',
    paperMode: settings.paper_mode,
    paperMarginMm: settings.paper_margin_mm,
  };
  const letterheadPreview = letterheadDocumentHtml({
    office: lhOffice,
    title: 'معاينة الأكليشة',
    font: settings.font,
    hideActions: true,
    reference: 'CASE-2026/001',
    bodyHtml: `<p class="court-line">(( لدى محكمة ............... ))</p>
      <p class="subject-line">الموضوع / ...............</p>
      <p>هكذا يخرج متن العريضة على ورق المكتب: حروف عربية متصلة، وضبط كامل للفقرات، وإطار مزدوج، وترويسة وتذييل وترقيم صفحات تلقائي.</p>
      <p class="section-head">أولاً / الوقائع :-</p>
      <p>معاينة حية تتغيّر فور تعديل أي بيان من بيانات المكتب أعلى الصفحة.</p>`,
  });

  const field = (key: string, label: string, type = 'text') => (
    <label>
      {label}
      <input type={type} value={settings[key] ?? ''} onChange={(e) => setSettings({ ...settings, [key]: e.target.value })} />
    </label>
  );

  return (
    <div className="stack">
      <section className="page-intro">
        <h2>الإعدادات</h2>
        <p className="muted">بيانات المكتب، الفريق والصلاحيات، والأمان.</p>
      </section>

      <div className="tabs">
        {[
          ['office', 'بيانات المكتب'],
          ['staff', 'الفريق والصلاحيات'],
          ['storage', 'التخزين والنسخ'],
          ['security', 'الأمان'],
          ...(isAdmin ? [['reminders', 'التنبيهات المسبقة'] as [string, string]] : []),
          ...(isAdmin ? [['remote', 'الشبكة والوصول عن بُعد'] as [string, string]] : []),
          ...(isAdmin ? [['db', 'قاعدة البيانات'] as [string, string]] : []),
          ['about', 'حول النظام'] as [string, string],
        ].map(([key, label]) => (
          <button key={key} className={`tab${tab === key ? ' active' : ''}`} onClick={() => setTab(key as any)}>
            {label}
          </button>
        ))}
      </div>

      {error && <div className="alert">{error}</div>}

      {tab === 'office' && (
        <form className="card" onSubmit={saveSettings}>
          <h3>بيانات المكتب والترويسة</h3>
          <div className="form-grid">
            <label className="span-2">
              الصفة المهنية للمكتب (تتحكم في الأقسام الظاهرة في القائمة والترويسة)
              <select
                value={settings.profession || 'lawyer'}
                onChange={(e) => setSettings({ ...settings, profession: e.target.value })}
              >
                {PROFESSIONS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <span className="muted small">{professionInfo(settings.profession).description}</span>
            </label>
            {['notary', 'mixed'].includes(settings.profession || '') && (
              <>
                {field('notary_register', 'رقم القيد / الترخيص لدى الأمين الشرعي')}
                {field('notary_area', 'المنطقة / العزلة')}
              </>
            )}
            {field('office_name', 'اسم المكتب')}
            {field('department', 'القسم')}
            {field('phone', 'الهاتف')}
            {field('mobile', 'الجوال')}
            {field('email', 'البريد')}
            <div className="span-2 office-links-heading">
              <strong>الموقع ومنصات التواصل</strong>
              <span className="muted small">اختياري — تظهر كروابط سريعة في النظام والجوال، ويُضاف الموقع إلى الترويسة.</span>
            </div>
            {field('website', 'موقع المكتب')}
            {field('facebook', 'فيسبوك')}
            {field('instagram', 'إنستغرام')}
            {field('twitter', 'X / تويتر')}
            {field('linkedin', 'لينكدإن')}
            {field('youtube', 'يوتيوب')}
            {field('tiktok', 'تيك توك')}
            {field('whatsapp', 'واتساب (رقم دولي)')}
            <label className="span-2">
              العنوان
              <input value={settings.address ?? ''} onChange={(e) => setSettings({ ...settings, address: e.target.value })} />
            </label>
            <label className="span-2">
              شعار المكتب (يظهر في ترويسة العرائض والمذكرات والسندات المطبوعة)
              <div className="logo-row">
                {settings.logo_key ? (
                  <img className="office-logo-preview" src={fileUrl(settings.logo_key)} alt="شعار المكتب" />
                ) : (
                  <span className="muted small">لا يوجد شعار بعد</span>
                )}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => uploadLogo(e.target.files?.[0])}
                />
                {settings.logo_key && (
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => setSettings({ ...settings, logo_key: '' })}
                  >
                    إزالة الشعار
                  </button>
                )}
              </div>
              <span className="muted small">PNG أو JPG أو WebP — مربّع يفضّل، وأقصى حجم للترويسة ٤٠٠ كيلوبايت.</span>
            </label>
            <label className="span-2">
              نص الترويسة (تذييل المحاضر)
              <textarea
                rows={3}
                value={settings.letterhead ?? ''}
                onChange={(e) => setSettings({ ...settings, letterhead: e.target.value })}
              />
            </label>
          </div>
          <div className="office-links-preview">
            <div className="muted small">روابط المكتب كما ستظهر في الشريط الجانبي وتطبيق الجوال:</div>
            <OfficeLinks settings={settings} />
          </div>
          {saved && <div className="ok">{saved}</div>}
          <footer className="modal-foot">
            <button className="btn success">حفظ التغييرات</button>
          </footer>
        </form>
      )}

      {tab === 'office' && (
        <div className="card">
          <h3>إعدادات الأكليشة والهوية البصرية للمطبوعات</h3>
          <p className="muted small">
            تُولَّد الأكليشة تلقائيًا من هذه البيانات وتُطبَّق على العرائض والمذكرات والدعاوى والعقود والمحاضر
            والأحكام والتقارير — بلا أي بيانات ثابتة لمكتب بعينه.
          </p>
          <form onSubmit={saveSettings}>
            <div className="form-grid">
              <label className="span-2">
                الصفة المهنية (تغييرها يغيّر الأقسام وصيغة الترويسة)
                <select
                  value={settings.profession || 'lawyer'}
                  onChange={(e) => setSettings({ ...settings, profession: e.target.value })}
                >
                  {PROFESSIONS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              {field('name_en', 'اسم المكتب بالإنجليزية')}
              {field('specialties', 'التخصصات (تحت الاسم العربي)')}
              {field('manager_name', 'اسم المحامي / الأمين الشرعي / المحكّم')}
              {field('manager_title', 'الصفة (مثال: المحامي والمستشار القانوني)')}
              {field('license_no', 'رقم القيد / الترخيص')}
              {['notary', 'mixed'].includes(settings.profession || '') && field('notary_register', 'رقم القيد/الترخيص لدى الأمين الشرعي')}
              {['notary', 'mixed'].includes(settings.profession || '') && field('notary_area', 'المنطقة / العزلة')}
              <label>
                قالب الأكليشة
                <select
                  value={settings.template || 'royal'}
                  onChange={(e) => setSettings({ ...settings, template: e.target.value })}
                >
                  {LETTERHEAD_TEMPLATES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} — {t.hint}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                الشعار في المنتصف
                <select
                  value={settings.mark || 'scales'}
                  onChange={(e) => setSettings({ ...settings, mark: e.target.value })}
                >
                  <option value="both">شعار العدالة + شعار المكتب</option>
                  <option value="scales">شعار العدالة الافتراضي (الميزان والسيف)</option>
                  <option value="logo">شعار المكتب فقط</option>
                </select>
              </label>
              <label>
                خط المستند الافتراضي
                <select value={settings.font || ''} onChange={(e) => setSettings({ ...settings, font: e.target.value })}>
                  <option value="">افتراضي القالب</option>
                  {LETTERHEAD_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                رقم الواتساب (يظهر في التذييل)
                <input
                  value={settings.whatsapp ?? ''}
                  onChange={(e) => setSettings({ ...settings, whatsapp: e.target.value })}
                />
              </label>
              <label>
                ورق الطباعة
                <select
                  value={settings.paper_mode || 'letterhead'}
                  onChange={(e) => setSettings({ ...settings, paper_mode: e.target.value })}
                >
                  <option value="letterhead">ورق أبيض — تُطبع الترويسة كاملة</option>
                  <option value="preprinted">ورق مكتب مطبوع مسبقًا — إخفاء الترويسة</option>
                </select>
                <span className="muted small">
                  في وضع الورق المطبوع مسبقًا تُترك مسافة علوية فارغة بدل طباعة الترويسة.
                </span>
              </label>
              <label>
                المسافة العلوية (ملم)
                <input
                  type="number"
                  min={0}
                  max={80}
                  step={1}
                  disabled={(settings.paper_mode || 'letterhead') !== 'preprinted'}
                  value={settings.paper_margin_mm ?? 40}
                  onChange={(e) => setSettings({ ...settings, paper_margin_mm: e.target.value })}
                />
                <span className="muted small">من 0 إلى 80 ملم — تُطبق عند الطباعة على الورق الجاهز فقط.</span>
              </label>
            </div>
            <div className="letterhead-preview">
              <div className="muted small">معاينة حية كما ستُطبع (A4):</div>
              <iframe title="معاينة الأكليشة" className="letterhead-preview-frame" srcDoc={letterheadPreview} />
            </div>
            {saved && <div className="ok">{saved}</div>}
            <footer className="modal-foot">
              <button className="btn success">حفظ الأكليشة</button>
            </footer>
          </form>
        </div>
      )}

      {tab === 'storage' && <StorageSettings />}

      {tab === 'staff' && (
        <div className="stack">
          {isAdmin ? (
            <StaffManager />
          ) : (
            <div className="card">
              <p className="muted">إدارة الفريق متاحة لمدير المكتب فقط.</p>
            </div>
          )}
          {isAdmin && (
            <div className="card">
              <header className="module-head">
                <h3>رمز استعادة كلمة المرور</h3>
              </header>
              <p className="muted small">
                يُسلَّم الرمز للعضو شفهيًا أو برسالة داخلية، ويُعرض مرة واحدة فقط. صلاحيته ٣٠ دقيقة، ويكفي لإعادة
                تعيين كلمة المرور من صفحة الدخول دون بريد.
              </p>
              <label>
                اسم الدخول للعضو
                <input
                  value={resetUser}
                  onChange={(e) => setResetUser(e.target.value)}
                  placeholder="مثال: lawyer1"
                  autoComplete="off"
                />
              </label>
              <footer className="modal-foot wrap">
                <button
                  type="button"
                  className="btn primary"
                  disabled={resetBusy || resetUser.trim().length < 3}
                  onClick={async () => {
                    setResetBusy(true);
                    setResetMsg('');
                    setResetCode('');
                    try {
                      const staffList = await api.get('/staff');
                      const target = (staffList.items || []).find(
                        (u: any) => String(u.username).toLowerCase() === resetUser.trim().toLowerCase()
                      );
                      if (!target) throw new Error('لا يوجد عضو بهذا اسم الدخول');
                      const res = await api.post(`/staff/${target.id}/reset-code`, {});
                      setResetCode(res.code);
                    } catch (e: any) {
                      setResetMsg(e.message || 'تعذّر إصدار الرمز');
                    } finally {
                      setResetBusy(false);
                    }
                  }}
                >
                  {resetBusy ? 'جارٍ الإصدار…' : 'إصدار رمز استعادة'}
                </button>
                {resetCode && (
                  <button type="button" className="btn ghost" onClick={() => setResetCode('')}>
                    إخفاء الرمز
                  </button>
                )}
              </footer>
              {resetCode && (
                <div className="ok">
                  الرمز (يُعرض مرة واحدة): <strong dir="ltr">{resetCode}</strong>
                </div>
              )}
              {resetMsg && <div className="alert">{resetMsg}</div>}
            </div>
          )}
          <div className="card">
            <h3>الأدوار الحالية</h3>
            <ul className="list">
              {Object.entries(ROLE_LABELS).map(([k, v]) => (
                <li key={k}>
                  <strong>{v as string}</strong>
                  <span className="muted">{k}</span>
                </li>
              ))}
            </ul>
            <p className="muted small">
              صلاحية الحذف منفصلة عن التعديل: تُمنح لكل عضو على حدة من حقل «صلاحية الحذف».
            </p>
          </div>
        </div>
      )}

      {tab === 'security' && (
        <>
        <form className="card" onSubmit={changePassword}>
          <h3>تغيير كلمة المرور</h3>
          <div className="form-grid">
            <label>
              كلمة المرور الحالية
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </label>
            <label>
              كلمة المرور الجديدة
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
          </div>
          {pwMsg && <div className="ok">{pwMsg}</div>}
          <footer className="modal-foot">
            <button className="btn primary">تحديث كلمة المرور</button>
          </footer>
        </form>
        <AppLockSettings />
        </>
      )}

      {tab === 'reminders' && isAdmin && (
        <form className="card" onSubmit={saveReminderSettings}>
          <header className="module-head">
            <h3>التنبيهات المسبقة قبل الجلسات</h3>
            <span className="pill">المدير والمحامي والموكل</span>
          </header>
          <p className="muted">
            يُنشئ الخادم المحلي تنبيهًا تلقائيًا لمدير المكتب والمحامي المكلف قبل الجلسة بعدد الأيام المحدد، ويعرضه في
            &#171;حقيبة الجلسة&#187; داخل شاشة الجلسات. ويبقى زر تذكير الموكل عبر واتساب متاحًا للسكرتير والمدير في كل وقت.
          </p>
          <div className="form-grid">
            <label>
              أيام التنبيه قبل الجلسة
              <select
                value={String(Number(settings.reminder_days) === 4 ? 4 : 3)}
                onChange={(e) => setSettings({ ...settings, reminder_days: Number(e.target.value) })}
              >
                <option value="3">3 أيام قبل الجلسة</option>
                <option value="4">4 أيام قبل الجلسة</option>
              </select>
            </label>
            <label>
              استخدام بوابة SMS / Webhook
              <select
                value={settings.sms_enabled ? '1' : '0'}
                onChange={(e) => setSettings({ ...settings, sms_enabled: e.target.value === '1' })}
              >
                <option value="0">معطّلة (واتساب يدوي فقط)</option>
                <option value="1">مفعّلة</option>
              </select>
            </label>
            <label>
              تذكير الموكل الآلي عند التنبيه
              <select
                value={settings.auto_client_reminder ? '1' : '0'}
                onChange={(e) => setSettings({ ...settings, auto_client_reminder: e.target.value === '1' })}
              >
                <option value="0">لا — يدوي من حقيبة الجلسة</option>
                <option value="1">نعم — عبر البوابة تلقائيًا</option>
              </select>
            </label>
            <label className="span-2">
              رابط بوابة SMS / Webhook (اختياري)
              <input
                dir="ltr"
                value={settings.sms_url ?? ''}
                onChange={(e) => setSettings({ ...settings, sms_url: e.target.value })}
                placeholder="https://provider.example.com/api/send"
              />
            </label>
            <label className="span-2">
              رمز بوابة الرسائل (Authorization: Bearer)
              <input
                dir="ltr"
                type="password"
                value={smsToken}
                autoComplete="new-password"
                onChange={(e) => setSmsToken(e.target.value)}
                placeholder={settings.sms_token_set ? 'محفوظ بالفعل — اتركه فارغًا للإبقاء عليه' : 'اختياري'}
              />
            </label>
            <label className="span-2">
              قالب رسالة تذكير الموكل
              <textarea
                rows={4}
                value={settings.reminder_template ?? ''}
                onChange={(e) => setSettings({ ...settings, reminder_template: e.target.value })}
              />
            </label>
          </div>
          <p className="muted small">
            المتغيرات المتاحة في القالب: <code dir="ltr">{'{client}'}</code> اسم الموكل، <code dir="ltr">{'{case_number}'}</code>{' '}
            رقم القضية، <code dir="ltr">{'{court}'}</code> المحكمة، <code dir="ltr">{'{date}'}</code> التاريخ،{' '}
            <code dir="ltr">{'{time}'}</code> الوقت، <code dir="ltr">{'{office}'}</code> اسم المكتب.
          </p>
          {saved && <div className="ok">{saved}</div>}
          <footer className="modal-foot">
            <button className="btn success">حفظ إعدادات التنبيهات</button>
          </footer>
        </form>
      )}

      {tab === 'remote' && isAdmin && (
        <div className="stack">
          <CloudSyncCard />
          <div className="card">
            <header className="module-head">
              <h3>بوابة الوصول الآمن عن بُعد</h3>
              <span className={`pill${remote?.running ? ' ok-pill' : ''}`}>
                {remote?.running ? 'نفق يعمل' : 'متوقف'}
              </span>
            </header>
            <p className="muted">
              نفق مشفّر مؤقت يتيح للمحاميات والمحامين فتح <code dir="ltr">/mobile</code> من المحكمة أو المنزل بحساباتهم
              نفسها، ورفع المحاضر مباشرة إلى ملف الموكل والقضية. لا يفتح النفق أي باب بلا تسجيل دخول، ويتوقف بمجرد
              إيقافه من هنا.
            </p>

            {remoteMsg && (
              <div className={remoteMsg.startsWith('✔') || remoteMsg.includes('تم إيقاف') ? 'ok' : 'alert'}>
                {remoteMsg}
              </div>
            )}

            {remote?.running ? (
              <div className="stack">
                <div className="form-grid">
                  <label className="span-2">
                    رابط الوصول الخارجي (HTTPS)
                    <input dir="ltr" readOnly value={remote.running.url} onFocus={(e) => e.currentTarget.select()} />
                  </label>
                  <label className="span-2">
                    رابط الجوال
                    <input
                      dir="ltr"
                      readOnly
                      value={remote.running.mobile_url}
                      onFocus={(e) => e.currentTarget.select()}
                    />
                  </label>
                </div>
                <p className="muted small">{remote.running.note}</p>
                {remote.qr && (
                  <div className="remote-qr">
                    <img className="qr-image" src={remote.qr} alt="رمز QR للوصول إلى تطبيق الجوال" />
                    <div className="muted small">
                      يمسحه المحامي بكاميرا الجوال مباشرة (بلا التقاط صورة) فيُضبط عنوان الاستضافة، ثم يفتح دعوة
                      برمز لمرة واحدة ويضع كلمة مروره بنفسه.
                    </div>
                  </div>
                )}
                <footer className="modal-foot wrap">
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => navigator.clipboard?.writeText(remote.running.mobile_url)}
                  >
                    نسخ رابط الجوال
                  </button>
                  <a className="btn primary small" href={remote.running.mobile_url} target="_blank" rel="noreferrer">
                    فتح /mobile
                  </a>
                  <button type="button" className="btn danger small" onClick={stopRemote} disabled={remoteBusy}>
                    {remoteBusy ? 'جارٍ الإيقاف…' : 'إيقاف النفق الآن'}
                  </button>
                </footer>
                <p className="muted small">
                  بدأ في {new Date(remote.running.started_at).toLocaleString(uiLocale())} — الوضع:{' '}
                  {remote.running.mode === 'tailscale' ? 'Tailscale' : 'Cloudflare Tunnel'}.
                </p>
              </div>
            ) : (
              <div className="stack">
                <div className="remote-modes">
                  <label className={`remote-mode${remoteMode === 'cloudflared' ? ' active' : ''}`}>
                    <input
                      type="radio"
                      name="remote-mode"
                      checked={remoteMode === 'cloudflared'}
                      onChange={() => setRemoteMode('cloudflared')}
                    />
                    <strong>Cloudflare Tunnel</strong>
                    <span className="muted small">
                      رابط HTTPS عشوائي مؤقت (trycloudflare.com) يعمل من أي شبكة — يتطلب إنترنت على جهاز المكتب
                      وأداة cloudflared.
                    </span>
                  </label>
                  <label className={`remote-mode${remoteMode === 'tailscale' ? ' active' : ''}`}>
                    <input
                      type="radio"
                      name="remote-mode"
                      checked={remoteMode === 'tailscale'}
                      onChange={() => setRemoteMode('tailscale')}
                    />
                    <strong>Tailscale (شبكة المكتب الخاصة)</strong>
                    <span className="muted small">
                      عنوان داخل شبكة الـtailnet المشفّرة (WireGuard) — الوصول لأجهزة المكتب المسجّلة فقط، ويمكن تفعيل
                      HTTPS عبر Tailscale Serve.
                    </span>
                  </label>
                </div>
                <footer className="modal-foot wrap">
                  <button type="button" className="btn primary" onClick={startRemote} disabled={remoteBusy}>
                    {remoteBusy ? 'جارٍ التشغيل…' : 'تشغيل النفق الآمن'}
                  </button>
                  <button type="button" className="btn ghost small" onClick={loadRemote} disabled={remoteBusy}>
                    تحديث الحالة
                  </button>
                </footer>
              </div>
            )}
          </div>

          {!isNativeApp() && (
          <div className="card">
            <header className="module-head">
              <h3>دعوة محامٍ إلى تطبيق الجوال</h3>
              <span className={`pill${inviteBase ? ' ok-pill' : ''}`}>
                {inviteBase ? 'الاستضافة جاهزة' : 'الاستضافة غير محددة'}
              </span>
            </header>
            <p className="muted small">
              يولّد مدير المكتب رمز دعوة عشوائيًا لمرة واحدة، صالحًا لمدة قصيرة، ويشاركه مع رابط الاستضافة. لا تحمل
              الرسالة أو الرابط أي كلمة مرور؛ المحامي يضع كلمة مروره عند فتح الدعوة لأول مرة.
            </p>
            <label>
              رابط الاستضافة المُرسَل
              <input
                dir="ltr"
                readOnly
                value={inviteBase}
                placeholder="شغّل النفق الآمن أو تحقق من اتصال الشبكة المحلية"
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            {inviteQr && (
              <div className="remote-qr">
                <img className="qr-image" src={inviteQr} alt="باركود ربط تطبيق المحامي بالاستضافة" />
                <div className="muted small">
                  اعرض هذا الباركود للمحامي ليمسحه من شاشة «ربط الهاتف» — قراءة مباشرة بالكاميرا دون تصوير. بعدها
                  أرسل له دعوة برمز لمرة واحدة ليضع كلمة مروره بنفسه.
                </div>
              </div>
            )}
            {inviteStaff.length === 0 ? (
              <p className="muted small">لا يوجد محامٍ أو متدرب نشط. أضفه من «الفريق والصلاحيات» أولًا.</p>
            ) : (
              <div className="form-grid">
                <label>
                  المحامي
                  <select value={inviteId} onChange={(e) => setInviteId(e.target.value)}>
                    <option value="">اختر…</option>
                    {inviteStaff.map((u) => (
                      <option data-no-translate key={u.id} value={u.id}>
                        {u.name} — {u.username}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="span-2 actions">
                  <button
                    type="button"
                    className="btn primary small"
                    onClick={shareInvite}
                    disabled={inviteBusy || !inviteId || !inviteBase}
                  >
                    {inviteBusy ? 'جارٍ التجهيز…' : 'توليد دعوة لمرة واحدة ومشاركتها'}
                  </button>
                </div>
              </div>
            )}
            {inviteMsg && (
              <div className={inviteMsg.startsWith('أُرسلت') || inviteMsg.startsWith('نُسخت') ? 'ok' : 'alert'}>
                {inviteMsg}
              </div>
            )}
            {inviteText && (
              <label>
                نص الدعوة (انسخه يدويًا)
                <textarea
                  readOnly
                  rows={5}
                  value={inviteText}
                  dir="auto"
                  onFocus={(e) => e.currentTarget.select()}
                />
              </label>
            )}
            <p className="muted small">
              يُحفظ على الخادم بصمة الرمز فقط، وينتهي بعد ٣٠ دقيقة أو بعد أول استخدام. لا تُخزَّن كلمة مرور العضو ولا
              تُرسل في الرسالة.
            </p>
          </div>
          )}

          <div className="card">
            <h3>جاهزية أدوات النفق على جهاز المكتب</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الأداة</th>
                    <th>الحالة</th>
                    <th>تفاصيل</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>cloudflared</td>
                    <td>{remote?.available?.cloudflared?.installed ? 'مثبّتة' : 'غير مثبّتة'}</td>
                    <td dir="ltr" className="small">
                      {remote?.available?.cloudflared?.version || '—'}
                    </td>
                  </tr>
                  <tr>
                    <td>tailscale</td>
                    <td>{remote?.available?.tailscale?.installed ? 'مثبّتة' : 'غير مثبّتة'}</td>
                    <td dir="ltr" className="small">
                      {remote?.available?.tailscale?.ip || remote?.available?.tailscale?.dns_name || '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="muted small">
              تثبيت cloudflared: <code dir="ltr">winget install --id Cloudflare.cloudflared</code> — أو Tailscale:{' '}
              <code dir="ltr">winget install --id Tailscale.Tailscale</code> (ويندوز). بعد التثبيت أعد تشغيل الخادم ثم
              حدّث الحالة.
            </p>
          </div>

          <div className="card">
            <h3>ضوابط الأمان في هذه البوابة</h3>
            <ul className="list">
              <li>
                <div>
                  <strong>تسجيل دخول إلزامي</strong>
                  <span className="muted small">لا توجد صفحات عامة — كل طلب يمر بجلسة مستخدم نشط وصلاحياته.</span>
                </div>
                <span className="pill">مفعّل</span>
              </li>
              <li>
                <div>
                  <strong>نفق مؤقت لا دائم</strong>
                  <span className="muted small">
                    لا يُشغَّل النفق تلقائيًا ولا يبقى بعد إيقافه أو إغلاق الخادم؛ ويُسجَّل التشغيل والإيقاف في سجل
                    التدقيق.
                  </span>
                </div>
                <span className="pill">مفعّل</span>
              </li>
              <li>
                <div>
                  <strong>تشفير النقل</strong>
                  <span className="muted small">
                    Cloudflare Tunnel يقدّم HTTPS، وTailscale يشفّر عبر WireGuard؛ ملفات المكتب مشفّرة ساكنًا
                    AES-256-GCM.
                  </span>
                </div>
                <span className="pill">مفعّل</span>
              </li>
            </ul>
            <p className="muted small">
              أوقف النفق فور انتهاء الجلسات، ولا تشارك رابط الجوال خارج فريق المكتب. الرابط المؤقت لـCloudflare مفتوح
              لمن يعرفه، والحماية الفعلية هي حساب المستخدم وكلمة مروره.
            </p>
          </div>
        </div>
      )}

      {tab === 'about' && (
        <div className="stack">
          <LicenseActivationCard />
          <AppModeCard />
          <div className="card language-card">
            <div>
              <h3>لغة النظام / System Language</h3>
              <p className="muted small">
                اختر لغة الواجهة. يُحفظ الاختيار على هذا الجهاز ويعمل دون إنترنت، مع اتجاه الكتابة المناسب.
              </p>
            </div>
            <LanguageSwitch />
          </div>
          <div className="card about-card">
            <header className="module-head">
              <h3>حول النظام</h3>
              <span className="pill">الإصدار 0.1.0</span>
            </header>
            <BrandLogo size={88} />
            <p className="muted">{BRAND.tagline}</p>
            <div className="table-wrap">
              <table>
                <tbody>
                  <tr>
                    <th>اسم النظام</th>
                    <td>{BRAND.full}</td>
                  </tr>
                  <tr>
                    <th>العبارة التعريفية</th>
                    <td>{BRAND.tagline}</td>
                  </tr>
                  <tr>
                    <th>الترخيص</th>
                    <td>
                      {licenseInfo?.licensed
                        ? licenseInfo.perpetual
                                                    ? t('مفعّل — ترخيص دائم ({office})', { office: licenseInfo.office || '—' })
                          : t('مفعّل حتى {date} — متبقٍ {days} يومًا', { date: licenseInfo.expires_at, days: licenseInfo.days_left })
                        : licenseInfo?.message || t('غير مفعّل')}
                    </td>
                  </tr>
                  <tr>
                    <th>تطبيق الجوال</th>
                    <td>WHB Lex Mobile — يعمل على /mobile</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <SupportContact />
          </div>
        </div>
      )}

      {tab === 'db' && isAdmin && (
        <div className="stack">
        <div className="card">
          <header className="module-head">
            <h3>الترخيص وحماية النسخة</h3>
            <span className="pill">{licenseInfo?.licensed ? 'مفعّل' : 'غير مفعّل'}</span>
          </header>
          <div className="table-wrap">
            <table>
              <tbody>
                <tr>
                  <th>المكتب</th>
                  <td>{licenseInfo?.office || '—'}</td>
                </tr>
                <tr>
                  <th>رقم الجهاز</th>
                  <td dir="ltr">{licenseInfo?.hardware_id || '—'}</td>
                </tr>
                <tr>
                  <th>الاشتراك</th>
                  <td>
                    {licenseInfo?.licensed
                      ? licenseInfo.perpetual
                        ? 'دائم'
                        : `ينتهي ${licenseInfo.expires_at} — متبقٍ ${licenseInfo.days_left} يومًا`
                      : licenseInfo?.message || '—'}
                  </td>
                </tr>
                <tr>
                  <th>المستخدمون النشطون</th>
                  <td>
                    {licenseInfo?.active_users ?? '—'} / {licenseInfo?.max_users ?? '—'}
                  </td>
                </tr>
                <tr>
                  <th>تشفير الملفات والنسخ</th>
                  <td>AES-256-GCM</td>
                </tr>
              </tbody>
            </table>
          </div>
          <form onSubmit={renewLicense} className="stack">
            <label>
              تجديد أو تغيير مفتاح التفعيل
              <textarea
                value={licenseKey}
                onChange={(e) => setLicenseKey(e.target.value)}
                rows={3}
                dir="ltr"
                placeholder="WHB1.…"
              />
            </label>
            <footer className="modal-foot wrap">
              <button className="btn primary" disabled={!licenseKey.trim()}>
                تفعيل المفتاح
              </button>
            </footer>
          </form>
          {licenseMsg && <div className={licenseMsg.includes('✔') ? 'ok' : 'alert'}>{licenseMsg}</div>}
          <div className="stack" style={{ borderTop: '1px solid var(--rule, #ddd)', paddingTop: 12 }}>
            <h4 style={{ margin: 0 }}>نقل الترخيص إلى جهاز جديد</h4>
            <p className="muted small">
              عند تغيير اللابتوب ألغِ ربط هذا الجهاز ليُولَّد ملف شهادة إخلاء موقّع (Ed25519) يحمل رقم الترخيص
              ورقم الجهاز. أرسله إلى مزوّد النظام لإصدار مفتاح تفعيل للجهاز الجديد، ثم فعّل المفتاح هناك.
            </p>
            <footer className="modal-foot wrap">
              <button
                type="button"
                className="btn ghost"
                onClick={transferLicense}
                disabled={!licenseInfo?.licensed || transferBusy}
              >
                {transferBusy ? 'جارٍ التوليد…' : 'إلغاء ربط هذا الجهاز ونقل الترخيص'}
              </button>
              {transferCert && (
                <button type="button" className="btn primary" onClick={downloadTransferCert}>
                  تنزيل شهادة الإخلاء
                </button>
              )}
            </footer>
            {transferMsg && (
              <div className={transferMsg.includes('✔') ? 'ok' : 'alert'}>{transferMsg}</div>
            )}
            {transferCert && (
              <textarea readOnly value={transferCert} rows={4} dir="ltr" aria-label="شهادة الإخلاء الموقّعة" />
            )}
          </div>
          <SupportContact compact />
        </div>

        {serverInfo && (
          <div className="card">
            <header className="module-head">
              <h3>الخادم المحلي — اتصال الشبكة</h3>
              <span className="pill">يعمل دون إنترنت</span>
            </header>
            <p className="muted">
              شغّل الخادم على جهاز المكتب، واتركه يعمل. يتصل الموظفون والأجهزة من نفس شبكة الواي فاي عبر العناوين
              التالية — لا حاجة إلى إنترنت.
            </p>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الواجهة</th>
                    <th>العنوان</th>
                    <th>الهواتف (/mobile)</th>
                  </tr>
                </thead>
                <tbody>
                  {(serverInfo.addresses || []).length === 0 && (
                    <tr>
                      <td colSpan={3} className="muted center">
                        لم يُعثر على عنوان شبكة محلية — تحقق من اتصال الجهاز بالراوتر.
                      </td>
                    </tr>
                  )}
                  {(serverInfo.addresses || []).map((a: any) => (
                    <tr key={a.address}>
                      <td>{a.interface}</td>
                      <td>
                        <a className="link" href={`${a.url}/`} target="_blank" rel="noreferrer">
                          {a.url}
                        </a>
                      </td>
                      <td>
                        <a className="link" href={`${a.url}/mobile`} target="_blank" rel="noreferrer">
                          {a.url}/mobile
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small">
              المنفذ {serverInfo.port} · مجلد البيانات: {serverInfo.data_dir}
            </p>
          </div>
        )}

        <div className="card">
          <header className="module-head">
            <h3>نسخة مضغوطة ZIP (قاعدة البيانات + الملفات)</h3>
          </header>
          <p className="muted">
            تُنشأ نسخة متسقة من قاعدة SQLite وتُضم إليها كل الملفات في <code>data/storage/</code> دفعة واحدة، ثم تُشفّر
            بالكامل AES-256-GCM. الاستعادة تفحص سلامة القاعدة ووجود مدير نشط، وتحفظ نسخة أمان تلقائية قبل الاستبدال.
          </p>
          <label>
            كلمة سر النسخة (اختيارية لكن موصى بها — تسمح بالاستعادة على جهاز آخر)
            <input
              type="password"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              placeholder="8 أحرف على الأقل"
              autoComplete="new-password"
            />
          </label>
          <footer className="modal-foot wrap">
            <button type="button" className="btn primary" onClick={downloadZip} disabled={zipBusy}>
              {zipBusy ? 'جارٍ التجهيز…' : 'تنزيل نسخة مشفّرة'}
            </button>
            <label className="btn ghost">
              استعادة من ZIP
              <input
                type="file"
                accept=".zip,application/zip"
                disabled={zipBusy}
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  e.target.value = '';
                  restoreZip(f);
                }}
              />
            </label>
          </footer>
          {zipMsg && <div className={zipMsg.startsWith('تم') ? 'ok' : 'alert'}>{zipMsg}</div>}
          <p className="muted small">
            بعد الاستعادة قد تحتاج إلى تسجيل الدخول من جديد. لا تغلق الخادم أثناء العملية. للنسخ القديمة غير المشفّرة
            تُقبل الاستعادة كما هي.
          </p>
        </div>

        {/* بطاقة واحدة: الطريقة الافتراضية مجلد Drive المتزامن، وربط الحساب قسم ثانوي مطوي */}
        {isElectronDesktop() && (
          <DesktopDriveFolder passphrase={backupPassphrase}>
            <DesktopDriveBackup passphrase={backupPassphrase} restoreZip={restoreZip} />
          </DesktopDriveFolder>
        )}

        <KeyRecoveryPanel onImported={() => setZipMsg('استُورد مفتاح التشفير وفحصت عينة المستندات. أعد تشغيل الخادم بعد التأكد من عمل الملفات.')} />

        <CloudBackups />

        <div className="card">
          <header className="module-head">
            <h3>التقارير الفنية</h3>
            <span className="pill">PDF</span>
          </header>
          <p className="muted">
            تقريران محدّثان من التوثيق الحالي: التقرير الشامل (البنية والتقنيات، الوحدات والميزات، الأمان، الاختبارات،
            المخاطر والقرارات) وتقرير الحالة (ما يعمل الآن، والمخاطر المفتوحة، وما ينتظر تحققًا). يحمل كل منهما
            بصمة أرقام يقارنها CI بحالة المشروع، فلا يبقى تقرير قديم معروضًا.
          </p>
          <p className="muted small">
            AUDIT_REPORT.pdf صار تقرير حالة محدّثًا من STATUS.md: ما يعمل الآن، والمخاطر المفتوحة مرتّبة بالشدّة،
            والقرارات وما ينتظر تحققًا. التقرير القديم محفوظ نصًا في docs/archive/AUDIT_REPORT.md للرجوع.
          </p>
          <footer className="modal-foot wrap">
            <a
              className="btn primary"
              href="/FULL_SYSTEM_REPORT.pdf"
              download="FULL_SYSTEM_REPORT.pdf"
              rel="noreferrer"
            >
              FULL_SYSTEM_REPORT.pdf (التقرير الشامل)
            </a>
            <a className="btn ghost small" href="/AUDIT_REPORT.pdf" download="AUDIT_REPORT.pdf" rel="noreferrer">
              AUDIT_REPORT.pdf (مؤرشف — الحالة في STATUS.md)
            </a>
          </footer>
        </div>

        <div className="card">
          <header className="module-head">
            <h3>النسخ الاحتياطي والاستعادة</h3>
          </header>
          <p className="muted">
            تصدير كامل لكل الجداول إلى ملف NDJSON يُنزَّل مباشرة بذاكرة محدودة، واستعادة تدريجية على أجزاء تناسب قاعدة
            بحجم 70 ميجابايت. تُنشأ نسخة أمان تلقائية في المخزن قبل الاستعادة، ويُتراجع إليها تلقائيًا إن فشلت العملية.
            الاستعادة تتطلب حساب مدير نشط داخل النسخة.
          </p>
          <footer className="modal-foot wrap">
            <button className="btn primary" onClick={downloadBackup}>
              تنزيل نسخة احتياطية كاملة
            </button>
            <label className="btn ghost">
              {restoring ? 'جارٍ الاستعادة…' : 'استعادة من ملف'}
              <input
                type="file"
                accept=".ndjson,.json,application/x-ndjson,application/json"
                disabled={restoring}
                style={{ display: 'none' }}
                onChange={(e) => {
                  restoreBackup(e.target.files?.[0] || null);
                  e.target.value = '';
                }}
              />
            </label>
          </footer>
          {backupMsg && <div className="ok">{backupMsg}</div>}
          <div className="form-grid" style={{ marginTop: 10 }}>
            <label className="span-2">
              مفتاح نسخة أمان محفوظة (يظهر في نتيجة الاستعادة)
              <input
                value={safetyKey}
                onChange={(e) => setSafetyKey(e.target.value)}
                placeholder="backups/safety/…"
              />
            </label>
          </div>
          <footer className="modal-foot">
            <button
              type="button"
              className="btn ghost small"
              disabled={!safetyKey.trim().startsWith('backups/safety/')}
              onClick={() => {
                window.location.href = `/api/admin/backup/stored?key=${encodeURIComponent(safetyKey.trim())}`;
              }}
            >
              تنزيل نسخة الأمان
            </button>
          </footer>
        </div>

        <div className="card">
          <header className="module-head">
            <h3>فحص قاعدة البيانات (قراءة فقط)</h3>
            <button className="btn ghost small" onClick={loadSchema}>
              تحديث الفحص
            </button>
          </header>
          {!schema && <p className="muted">اعرض الجداول الموجودة وعدد صفوفها للتأكد من توافق المخطط دون أي تعديل.</p>}
          {schema && (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>الجدول</th>
                    <th>عدد الصفوف</th>
                  </tr>
                </thead>
                <tbody>
                  {schema.tables.map((t: any) => (
                    <tr key={t.name}>
                      <td>{t.name}</td>
                      <td>{schema.counts[t.name] ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        </div>
      )}
    </div>
  );
}
