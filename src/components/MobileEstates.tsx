import { useCallback, useEffect, useState } from 'react';
import { fileUrl, fmtDate, uiLocale } from '../lib/api';
import { getServerUrl } from '../lib/connection';

/**
 * البوابة الميدانية للعدول والمهندس المساحي:
 * دخول مستقل بحساب يمنحه المكتب لملف تركة واحد فقط، ثم إدخال المساحات
 * والتقييمات (قصبة هادوي/عشاري/متر) ورفع الكروكي وتقرير المسح والمحاضر
 * الموقّعة مباشرة من الموقع.
 */

const TOKEN_KEY = 'whb.est.field.v1';
const UNITS = ['قصبة هادوي', 'قصبة عشاري', 'متر مربع'];

const base = () => (getServerUrl() ? `${getServerUrl()}/api` : '/api');

async function fieldRequest(path: string, options: { method?: string; body?: any; token?: string } = {}) {
  const res = await fetch(base() + path, {
    method: options.method || 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { 'x-est-token': options.token } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `خطأ ${res.status}`);
  return data;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
    reader.onerror = () => reject(new Error('تعذر قراءة الملف'));
    reader.readAsDataURL(file);
  });
}

async function uploadFieldFile(token: string, caseId: string, file: File) {
  if (file.size > 25 * 1024 * 1024) throw new Error('الحد الأقصى 25 ميجابايت');
  const data_base64 = await readBase64(file);
  return fieldRequest(`/est/field/cases/${caseId}/files`, {
    method: 'POST',
    token,
    body: { name: file.name, mime: file.type || 'application/octet-stream', data_base64 },
  });
}

type FieldSession = { token: string; expert: any; expires_at: string };

export default function MobileEstates() {
  const [session, setSession] = useState<FieldSession | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [survey, setSurvey] = useState<Record<string, any>>({});
  const [exhibit, setExhibit] = useState<any>({ session_id: '', heir_id: '', title: '', doc_type: 'كروكي' });

  const flash = (msg: string) => {
    setNotice(msg);
    setError('');
    window.setTimeout(() => setNotice(''), 5000);
  };

  useEffect(() => {
    try {
      const raw = localStorage.getItem(TOKEN_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed?.token && parsed?.expires_at && Date.parse(parsed.expires_at) > Date.now()) {
        setSession(parsed);
      } else {
        localStorage.removeItem(TOKEN_KEY);
      }
    } catch {
      /* تخزين معطّل */
    }
  }, []);

  const load = useCallback(async () => {
    if (!session?.token) return;
    try {
      const cases = await fieldRequest('/est/field/cases', { token: session.token });
      const first = cases.cases?.[0];
      if (!first) {
        setError('لا توجد تركة مكلفًا بها هذا الحساب');
        return;
      }
      const bundle = await fieldRequest(`/est/field/cases/${first.id}`, { token: session.token });
      setData(bundle);
      setError('');
    } catch (e: any) {
      setError(e.message);
      if (/401|منتهية|صالحة/.test(e.message)) logout();
    }
  }, [session?.token]);

  useEffect(() => {
    load();
  }, [load]);

  const login = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await fieldRequest('/est/field/login', { method: 'POST', body: { username, password } });
      const next = { token: res.token, expert: res.expert, expires_at: res.expires_at };
      localStorage.setItem(TOKEN_KEY, JSON.stringify(next));
      setSession(next);
      setPassword('');
      flash(`مرحبًا ${res.expert.name} — حسابك مخصص لملف ${res.expert.case_no} فقط.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const logout = () => {
    if (session?.token) fieldRequest('/est/field/logout', { method: 'POST', token: session.token }).catch(() => {});
    localStorage.removeItem(TOKEN_KEY);
    setSession(null);
    setData(null);
  };

  const saveSurvey = async (asset: any) => {
    const s = survey[asset.id] || {};
    setBusy(true);
    try {
      const res = await fieldRequest(`/est/field/cases/${data.case.id}/assets/${asset.id}/survey`, {
        method: 'POST',
        token: session?.token,
        body: {
          area: s.area ?? asset.area,
          unit: s.unit || asset.unit,
          value: s.value ?? asset.value,
          survey_date: s.survey_date || new Date().toISOString().slice(0, 10),
          notes: s.notes || '',
        },
      });
      setData(res);
      flash(`حُفظ مسح «${asset.title}» وأُرسل إلى المكتب.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const attachFile = async (asset: any, kind: 'report' | 'map', file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const up = await uploadFieldFile(session!.token, data.case.id, file);
      await fieldRequest(`/est/field/cases/${data.case.id}/assets/${asset.id}/survey`, {
        method: 'POST',
        token: session?.token,
        body: {
          area: survey[asset.id]?.area ?? asset.area,
          unit: survey[asset.id]?.unit || asset.unit,
          value: survey[asset.id]?.value ?? asset.value,
          survey_date: survey[asset.id]?.survey_date || new Date().toISOString().slice(0, 10),
          report_file_key: kind === 'report' ? up.key : asset.survey?.report_file_key || '',
          report_file_name: kind === 'report' ? up.name : asset.survey?.report_file_name || '',
          map_file_key: kind === 'map' ? up.key : asset.survey?.map_file_key || '',
          map_file_name: kind === 'map' ? up.name : asset.survey?.map_file_name || '',
        },
      });
      await load();
      flash(kind === 'map' ? 'رُفع الكروكي الهندسي وأُرشف في ملف التركة.' : 'رُفع تقرير المسح وأُرشف في ملف التركة.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const addExhibits = async (files: File[]) => {
    if (!files.length || !exhibit.session_id || !exhibit.heir_id) return;
    setBusy(true);
    try {
      const items = [];
      for (const file of files) {
        const up = await uploadFieldFile(session!.token, data.case.id, file);
        items.push({
          title: exhibit.title || file.name.replace(/\.[^.]+$/, ''),
          file_key: up.key,
          file_name: up.name,
          mime: up.mime,
          size: up.size,
        });
      }
      /* طلب واحد: الخادم يتحقق من الدفعة كاملة ثم يدرجها في معاملة */
      await fieldRequest(`/est/field/cases/${data.case.id}/exhibits`, {
        method: 'POST',
        token: session?.token,
        body: { session_id: exhibit.session_id, heir_id: exhibit.heir_id, doc_type: exhibit.doc_type, items },
      });
      await load();
      setExhibit({ session_id: '', heir_id: '', title: '', doc_type: 'كروكي' });
      flash(items.length > 1 ? `أُرشف ${items.length} مستندات بالتسلسل في حوافظ الورثة.` : 'أُرشف المستند في حوافظة الوارث بالمكتب.');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const archiveMinutes = async (s: any, file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const up = await uploadFieldFile(session!.token, data.case.id, file);
      await fieldRequest(`/est/field/cases/${data.case.id}/sessions/${s.id}/archive`, {
        method: 'POST',
        token: session?.token,
        body: { file_key: up.key, file_name: up.name },
      });
      await load();
      flash(`أُرشف محضر ${s.minute_no} وقُفل للقراءة فقط.`);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!session) {
    return (
      <section className="card est-mobile">
        <header className="module-head">
          <h3>بوابة الميدان — العدول والمهندسون</h3>
          <span className="pill">دخول مستقل</span>
        </header>
        <p className="muted small">
          يدخل العدل أو المهندس المساح بالحساب الذي منحه المكتب لملف تركة واحد فقط، ثم يدخل المساحات والتقييمات ويرفع
          الكروكي والمحاضر الموقّعة من الموقع.
        </p>
        {error && <div className="alert">{error}</div>}
        {notice && <div className="ok">{notice}</div>}
        <label>
          اسم المستخدم
          <input dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
        </label>
        <label>
          كلمة المرور
          <input dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </label>
        <button className="btn primary" disabled={busy || !username || !password} onClick={login}>
          {busy ? 'جارٍ الدخول…' : 'دخول ميداني'}
        </button>
      </section>
    );
  }

  return (
    <section className="card est-mobile">
      <header className="module-head">
        <h3>بوابة الميدان — <span data-no-translate>{session.expert?.name}</span></h3>
        <button className="btn ghost small" onClick={logout}>
          خروج
        </button>
      </header>
      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}
      {!data && !error && <p className="muted small">جارٍ تحميل التركة المكلف بها…</p>}

      {data && (
        <div className="stack-sm">
          <div className="est-field-case">
            <strong dir="ltr">{data.case.case_no}</strong>
            <span>
              تركة {data.case.deceased_name} — {data.case.subject}
            </span>
            <small className="muted">
              دورك: {session.expert?.role} · الحساب يعمل على هذا الملف فقط
            </small>
          </div>

          <h4>المساحات والتقييمات</h4>
          {data.assets.map((a: any) => {
            const s = survey[a.id] || {};
            return (
              <div key={a.id} className="est-field-asset">
                <div className="module-head">
                  <strong>{a.title}</strong>
                  <span className="pill">{a.kind}</span>
                </div>
                <small className="muted">
                  {a.location || 'بلا موضع'} — المساحة السابقة: {a.area} {a.unit} ({a.area_sqm} م²)
                </small>
                <div className="est-field-grid">
                  <label>
                    المساحة
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={s.area ?? a.area}
                      onChange={(e) => setSurvey({ ...survey, [a.id]: { ...s, area: Number(e.target.value) } })}
                    />
                  </label>
                  <label>
                    الوحدة
                    <select value={s.unit || a.unit} onChange={(e) => setSurvey({ ...survey, [a.id]: { ...s, unit: e.target.value } })}>
                      {UNITS.map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    التقييم
                    <input
                      type="number"
                      min={0}
                      value={s.value ?? a.value}
                      onChange={(e) => setSurvey({ ...survey, [a.id]: { ...s, value: Number(e.target.value) } })}
                    />
                  </label>
                  <label>
                    تاريخ المسح
                    <input
                      type="date"
                      value={s.survey_date || a.survey?.survey_date || new Date().toISOString().slice(0, 10)}
                      onChange={(e) => setSurvey({ ...survey, [a.id]: { ...s, survey_date: e.target.value } })}
                    />
                  </label>
                </div>
                <div className="module-tools">
                  <button className="btn primary small" disabled={busy} onClick={() => saveSurvey(a)}>
                    حفظ المسح
                  </button>
                  <label className="btn ghost small">
                    📷 تقرير المسح
                    <input type="file" accept="application/pdf,image/*" hidden onChange={(e) => attachFile(a, 'report', e.target.files?.[0])} />
                  </label>
                  <label className="btn ghost small">
                    📐 الكروكي
                    <input type="file" accept="application/pdf,image/*" hidden onChange={(e) => attachFile(a, 'map', e.target.files?.[0])} />
                  </label>
                  {a.survey?.map_file_key && (
                    <a className="btn ghost small" href={fileUrl(a.survey.map_file_key)} target="_blank" rel="noreferrer">
                      عرض الكروكي
                    </a>
                  )}
                </div>
              </div>
            );
          })}

          <h4>محاضر الجلسات</h4>
          {data.sessions.map((s: any) => (
            <div key={s.id} className="est-field-session">
              <strong dir="ltr">{s.minute_no}</strong>
              <small className="muted">
                {fmtDate(s.session_date)} — {s.status === 'archived_locked' ? 'مؤرشف ومقفل' : 'بانتظار رفع المحضر الموقّع'}
              </small>
              {s.status === 'archived_locked' && s.minutes_paper_only ? (
                <span className="pill" title="النسخة المرفوعة ورقة مكتوبة بخط اليد ومصوّرة بالسكانر — لا تحمل بصمة QR مقروءة">
                  نسخة ورقية بلا بصمة
                </span>
              ) : null}
              {s.minutes_file_key && (
                <a className="btn ghost small" href={fileUrl(s.minutes_file_key)} target="_blank" rel="noreferrer">
                  عرض الموقّع
                  {s.minutes_file_name ? <span className="muted small"> — {s.minutes_file_name}</span> : null}
                </a>
              )}
              {s.status !== 'archived_locked' && (
                <label className="btn ghost small">
                  📷 تصوير المحضر الموقّع وأرشفته
                  <input type="file" accept="image/*,application/pdf" hidden onChange={(e) => archiveMinutes(s, e.target.files?.[0])} />
                </label>
              )}
            </div>
          ))}

          <h4>مستند إلى حوافظة وارث</h4>
          <div className="est-field-grid">
            <label>
              الجلسة
              <select value={exhibit.session_id} onChange={(e) => setExhibit({ ...exhibit, session_id: e.target.value })}>
                <option value="">— اختر —</option>
                {data.sessions
                  .filter((s: any) => s.status !== 'archived_locked')
                  .map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.minute_no}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              الوارث
              <select value={exhibit.heir_id} onChange={(e) => setExhibit({ ...exhibit, heir_id: e.target.value })}>
                <option value="">— اختر —</option>
                {data.heirs.map((h: any) => (
                  <option data-no-translate key={h.id} value={h.id}>
                    H{h.heir_seq} — {h.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="span-2">
              عنوان المستند
              <input value={exhibit.title} onChange={(e) => setExhibit({ ...exhibit, title: e.target.value })} placeholder="بصيرة أرض، هوية…" />
            </label>
          </div>
          <label className="btn ghost small">
            📎 رفع المستندات وتكويدها (عدة ملفات)
            <input
              type="file"
              accept="application/pdf,image/*"
              multiple
              hidden
              onChange={(e) => {
                const picked = Array.from(e.target.files || []);
                e.target.value = '';
                void addExhibits(picked);
              }}
            />
          </label>

          <p className="muted small">
            آخر مزامنة: {new Date().toLocaleTimeString(uiLocale())} — كل ما ترفعه يُشفَّر ويُؤرشف لحظيًا في ملف التركة بمكتبك.
          </p>
        </div>
      )}
    </section>
  );
}
