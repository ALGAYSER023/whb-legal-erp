import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fileUrl, printUrl } from '../lib/api';
import { uploadRequiredDoc } from '../lib/required-doc';
import MobileSessionTools from './MobileSessionTools';

/**
 * التحكيم على الجوال: قائمة القضايا، عدّاد المهل، أرشفة المحضر الموقّع
 * بالكاميرا، وإضافة مستندات الأطراف — بنفس واجهات الخادم المعزولة.
 */
const SIDE_LABEL: Record<string, string> = { CL: 'المدعي / الطرف الأول', RE: 'المدعى عليه / الطرف الثاني', CO: 'المحكمة' };
const FOLDER_NO: Record<string, number> = { CL: 1, RE: 2, CO: 3 };

function clock(due?: string | null) {
  if (!due) return null;
  const target = new Date(`${String(due).slice(0, 10)}T23:59:59`).getTime();
  if (Number.isNaN(target)) return null;
  const diff = target - Date.now();
  const abs = Math.abs(diff);
  return {
    passed: diff < 0,
    days: Math.floor(abs / 864e5),
    hours: Math.floor((abs % 864e5) / 36e5),
    minutes: Math.floor((abs % 36e5) / 6e4),
  };
}

async function pickAndUpload(file: File, idempotencyKey?: string) {
  if (file.size > 25 * 1024 * 1024) throw new Error('الحد الأقصى 25 ميجابايت');
  /* الضغط يجري داخل api.upload قبل الحفظ المحلي/الرفع */
  return api.upload(file, idempotencyKey);
}

/**
 * clerkMode: شاشة أمين السر — يطبع محضر جلسته المكلّف بها، ويرفع النسخة
 * الموقّعة بعد توقيع الهيئة والأطراف، ويضيف مستندات الأطراف. إنشاء الجلسات
 * وحذف مسوداتها يبقى لنسخة المكتب (الخادم يمنعه لأمين السر أصلًا).
 */
export default function MobileArbitration({ clerkMode = false }: { clerkMode?: boolean }) {
  const [cases, setCases] = useState<any[]>([]);
  const [selected, setSelected] = useState<any>(null);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [pages, setPages] = useState(3);
  const [letterhead, setLetterhead] = useState('office');
  const [exhibitForm, setExhibitForm] = useState({ side: 'CL', session_id: '', doc_type: 'مذكرة' });

  const flash = (m: string) => {
    setNotice(m);
    setError('');
    window.setTimeout(() => setNotice(''), 5000);
  };

  const loadCases = useCallback(async () => {
    try {
      const res = await api.get('/arb/cases');
      setCases(res.cases || []);
    } catch (e: any) {
      setError(e.message);
    }
  }, []);

  const loadCase = useCallback(async (id: string) => {
    try {
      const res = await api.get(`/arb/cases/${id}`);
      setData(res);
      setError('');
      return res;
    } catch (e: any) {
      setError(e.message);
      return null;
    }
  }, []);

  useEffect(() => {
    loadCases();
    const timer = window.setInterval(() => setTick((t) => t + 1), 60000);
    return () => window.clearInterval(timer);
  }, [loadCases]);

  const remaining = useMemo(() => clock(data?.deadline?.due), [data?.deadline?.due, tick]);
  const chosenSession =
    exhibitForm.session_id || data?.sessions?.[data.sessions.length - 1]?.id || '';
  const open = async (c: any) => {
    setSelected(c);
    setData(null);
    await loadCase(c.id);
  };

  const archive = async (session: any, file: File | undefined, decisions: string, tags: string) => {
    if (!file) return flash('صوّر المحضر الموقّع أولًا');
    setBusy(true);
    try {
      const up = await pickAndUpload(file);
      await api.post(`/arb/cases/${selected.id}/sessions/${session.id}/archive`, {
        file_key: up.key,
        file_name: up.name,
        decisions,
        tags,
      });
      await loadCase(selected.id);
      await loadCases();
      flash('أُرشف المحضر وقُفل — يمكن الآن إنشاء الجلسة التالية');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  /** بيانات الترويسة الرسمية (المحكمة/القاضي/الأعضاء) تُحفظ مع المسودة */
  const saveSessionOfficialData = async (
    session: any,
    data: { minute_court: string; minute_judge: string; minute_members: string }
  ) => {
    if (!selected) return;
    setError('');
    try {
      await api.patch(`/arb/cases/${selected.id}/sessions/${session.id}`, data);
      await loadCase(selected.id);
      flash('حُفظت بيانات الترويسة الرسمية');
    } catch (e: any) {
      setError(e?.message || 'تعذّر حفظ بيانات الترويسة');
    }
  };

  /** تغيير ترويسة مسودة من شاشة الجلسات — يُحفظ فورًا مع الجلسة */
  const saveSessionLetterhead = async (session: any, value: string) => {
    if (!selected) return;
    setError('');
    try {
      await api.patch(`/arb/cases/${selected.id}/sessions/${session.id}`, { letterhead: value });
      await loadCase(selected.id);
      flash('حُفظت ترويسة المحضر');
    } catch (e: any) {
      setError(e?.message || 'تعذر حفظ ترويسة المحضر');
    }
  };

  const createSession = async (form: { session_date: string; session_time: string; place: string }) => {
    if (!selected) return { ok: false };
    /* معرّفات ما قبل الطلب: قد يصل الطلب للخادم وينشئ الجلسة ثم ينقطع الرد،
       فنكتشف الجلسة الجديدة بإعادة تحميل الملف قبل إعلان الفشل. */
    const before = new Set<string>((data?.sessions || []).map((s: any) => String(s.id)));
    setBusy(true);
    setError('');
    try {
      const res = await api.post(`/arb/cases/${selected.id}/sessions`, { ...form, letterhead });
      setData(res);
      await loadCases();
      /* المحاضر مرتّبة بـseq تصاعديًا، فالأخيرة هي الجديدة؛ والرسالة تُعرض
         مع زر الفتح في شريط المحضر فلا إشعار ثانٍ مكرر. */
      const created = (res.sessions || [])[(res.sessions || []).length - 1];
      const label = `أُنشئت ${created?.minute_no || 'الجلسة'} — المحضر جاهز للطباعة`;
      return {
        ok: true,
        label,
        url: created?.id
          ? printUrl(`/arb/cases/${selected.id}/print/minutes?session=${created.id}&pages=${pages}&letterhead=${letterhead}`)
          : undefined,
      };
    } catch (e: any) {
      const fresh = await loadCase(selected.id);
      const created = (fresh?.sessions || []).find((s: any) => !before.has(String(s.id)));
      if (created) return {
        ok: true,
        label: `أُنشئت ${created.minute_no || 'الجلسة'} — المحضر جاهز للطباعة`,
        url: printUrl(`/arb/cases/${selected.id}/print/minutes?session=${created.id}&pages=${pages}&letterhead=${letterhead}`),
      };
      setError(e?.message || 'تعذر إنشاء الجلسة');
      return { ok: false };
    } finally {
      setBusy(false);
    }
  };

  const uploadAgreement = async (file: File) => {
    if (!selected) return false;
    setBusy(true);
    setError('');
    try {
      setData(await uploadRequiredDoc('arb-agreement', selected.id, file));
      await loadCases();
      flash('أُرشفت وثيقة اتفاق التحكيم — يمكن الآن إنشاء الجلسة');
      return true;
    } catch (e: any) {
      setError(e?.message || 'تعذر رفع وثيقة اتفاق التحكيم');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const removeDraft = async (session: any) => {
    if (!window.confirm(`حذف مسودة الجلسة ${session.minute_no}؟ يُسجَّل الحذف في سجل التدقيق.`)) return;
    setBusy(true);
    try {
      await api.del(`/arb/cases/${selected.id}/sessions/${session.id}`);
      await loadCase(selected.id);
      await loadCases();
      flash('حُذفت مسودة الجلسة — يمكنك إنشاء الجلسات من جديد');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const lastSession = data?.sessions?.[data.sessions.length - 1];
  /* نفس شرط الخادم (`rules.can_schedule`) بدل إعادة تركيبه من حقول الملف */
  const createBlockedReason = !data?.case
    ? 'جارٍ تحميل ملف القضية…'
    : data.rules && !data.rules.can_schedule
      ? 'وثيقة اتفاق التحكيم غير مرفوعة — ارفعها من البطاقة أعلاه (أو من «بيانات الملف» في نسخة المكتب).'
      : data.case.award_locked
        ? 'الملف مقفل بعد إصدار الحكم — الإنشاء من صلاحية مدير المكتب.'
        : data.rules && !data.rules.last_session_archived
          ? `أرشف المحضر الموقّع للجلسة ${lastSession?.seq ?? ''} قبل إنشاء جلسة جديدة.`
          : '';

  return (
    <section className="card arb-mobile">
      <header className="module-head">
        <h3>قضايا التحكيم</h3>
        <span className="pill">{cases.length}</span>
      </header>
      {error && <div className="alert">{error}</div>}
      {notice && <div className="ok">{notice}</div>}

      {!selected && (
        <ul className="list">
          {cases.length === 0 && <li className="muted">لا توجد قضايا تحكيم مسجلة بعد — تُفتح من نسخة المكتب.</li>}
          {cases.map((c) => (
            <li key={c.id}>
              <button className="arb-mobile-case" onClick={() => open(c)}>
                <div>
                  <strong dir="ltr">{c.case_no}</strong>
                  <span className="muted"> {c.subject}</span>
                  <small className={c.deadline_passed ? 'arb-danger' : 'muted'}>
                    {c.deadline_passed ? `تجاوزت المدة (${c.deadline_due})` : `متبقٍ ${c.days_left} يومًا`}
                  </small>
                </div>
                <span className="pill">{c.status}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <div className="stack-sm">
          <div className="module-head">
            <button className="btn ghost small" onClick={() => { setSelected(null); setData(null); }}>
              ← كل القضايا
            </button>
            <span className="pill">{selected.status}</span>
          </div>
          <h4>
            <span dir="ltr">{selected.case_no}</span> — {selected.subject}
          </h4>
          {!data && <p className="muted small">جارٍ التحميل…</p>}
          {data && (
            <>
              {remaining && (
                <div className={`arb-clock compact${remaining.passed ? ' danger' : ''}`}>
                  <span className="arb-clock-label">مهلة إصدار الحكم</span>
                  <div className="arb-clock-digits" dir="ltr">
                    <span>{remaining.days}<small>يوم</small></span>
                    <span>{String(remaining.hours).padStart(2, '0')}<small>ساعة</small></span>
                    <span>{String(remaining.minutes).padStart(2, '0')}<small>دقيقة</small></span>
                  </div>
                  <span className="arb-clock-note">{remaining.passed ? 'انتهت المدة' : `حتى ${data.deadline.due}`}</span>
                </div>
              )}

              <div className="row-actions">
                <a className="btn ghost small" href={printUrl(`/arb/cases/${selected.id}/print/case`)} target="_blank" rel="noreferrer">
                  🖨 ملف القضية
                </a>
                <a
                  className="btn ghost small"
                  href={printUrl(`/arb/cases/${selected.id}/print/award-final`)}
                  target="_blank"
                  rel="noreferrer"
                >
                  🖨 الحكم
                </a>
              </div>

              <MobileSessionTools
                key={selected.id}
                sessions={data.sessions}
                pages={pages}
                onPagesChange={setPages}
                letterhead={letterhead}
                onLetterheadChange={setLetterhead}
                printHref={(s) =>
                  printUrl(`/arb/cases/${selected.id}/print/minutes?session=${s.id}&pages=${pages}&letterhead=${s.minute_letterhead || letterhead}`)
                }
                updateLetterhead={saveSessionLetterhead}
                updateOfficialData={saveSessionOfficialData}
                dateText={(s) => String(s.session_date || '')}
                emptyText="لا جلسات بعد — أنشئ أول جلسة من الأعلى ويُفتح محضرها للطباعة."
                requiredDoc={{
                  title: 'وثيقة اتفاق التحكيم الموقّعة',
                  hint: 'صوّر الوثيقة أو اخترها من الهاتف؛ تُؤرشف في الملف فورًا ويفتح رفعها إنشاء الجلسات.',
                  uploaded: Boolean(data.case.agreement_file_key),
                  fileName: data.case.agreement_file_name,
                  upload: uploadAgreement,
                  fileLabel: '📷 تصوير/اختيار وثيقة الاتفاق',
                  uploadLabel: 'أرشفة الوثيقة وفتح إنشاء الجلسة',
                }}
                newSession={{
                  create: createSession,
                  canCreate: !createBlockedReason,
                  blockedReason: createBlockedReason,
                  title: clerkMode ? 'إنشاء جلسة تحكيم ومحضرها (أمانة السر)' : 'إنشاء جلسة تحكيم ومحضرها',
                  hint: (
                    <>
                      يُولَّد رقم المحضر تلقائيًا{' '}
                      <b dir="ltr">
                        {data.rules?.next_session_seq ? `${data.case.case_no}-MIN-${data.rules.next_session_seq}` : ''}
                      </b>{' '}
                      بترويسة المكتب، ويُفتح للطباعة والتوقيع فور الإنشاء.
                    </>
                  ),
                  submitLabel: '＋ إنشاء الجلسة وفتح المحضر',
                }}
                signedLabel="عرض المحضر الموقّع"
                signedVisible={(s) => s.status === 'archived_locked'}
                renderSessionFooter={(s) =>
                  s.status === 'archived_locked' ? null : (
                    <div className="stack-sm">
                      <UploadMinutes
                        disabled={busy}
                        onArchive={(file, decisions, tags) => archive(s, file, decisions, tags)}
                      />
                      {clerkMode ? null : (
                        <button className="btn danger small" disabled={busy} onClick={() => removeDraft(s)}>
                          🗑 حذف المسودة
                        </button>
                      )}
                    </div>
                  )
                }
                beforeDocuments={
                  <>
                    {clerkMode && (
                      <p className="muted small">
                        تولّد محضر جلستك بترويسة المكتب وورق مسطر وتطبعه، أو تطبع محضر الجلسة المكلّف بها،
                        وترفع النسخة الموقّعة بعد توقيع الهيئة والأطراف لقفلها بالترتيب، وتضيف مستندات الأطراف
                        مع بيان من قدّمها.
                      </p>
                    )}
                    <div className="row-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                      <h5 style={{ margin: 0 }}>حوافظ المستندات ({data.exhibits.length})</h5>
                      <a
                        className="btn ghost small"
                        href={printUrl(`/arb/cases/${selected.id}/print/exhibits`)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        🖨 كشف المحتويات
                      </a>
                    </div>
                    <ul className="arb-mobile-exhibits">
                      {data.exhibits.map((x: any) => (
                        <li key={x.id}>
                          <div>
                            <b>حافظة {x.folder_no || FOLDER_NO[x.side] || 1} — مستند {x.folder_seq || x.doc_seq}</b>
                            <span> {x.title}</span>
                            <small className="muted"> {SIDE_LABEL[x.side]} — جلسة {x.session_seq}</small>
                          </div>
                          {x.file_key && (
                            <a className="btn ghost small" href={fileUrl(x.file_key)} target="_blank" rel="noreferrer">
                              عرض
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                }
                documents={
                  data.sessions.length > 0
                    ? {
                        endpoint: `/arb/cases/${selected.id}/exhibits`,
                        collapsibleLabel: '＋ تسجيل مستند مقدم في الجلسة',
                        cancelLabel: 'إلغاء',
                        fileLabel: '📷 تصوير/اختيار المستندات (عدة ملفات)',
                        submitLabel: () => 'حفظ المستند',
                        emptyError: 'صوّر أو اختر مستندًا واحدًا على الأقل',
                        disableOnEmpty: false,
                        upload: pickAndUpload,
                        canSubmit: Boolean(chosenSession),
                        fields: (
                          <div className="form-grid">
                            <label>
                              جهة التقديم
                              <select
                                value={exhibitForm.side}
                                onChange={(e) => setExhibitForm({ ...exhibitForm, side: e.target.value })}
                              >
                                <option value="CL">حافظة 1 — المدعي / الطرف الأول</option>
                                <option value="RE">حافظة 2 — المدعى عليه / الطرف الثاني</option>
                                <option value="CO">حافظة 3 — المحكمة</option>
                              </select>
                            </label>
                            <label>
                              الجلسة
                              <select
                                value={chosenSession}
                                onChange={(e) => setExhibitForm({ ...exhibitForm, session_id: e.target.value })}
                              >
                                {data.sessions.map((s: any) => (
                                  <option key={s.id} value={s.id}>
                                    جلسة {s.seq}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label>
                              نوع المستند
                              <select
                                value={exhibitForm.doc_type}
                                onChange={(e) => setExhibitForm({ ...exhibitForm, doc_type: e.target.value })}
                              >
                                {['مذكرة', 'سند رسمي', 'تقرير فني', 'أخرى'].map((t) => (
                                  <option key={t}>{t}</option>
                                ))}
                              </select>
                            </label>
                          </div>
                        ),
                        buildBody: (items) => ({
                          session_id: chosenSession,
                          side: exhibitForm.side,
                          doc_type: exhibitForm.doc_type,
                          items,
                        }),
                        onDone: async (count) => {
                          await loadCase(selected.id);
                          await loadCases();
                          flash(
                            count > 1
                              ? `أُرشف ${count} مستندات بالتسلسل في حافظة الطرف`
                              : 'أُضيف المستند إلى حافظة الطرف'
                          );
                        },
                        onError: setError,
                      }
                    : undefined
                }
              />
            </>
          )}
        </div>
      )}
    </section>
  );
}

function UploadMinutes({
  disabled,
  onArchive,
}: {
  disabled: boolean;
  onArchive: (file: File | undefined, decisions: string, tags: string) => void;
}) {
  const [decisions, setDecisions] = useState('');
  const [tags, setTags] = useState('');
  const [file, setFile] = useState<File | undefined>();
  return (
    <div className="stack-sm">
      <label>
        ملخص قرارات الجلسة
        <textarea rows={2} value={decisions} onChange={(e) => setDecisions(e.target.value)} />
      </label>
      <label>
        وسوم البحث
        <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="خبرة، شاهد، تأجيل…" />
      </label>
      <label className="btn ghost small arb-camera">
        📷 تصوير المحضر الموقّع
        <input
          type="file"
          accept="image/*,application/pdf"
          capture="environment"
          className="hidden-input"
          onChange={(e) => setFile(e.target.files?.[0])}
        />
      </label>
      {file && <span className="small">✓ {file.name}</span>}
      <button className="btn primary small" disabled={disabled || !file} onClick={() => onArchive(file, decisions, tags)}>
        رفع وأرشفة وقفل المحضر
      </button>
    </div>
  );
}

