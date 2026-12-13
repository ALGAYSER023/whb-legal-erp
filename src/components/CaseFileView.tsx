import { useEffect, useMemo, useState } from 'react';
import { api, fileUrl, fmtDate, printUrl } from '../lib/api';
import { useAuth } from '../lib/auth';

type Tab = 'data' | 'poa' | 'sessions' | 'docs' | 'petitions' | 'notes';

const TABS: { key: Tab; label: string }[] = [
  { key: 'data', label: 'بيانات وأطراف' },
  { key: 'poa', label: 'توكيلات' },
  { key: 'sessions', label: 'جلسات ومحاضر' },
  { key: 'docs', label: 'حوافظ/أرشيف' },
  { key: 'petitions', label: 'عرائض/مذكرات' },
  { key: 'notes', label: 'ملاحظات' },
];

export default function CaseFileView({ caseRow, onClose }: { caseRow: any; onClose: () => void }) {
  const { perms } = useAuth();
  const showFinance = Boolean(perms?.modules?.includes('finance'));
  const [tab, setTab] = useState<Tab>('data');
  const [hearings, setHearings] = useState<any[]>([]);
  const [drafts, setDrafts] = useState<any[]>([]);
  const [attachments, setAttachments] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [linkedClientName, setLinkedClientName] = useState<string | null>(null);

  useEffect(() => {
    if (!caseRow?.id) return;
    setLoading(true);
    Promise.all([
      api.get('/hearings?limit=300').then((r: any) => setHearings((r.items || []).filter((h: any) => h.case_id === caseRow.id))).catch(() => setHearings([])),
      api.get('/drafts?limit=300').then((r: any) => setDrafts((r.items || []).filter((d: any) => d.case_id === caseRow.id))).catch(() => setDrafts([])),
      api.get(`/cases/${caseRow.id}/attachments`).then((r: any) => setAttachments(r.items || [])).catch(() => setAttachments([])),
    ]).finally(() => setLoading(false));
  }, [caseRow?.id]);

  const c = caseRow || {};

  useEffect(() => {
    setLinkedClientName(c.client_name || c.client || null);
    if (c.client_name || c.client || !c.client_id) return;
    let cancelled = false;
    api
      .get(`/clients/${c.client_id}`)
      .then((r: any) => {
        if (cancelled) return;
        const name = r?.item?.name || r?.name;
        if (name) setLinkedClientName(String(name));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [c.client_id, c.client_name, c.client]);

  const clientName = linkedClientName || c.client_name || c.client || '—';

  const field = (label: string, value: any) => (
    <div>
      <span className="muted small">{label}</span>
      <p>{value ?? '—'}</p>
    </div>
  );

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal case-file-modal" onClick={(e) => e.stopPropagation()}>
        <header className="module-head">
          <h3>
            ملف القضية — <span dir="ltr">{c.case_number || c.id}</span>
          </h3>
          <button className="btn ghost small" onClick={onClose}>
            إغلاق
          </button>
        </header>

        <div className="tabs case-file-tabs">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`tab${tab === t.key ? ' active' : ''}`}
              onClick={() => setTab(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {loading && <p className="muted small">جارٍ تحميل بيانات الملف…</p>}

        {tab === 'data' && (
          <div className="stack">
            <section className="grid-2">
              <div className="card">
                <h3>بيانات القضية</h3>
                <div className="list">
                  {field('موضوع الدعوى', c.subject)}
                  {field('النوع', c.type)}
                  {field('الحالة', c.status)}
                  {field('الموكل', clientName)}
                  {field('مركز الموكل', c.client_capacity)}
                  {field('اسم الخصم', c.opponent_name)}
                  {field('صفة الخصم', c.opponent_capacity)}
                  {field('المحامي المسؤول', c.assigned_lawyer_name || c.assigned_lawyer_id)}
                  {field('تاريخ الفتح', fmtDate(c.opened_at))}
                  {field('الجلسة القادمة', fmtDate(c.next_hearing))}
                </div>
              </div>
              <div className="card">
                <h3>الجهة المنظورة</h3>
                <div className="list">
                  {field('الجهة', c.venue_entity || c.court)}
                  {field('المحافظة', c.venue_governorate)}
                  {field('الشعبة/القسم', c.venue_branch || c.court_section)}
                  {field('نوع المحكمة', c.court_type)}
                  {field('رقم cause بالنيابة', c.prosecution_case_no)}
                  {field('رقم محضر الشرطة', c.police_report_no)}
                </div>
                {showFinance && (
                  <div className="list">
                    <h3>الأتعاب</h3>
                    {field('نوع الاتفاق', c.fee_mode)}
                    {field('إجمالي الاتفاق', c.fee_total)}
                    {field('المدفوع', c.fee_paid)}
                    {field('عملة', c.fee_currency)}
                    {field('قيمة الجلسة', c.session_fee)}
                  </div>
                )}
              </div>
            </section>
            {c.prior_actions && (
              <section className="card">
                <h3>الإجراءات السابقة</h3>
                <p className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{c.prior_actions}</p>
              </section>
            )}
          </div>
        )}

        {tab === 'poa' && (
          <section className="card">
            <h3>توكيلات القضية</h3>
            <div className="list">
              {field('رقم الوكالة', c.poa_number)}
              {field('تاريخ الوكالة', c.poa_issued_at)}
            </div>
            {c.poa_file_key && (
              <a className="btn ghost small" href={fileUrl(c.poa_file_key)} target="_blank" rel="noreferrer">
                فتح ملف الوكالة
              </a>
            )}
            {!c.poa_number && !c.poa_file_key && <p className="muted small">لا توكيلات مسجّلة.</p>}
          </section>
        )}

        {tab === 'sessions' && (
          <section className="card">
            <h3>جلسات ومحاضر</h3>
            {hearings.length === 0 && <p className="muted">لا جلسات مسجّلة.</p>}
            <ul className="list">
              {hearings.map((h) => (
                <li key={h.id}>
                  <div>
                    <strong>{fmtDate(h.date)}{h.time ? ` · ${h.time}` : ''}</strong>
                    <span className="muted small"> {h.status} — {h.decision || ''}</span>
                    {h.minutes_key && (
                      <a className="link small" href={fileUrl(h.minutes_key)} target="_blank" rel="noreferrer">
                        {' '}محضر
                      </a>
                    )}
                  </div>
                  <span className="pill">{h.judge_name || '—'}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === 'docs' && (
          <section className="card">
            <header className="module-head">
              <h3>حوافظ وأرشيف المستندات</h3>
              <a className="btn ghost small" href={printUrl(`/cases/${c.id}/attachments/print`)} target="_blank" rel="noreferrer">
                طباعة كشف المحتويات
              </a>
            </header>
            {attachments.length === 0 && <p className="muted">لا مستندات.</p>}
            <ul className="client-archive-list">
              {attachments.map((a) => (
                <li key={a.id}>
                  <span className="pill">{a.category || 'مستند'}</span>
                  <div className="client-archive-body">
                    <strong>{a.title}</strong>
                    <span className="muted small">{a.file_name || ''}</span>
                  </div>
                  {a.file_key && (
                    <a className="btn ghost small" href={fileUrl(a.file_key)} target="_blank" rel="noreferrer">
                      عرض
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === 'petitions' && (
          <section className="card">
            <h3>عرائض ومذكرات</h3>
            {drafts.length === 0 && <p className="muted">لا عرائض أو مذكرات.</p>}
            <ul className="list">
              {drafts.map((d) => (
                <li key={d.id}>
                  <div>
                    <strong>{d.title || d.subject || 'مسودة'}</strong>
                    <span className="muted small"> {d.status || ''}</span>
                  </div>
                  <span className="pill">{fmtDate(d.created_at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === 'notes' && (
          <section className="card">
            <h3>ملاحظات</h3>
            <p className="muted small" style={{ whiteSpace: 'pre-wrap' }}>{c.notes || 'لا ملاحظات.'}</p>
            {Array.isArray(c.prior_actions_list) && c.prior_actions_list.length > 0 && (
              <>
                <h3>أوليات</h3>
                <ul className="list">
                  {c.prior_actions_list.map((p: any) => (
                    <li key={p.id}>{p.entity} — {p.summary}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}