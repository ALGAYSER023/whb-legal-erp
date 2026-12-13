import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Pencil, RefreshCw, UserPlus, Users, X } from 'lucide-react';
import { api } from '../lib/api';
import { MODULES, ROLE_LABELS, ROLE_PERMS } from '../../shared/modules.js';

type StaffRow = {
  id: string;
  name: string;
  username: string;
  email?: string | null;
  role: string;
  active: number;
  can_delete: number;
  permissions?: string | null;
};

type Form = {
  id: string;
  name: string;
  username: string;
  email: string;
  role: string;
  password: string;
  active: boolean;
  can_delete: boolean;
  modules: string[];
  estate_case_ids: string[];
  case_ids: string[];
  arb_session_ids: string[];
};

const EMPTY: Form = {
  id: '',
  name: '',
  username: '',
  email: '',
  role: 'lawyer',
  password: '',
  active: true,
  can_delete: false,
  modules: [...(ROLE_PERMS as any).lawyer],
  estate_case_ids: [],
  case_ids: [],
  arb_session_ids: [],
};

const ROLE_ICONS: Record<string, string> = {
  admin: 'م',
  lawyer: 'ح',
  trainee: 'ت',
  clerk: 'س',
  accountant: 'ق',
  divider: 'ع',
  adel: 'ع',
  surveyor: 'ه',
  appraiser: 'ث',
};

function roleModules(role: string): string[] {
  return [...(((ROLE_PERMS as any)[role] || []) as string[])];
}

function parseModules(row: StaffRow): string[] {
  try {
    const parsed = JSON.parse(row.permissions || '{}');
    if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.modules)) return parsed.modules;
  } catch {
    /* fallback */
  }
  return roleModules(row.role);
}

function generatePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%';
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

const roleLabel = (role: string) => (ROLE_LABELS as any)[role] || role;

export default function StaffManager() {
  const [rows, setRows] = useState<StaffRow[]>([]);
  const [form, setForm] = useState<Form>(EMPTY);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState('');
  const [credentials, setCredentials] = useState<{ name: string; username: string; password: string; message: string } | null>(null);
  const [estateOptions, setEstateOptions] = useState<any[]>([]);
  const [caseOptions, setCaseOptions] = useState<any[]>([]);
  const [arbOptions, setArbOptions] = useState<any[]>([]);


  const load = useCallback(async () => {
    try {
      const res = await api.get('/staff');
      setRows(res.items || []);
      setError('');
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /* خيارات التكليف: ملفات التركة والقضايا العادية (للمدير فقط) */
  useEffect(() => {
    if (!open) return;
    api
      .get('/est/cases')
      .then((res) => setEstateOptions(res.cases || []))
      .catch(() => setEstateOptions([]));
    api
      .get('/cases?limit=300')
      .then((res) => setCaseOptions(res.items || []))
      .catch(() => setCaseOptions([]));
    api
      .get('/staff-assignments')
      .then((res) => setArbOptions(res.arb_sessions || []))
      .catch(() => setArbOptions([]));
  }, [open]);

  const startCreate = () => {
    setForm({ ...EMPTY, modules: roleModules('lawyer'), password: generatePassword() });
    setOpen(true);
    setNotice('');
    setError('');
  };

  const startEdit = (row: StaffRow) => {
    setForm({
      id: row.id,
      name: row.name || '',
      username: row.username || '',
      email: row.email || '',
      role: row.role || 'lawyer',
      password: '',
      active: Number(row.active) !== 0,
      can_delete: Number(row.can_delete) === 1,
      modules: parseModules(row),
      estate_case_ids: [],
      case_ids: [],
      arb_session_ids: [],
    });
    setOpen(true);
    setNotice('');
    setError('');
    api
      .get(`/staff-assignments?user=${encodeURIComponent(row.id)}`)
      .then((res) =>
        setForm((f) => ({
          ...f,
          estate_case_ids: res.estate_case_ids || [],
          case_ids: res.case_ids || [],
          arb_session_ids: res.arb_session_ids || [],
        }))
      )
      .catch(() => undefined);
  };

  const setRole = (role: string) => {
    setForm((f) => ({ ...f, role, modules: roleModules(role) }));
  };

  const toggleModule = (key: string) => {
    setForm((f) => ({
      ...f,
      modules: f.modules.includes(key) ? f.modules.filter((m) => m !== key) : [...f.modules, key],
    }));
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body: Record<string, any> = {
        name: form.name.trim(),
        username: form.username.trim(),
        email: form.email.trim(),
        role: form.role,
        active: form.active ? 1 : 0,
        can_delete: form.can_delete ? 1 : 0,
        modules: form.modules,
        estate_case_ids: form.estate_case_ids,
        case_ids: form.case_ids,
        arb_session_ids: form.arb_session_ids,
      };
      if (!form.id && form.password.length < 8) {
        throw new Error('كلمة المرور 8 أحرف على الأقل — تشاركها مع العضو ليدخل مباشرة');
      }
      if (form.password) body.password = form.password;
      if (form.id) {
        await api.patch(`/staff/${form.id}`, body);
        setNotice('حُدّثت بيانات الحساب وصلاحياته.');
        if (form.password) showCredentials(form.name.trim(), form.username.trim(), form.password);
        setOpen(false);
        setForm(EMPTY);
        await load();
      } else {
        await api.post('/staff', body);
        setOpen(false);
        showCredentials(form.name.trim(), form.username.trim(), form.password);
        setForm(EMPTY);
        await load();
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied(''), 2200);
    } catch {
      setError('تعذّر النسخ — يمكنك تحديد النص ونسخه يدويًا.');
    }
  };

  /** بيانات الدخول التي يسلّمها المدير للعضو مباشرة: بلا روابط ولا رمز لمرة واحدة. */
  const showCredentials = (name: string, username: string, password: string) => {
    const message =
      `مرحبًا ${name},\n` +
      `حسابك في نظام المكتب:\n` +
      `اسم المستخدم: ${username}\n` +
      `كلمة المرور: ${password}\n` +
      `افتح تطبيق المكتب، اختر «عضو فريق»، ثم أدخل البيانات. بعد أول دخول يعمل دون إنترنت.`;
    setCredentials({ name, username, password, message });
    setNotice('أُنشئ الحساب. سلّم اسم المستخدم وكلمة المرور للعضو مباشرة.');
  };

  const activeCount = rows.filter((r) => Number(r.active) !== 0).length;

  return (
    <section className="card staff-manager">
      <header className="module-head">
        <div>
          <h3>
            <Users size={18} /> المستخدمون والصلاحيات
          </h3>
          <p className="muted small">
            أنشئ حسابًا لكل محامٍ أو أمين سر أو عدل قسمة أو مهندس مساح. يدخل الجميع من نفس شاشة التطبيق باسم
            المستخدم وكلمة المرور فقط.
          </p>
        </div>
        <div className="module-tools">
          <span className="pill">{activeCount} نشط</span>
          <button type="button" className="btn primary small" onClick={startCreate}>
            <UserPlus size={15} /> حساب جديد
          </button>
        </div>
      </header>

      {notice && <div className="ok">{notice}</div>}
      {error && <div className="alert">{error}</div>}

      {open && (
        <form className="staff-form" onSubmit={save}>
          <div className="module-head">
            <h3>{form.id ? 'تعديل حساب' : 'حساب دخول جديد'}</h3>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="إغلاق">
              <X size={16} />
            </button>
          </div>
          <div className="form-grid">
            <label>
              الاسم الكامل
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
                minLength={3}
              />
            </label>
            <label>
              الصفة
              <select value={form.role} onChange={(e) => setRole(e.target.value)}>
                {Object.entries(ROLE_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label as string}
                  </option>
                ))}
              </select>
            </label>
            <label>
              اسم المستخدم
              <input
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                dir="ltr"
                autoCapitalize="none"
                spellCheck={false}
                required
                minLength={3}
              />
            </label>
            <label>
              البريد (اختياري)
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                dir="ltr"
              />
            </label>
            <label>
              {form.id ? 'كلمة مرور جديدة (اختياري)' : 'كلمة المرور'}
              <span className="password-field">
                <input
                  type="text"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  dir="ltr"
                  autoComplete="new-password"
                  minLength={8}
                  required={!form.id}
                  placeholder={form.id ? 'اتركها فارغة لعدم التغيير' : '8 أحرف على الأقل'}
                />
                <button
                  type="button"
                  className="btn ghost small password-generate"
                  onClick={() => setForm({ ...form, password: generatePassword() })}
                >
                  <KeyRound size={14} /> توليد
                </button>
              </span>
            </label>
            <div className="staff-toggles">
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                />
                حساب نشط
              </label>
              <label className="checkbox-line">
                <input
                  type="checkbox"
                  checked={form.can_delete}
                  onChange={(e) => setForm({ ...form, can_delete: e.target.checked })}
                />
                يملك صلاحية الحذف
              </label>
            </div>
          </div>

          <div className="staff-perms">
            <div className="staff-perms-head">
              <strong>صلاحيات الوصول</strong>
              <button type="button" className="link like-link" onClick={() => setForm({ ...form, modules: roleModules(form.role) })}>
                <RefreshCw size={13} /> استعادة صلاحيات الصفة
              </button>
            </div>
            <div className="staff-perm-grid">
              {Object.keys(MODULES)
                .filter((key) => !['staff'].includes(key))
                .map((key) => (
                  <label key={key} className="checkbox-line perm-check">
                    <input
                      type="checkbox"
                      checked={form.modules.includes(key)}
                      onChange={() => toggleModule(key)}
                      disabled={form.role === 'admin'}
                    />
                    {(MODULES as any)[key]?.label || key}
                  </label>
                ))}
            </div>
            {['surveyor', 'appraiser', 'divider', 'adel', 'clerk'].includes(form.role) && (
              <p className="muted small">
                حساب الميدان لا يرى إلا ملفات التركة المحددة لك هنا (تكليف صريح) — لا قضايا المكتب ولا التحكيم ولا المحاسبة.
              </p>
            )}
          </div>

          <div className="staff-perms">
            <div className="staff-perms-head">
              <strong>الملفات والقضايا المسندة</strong>
              <span className="pill">
                {form.estate_case_ids.length + form.case_ids.length + form.arb_session_ids.length} مكلّف
              </span>
            </div>
            {['surveyor', 'appraiser', 'divider', 'adel', 'clerk'].includes(form.role) && (
              <>
                <p className="muted small">ملفات التركة (يُحدد الدور صفة التكليف: مسح/تثمين/قسمة/سكرتارية)</p>
                <div className="staff-perm-grid">
                  {estateOptions.map((c) => (
                    <label key={c.id} className="checkbox-line perm-check">
                      <input
                        type="checkbox"
                        checked={form.estate_case_ids.includes(c.id)}
                        onChange={() =>
                          setForm((f) => ({
                            ...f,
                            estate_case_ids: f.estate_case_ids.includes(c.id)
                              ? f.estate_case_ids.filter((id) => id !== c.id)
                              : [...f.estate_case_ids, c.id],
                          }))
                        }
                      />
                      {c.case_no} — {c.subject}
                    </label>
                  ))}
                  {estateOptions.length === 0 && <p className="muted small">لا ملفات تركة بعد.</p>}
                </div>
              </>
            )}
            {['lawyer', 'trainee'].includes(form.role) && (
              <>
                <p className="muted small">القضايا المسندة للمحامي (الجلسات والمستندات والتقارير)</p>
                <div className="staff-perm-grid">
                  {caseOptions.map((c) => (
                    <label key={c.id} className="checkbox-line perm-check">
                      <input
                        type="checkbox"
                        checked={form.case_ids.includes(c.id)}
                        onChange={() =>
                          setForm((f) => ({
                            ...f,
                            case_ids: f.case_ids.includes(c.id)
                              ? f.case_ids.filter((id) => id !== c.id)
                              : [...f.case_ids, c.id],
                          }))
                        }
                      />
                      {c.case_number} — {c.subject}
                    </label>
                  ))}
                  {caseOptions.length === 0 && <p className="muted small">لا قضايا بعد.</p>}
                </div>
              </>
            )}
            {form.role === 'clerk' && (
              <>
                <p className="muted small">
                  جلسات التحكيم المكلّف بها (يُظهر التطبيق له الجلسات المحددة فقط — العزل مطبّق على الخادم)
                </p>
                <div className="staff-perm-grid">
                  {arbOptions.map((s) => (
                    <label key={s.id} className="checkbox-line perm-check">
                      <input
                        type="checkbox"
                        checked={form.arb_session_ids.includes(s.id)}
                        onChange={() =>
                          setForm((f) => ({
                            ...f,
                            arb_session_ids: f.arb_session_ids.includes(s.id)
                              ? f.arb_session_ids.filter((id) => id !== s.id)
                              : [...f.arb_session_ids, s.id],
                          }))
                        }
                      />
                      {s.case_no} — {s.minute_no} ({s.session_date || 'بلا تاريخ'})
                    </label>
                  ))}
                  {arbOptions.length === 0 && <p className="muted small">لا جلسات تحكيم بعد.</p>}
                </div>
              </>
            )}
            {!['surveyor', 'appraiser', 'divider', 'adel', 'clerk', 'lawyer', 'trainee'].includes(form.role) && (
              <p className="muted small">هذا الدور لا يحتاج تكليف ملفات (المدير يرى الكل، والمحاسب مالي فقط).</p>
            )}
          </div>

          <footer className="modal-foot">
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              إلغاء
            </button>
            <button className="btn success" disabled={busy}>
              {busy ? 'جارٍ الحفظ…' : form.id ? 'حفظ التعديلات' : 'إنشاء الحساب'}
            </button>
          </footer>
        </form>
      )}

      {credentials && (
        <div className="modal-back" role="dialog" aria-modal="true" aria-label="بيانات دخول العضو" onClick={() => setCredentials(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>بيانات الدخول — <span data-no-translate>{credentials.name}</span></h3>
            <p className="muted small">
              سلّم هذه البيانات للعضو مباشرة. يدخل من شاشة البداية باختيار «عضو فريق»، بلا رابط دعوة
              وبلا اتصال بشبكة المكتب.
            </p>
            <div className="form-grid">
              <label>
                اسم المستخدم
                <input value={credentials.username} readOnly dir="ltr" onFocus={(e) => e.currentTarget.select()} />
              </label>
              <label>
                كلمة المرور
                <input value={credentials.password} readOnly dir="ltr" onFocus={(e) => e.currentTarget.select()} />
              </label>
            </div>
            <div className="credential-actions">
              <button
                type="button"
                className="btn ghost small"
                onClick={() => copyText(credentials.message, 'credentials')}
              >
                {copied === 'credentials' ? <Check size={14} /> : <Copy size={14} />} نسخ الرسالة
              </button>
              <a
                className="btn success small"
                href={`https://wa.me/?text=${encodeURIComponent(credentials.message)}`}
                target="_blank"
                rel="noreferrer"
              >
                إرسال عبر واتساب
              </a>
            </div>
            <footer className="modal-foot">
              <button type="button" className="btn ghost" onClick={() => setCredentials(null)}>
                إغلاق
              </button>
            </footer>
          </div>
        </div>
      )}

      <div className="staff-grid">
        {rows.map((row) => (
          <article key={row.id} className={`staff-card${Number(row.active) === 0 ? ' inactive' : ''}`}>
            <div className="staff-card-main">
              <span className="staff-avatar">{ROLE_ICONS[row.role] || 'م'}</span>
              <div>
                <strong data-no-translate>{row.name}</strong>
                <span className="muted small" dir="ltr">
                  @{row.username}
                </span>
              </div>
              <span className="pill">{roleLabel(row.role)}</span>
            </div>
            <div className="staff-card-meta">
              <span className={Number(row.active) === 0 ? 'staff-off' : 'staff-on'}>
                {Number(row.active) === 0 ? 'موقوف' : 'نشط'}
              </span>
              <span>{parseModules(row).length} وحدة وصول</span>
            </div>
            <button type="button" className="btn ghost small wide" onClick={() => startEdit(row)}>
              <Pencil size={14} /> تعديل الحساب والصلاحيات
            </button>

          </article>
        ))}
        {rows.length === 0 && <p className="muted small">لا توجد حسابات بعد.</p>}
      </div>
    </section>
  );
}
