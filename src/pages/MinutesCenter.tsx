import { useCallback, useEffect, useState } from 'react';
import { api, fileUrl } from '../lib/api';
import { MINUTE_PAGE_OPTIONS, minutePagesLabel } from '../../shared/minute-pages.js';
import { normalizeMinuteLetterhead } from '../../shared/minute-letterheads.js';
import MinuteLetterheadSelect from '../components/MinuteLetterheadSelect';
import MinutePrintPreview from '../components/MinutePrintPreview';
import { useI18n } from '../lib/i18n';

type MinuteRow = {
  module: 'arb' | 'est';
  session_id: string;
  case_id: string;
  case_no: string;
  subject: string;
  seq: number;
  minute_no: string;
  session_date: string;
  session_time: string;
  status: string;
  minutes_file_key: string | null;
  minutes_file_name: string | null;
  minutes_paper_only: number | null;
};

const MODULE_LABEL: Record<string, string> = {
  arb: 'تحكيم',
  est: 'قسمة تركة',
};

/**
 * شاشة واحدة لكل محاضر الجلسات في التحكيم والتركات: توليد المحضر وطباعته
 * بترويسة المكتب، وعرض النسخة الموقّعة المرفوعة. الخادم يحدّ الصفوف بصلاحية
 * الحساب: أمين السر يرى جلسات تكليفه وملفات أمانة سره.
 */
export default function MinutesCenter() {
  const { t } = useI18n();
  const [rows, setRows] = useState<MinuteRow[] | null>(null);
  const [counts, setCounts] = useState({ total: 0, draft: 0, archived: 0 });
  const [pages, setPages] = useState(3);
  const [filter, setFilter] = useState<'all' | 'arb' | 'est'>('all');
  const [letterhead, setLetterhead] = useState('office');
  const [savedDefault, setSavedDefault] = useState(false);
  const [preview, setPreview] = useState<MinuteRow | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const data = await api.get('/minutes');
      setRows(data.items || []);
      setCounts(data.counts || { total: 0, draft: 0, archived: 0 });
    } catch (e: any) {
      setError(e?.message || 'تعذر قراءة المحاضر');
      setRows([]);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /* القالب المفضل للمكتب يظهر جاهزًا قبل التوليد، ويمكن تغييره لهذه الطباعة */
  useEffect(() => {
    api
      .get('/settings/minute-default')
      .then((res: any) => setLetterhead(normalizeMinuteLetterhead(res?.letterhead)))
      .catch(() => undefined);
  }, []);

  const saveDefaultTemplate = async () => {
    setError('');
    try {
      await api.patch('/settings/minute-default', { letterhead });
      setSavedDefault(true);
    } catch (e: any) {
      setError(e?.message || 'تعذّر حفظ القالب الافتراضي');
    }
  };

  const visible = (rows || []).filter((row) => filter === 'all' || row.module === filter);
  /* القالب المختار هنا يتجاوز قالب الجلسة المحفوظ لهذه الطباعة وحدها. */
  const printPath = (row: MinuteRow) =>
    `/${row.module === 'arb' ? 'arb' : 'est'}/cases/${row.case_id}/print/minutes?session=${row.session_id}&pages=${pages}&letterhead=${encodeURIComponent(letterhead)}`;


  return (
    <div className="stack">
      <div className="card">
        <header className="module-head">
          <div>
            <h2>{t('محاضر الجلسات')}</h2>
            <p className="muted small">
              محاضر جلسات التحكيم وقسمة التركات في مكان واحد. يُطبع كل محضر بالترويسة المحفوظة مع جلسته وورق
              مسطر، أو افتح النسخة الموقّعة المرفوعة.
            </p>
          </div>
          <span className="pill">{counts.total}</span>
        </header>

        <div className="row-actions">
          <div className="tabs">
            <button className={`tab${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
              الكل ({counts.total})
            </button>
            <button className={`tab${filter === 'arb' ? ' active' : ''}`} onClick={() => setFilter('arb')}>
              تحكيم
            </button>
            <button className={`tab${filter === 'est' ? ' active' : ''}`} onClick={() => setFilter('est')}>
              قسمة تركة
            </button>
          </div>
          <label className="small">
            عدد صفحات المحضر{' '}
            <select value={pages} onChange={(e) => setPages(Number(e.target.value))}>
              {MINUTE_PAGE_OPTIONS.map((n: number) => (
                <option key={n} value={n}>
                  {minutePagesLabel(n)}
                </option>
              ))}
            </select>
          </label>
          <button className="btn ghost small" onClick={load}>
            ↻ تحديث
          </button>
        </div>

        <div className="minute-template-bar">
          <MinuteLetterheadSelect
            value={letterhead}
            onChange={(value) => {
              setLetterhead(value);
              setSavedDefault(false);
            }}
          />
          <button className="btn ghost small" onClick={saveDefaultTemplate}>
            ★ حفظ كافتراضي
          </button>
          {savedDefault && <span className="pill ok">تم الحفظ</span>}
        </div>

        <p className="muted small">
          مسودات: {counts.draft} · مؤرشفة ومقفلة: {counts.archived}
        </p>
        {error && <div className="alert">{error}</div>}

        {rows && visible.length === 0 && (
          <p className="muted">
            لا محاضر في نطاقك بعد. أنشئ جلسة من ملف التحكيم أو من أمانة سر جلسات التركات ثم ولّد محضرها.
          </p>
        )}

        {visible.length > 0 && (
          <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>الوحدة</th>
                <th>الملف</th>
                <th>المحضر</th>
                <th>تاريخ الجلسة</th>
                <th>الحالة</th>
                <th>الطباعة</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const archived = row.status === 'archived_locked';
                return (
                  <tr key={`${row.module}-${row.session_id}`}>
                    <td>
                      <span className="pill">{MODULE_LABEL[row.module]}</span>
                    </td>
                    <td>
                      <b dir="ltr">{row.case_no}</b>
                      <div className="muted small">{row.subject}</div>
                    </td>
                    <td dir="ltr">{row.minute_no}</td>
                    <td>{row.session_date || '—'}</td>
                    <td>
                      <span className={`pill ${archived ? 'ok' : 'warn'}`}>{archived ? 'مؤرشف ومقفل' : 'مسودة'}</span>
                      {archived && row.minutes_paper_only ? (
                        <span className="pill" title="النسخة المرفوعة ورقة مكتوبة بخط اليد ومصوّرة بالسكانر — لا تحمل بصمة QR مقروءة">
                          نسخة ورقية بلا بصمة
                        </span>
                      ) : null}
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          className="btn gold small"
                          onClick={() => setPreview(row)}
                          title="معاينة المحضر ثم الطباعة أو PDF أو المشاركة"
                        >
                          🖨 توليد وطباعة المحضر
                        </button>
                        {row.minutes_file_key && (
                          <a className="btn ghost small" href={fileUrl(row.minutes_file_key)} target="_blank" rel="noreferrer">
                            عرض الموقّع
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>
      {preview && (
        <MinutePrintPreview
          path={printPath(preview)}
          title={`محضر الجلسة ${preview.minute_no}`}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
