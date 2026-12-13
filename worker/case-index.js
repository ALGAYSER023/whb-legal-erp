/**
 * كشف محتويات مستندات القضية العادية — ورقة A4 مرقمة تُقدَّم للمحكمة.
 * تربط كل مستند برقم القضية وصفة الطرف (مدعي/مدعى عليه/محكمة) والترتيب التسلسلي،
 * على غرار كشوف حوافظ التحكيم والورثة.
 */
import { readOffice, sheetStyles, letterheadHeader, letterheadFooter, esc } from './letterhead.js';

const PARTY_META = {
  client: { folder: 1, fallback: 'مدعي' },
  opponent: { folder: 2, fallback: 'مدعى عليه' },
  court: { folder: 3, fallback: 'المحكمة' },
};

function partyOf(row) {
  const raw = String(row.party || '').toLowerCase();
  return PARTY_META[raw] ? raw : 'client';
}

function capacityOf(caseRow, party) {
  if (party === 'client') return caseRow.client_capacity || PARTY_META.client.fallback;
  if (party === 'opponent') return caseRow.opponent_capacity || PARTY_META.opponent.fallback;
  return 'المحكمة';
}

export async function printCaseDocumentsIndex(env, caseId, user, { party = '' } = {}) {
  const scoped = user?.role === 'lawyer' || user?.role === 'trainee';
  const caseRow = await env.DB.prepare(
    `SELECT c.*, cl.name AS client_name, cl.code AS client_code
       FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id
      WHERE c.id = ?${scoped ? ' AND c.assigned_lawyer_id = ?' : ''}`
  )
    .bind(...(scoped ? [caseId, user.id] : [caseId]))
    .first();
  if (!caseRow) return null;

  const docs = await env.DB.prepare(
    `SELECT id, title, description, category, file_name, created_at, party, doc_seq, session_date
       FROM case_documents WHERE case_id = ?
      ORDER BY CASE party WHEN 'client' THEN 1 WHEN 'opponent' THEN 2 WHEN 'court' THEN 3 ELSE 4 END,
               COALESCE(doc_seq, 999999), created_at ASC
      LIMIT 500`
  )
    .bind(caseId)
    .all();
  const all = (docs.results || []).map((row) => ({ ...row, partyKey: partyOf(row) }));
  const wanted = PARTY_META[party] ? party : '';
  const rows = wanted ? all.filter((row) => row.partyKey === wanted) : all;
  const office = await readOffice(env);
  const caseNo = caseRow.case_number || '—';
  const sections = ['client', 'opponent', 'court']
    .filter((key) => !wanted || key === wanted)
    .map((key) => ({ key, docs: rows.filter((row) => row.partyKey === key) }))
    .filter((group) => group.docs.length > 0);

  const tableOf = (group) => `
    <table class="kv ex-table">
      <thead><tr>
        <th>م</th><th>رقم المستند</th><th>صفة الطرف / الحافظة</th><th>عنوان المستند</th>
        <th>التصنيف</th><th>تاريخ الجلسة</th><th>تاريخ الإرفاق</th><th>ملاحظات</th>
      </tr></thead>
      <tbody>${group.docs
        .map(
          (row, i) => `<tr>
            <td>${i + 1}</td>
            <td>${esc(row.doc_seq || i + 1)}</td>
            <td>${esc(`${capacityOf(caseRow, group.key)} — حافظة ${PARTY_META[group.key].folder}`)}</td>
            <td>${esc(row.title || row.file_name || '')}</td>
            <td>${esc(row.category || '—')}</td>
            <td>${esc(row.session_date || '—')}</td>
            <td>${esc(String(row.created_at || '').slice(0, 10))}</td>
            <td>${esc(row.description || '')}</td>
          </tr>`
        )
        .join('')}</tbody>
    </table>`;

  const bodyHtml = `
    <p>بيان بمحتويات مستندات القضية رقم <b>${esc(caseNo)}</b>${caseRow.court_case_no ? ` (رقم المحكمة: <b>${esc(caseRow.court_case_no)}</b>)` : ''} بشأن: ${esc(caseRow.subject || '—')}.</p>
    <table class="kv">
      <tr><th>رقم القضية</th><td>${esc(caseNo)}</td></tr>
      <tr><th>المحكمة / الجهة</th><td>${esc(caseRow.venue_entity || caseRow.court || '—')}</td></tr>
      <tr><th>الموكل وصفته</th><td>${esc([caseRow.client_name, capacityOf(caseRow, 'client')].filter(Boolean).join(' — '))}</td></tr>
      <tr><th>الخصم وصفته</th><td>${esc([caseRow.opponent_name, capacityOf(caseRow, 'opponent')].filter(Boolean).join(' — ') || '—')}</td></tr>
      <tr><th>إجمالي المستندات</th><td>${esc(String(rows.length))}</td></tr>
    </table>
    ${sections
      .map(
        (group) => `<div class="arb-section">
          <h3>حافظة رقم ${PARTY_META[group.key].folder} — ${esc(capacityOf(caseRow, group.key))}
            <span style="font-weight:400">(${group.docs.length} مستند)</span>
          </h3>
          ${tableOf(group)}
        </div>`
      )
      .join('')}
    ${rows.length === 0 ? '<p class="muted">— لا مستندات في هذه القضية بعد —</p>' : ''}
    <div class="sig-grid">
      <div>أمين السر / معدّ الكشف</div>
      <div>توقيع وختم المكتب</div>
    </div>`;

  const title = wanted ? `كشف محتويات حافظة ${capacityOf(caseRow, wanted)}` : 'كشف محتويات مستندات القضية';
  const ref = wanted ? `${caseNo} — حافظة ${PARTY_META[wanted].folder}` : caseNo;

  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8">
  <title>${esc(title)} — ${esc(caseNo)}</title>
  <style>${sheetStyles({ page: 'A4 portrait', office })}
    .kv { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
    .kv th, .kv td { border: 1px solid #dbe2ef; padding: 6px 8px; text-align: right; }
    .kv th { background: #f3f6fc; color: var(--navy); font-weight: 600; }
    .arb-section { margin: 14px 0; }
    .arb-section h3 { font-size: 13.5px; color: var(--navy); margin: 0 0 6px; border-bottom: 1px solid #e3e8f2; padding-bottom: 4px; }
    .sig-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 20px 26px; margin-top: 36px; }
    .sig-grid div { border-top: 1px dashed #a9b6cf; padding-top: 8px; text-align: center; font-size: 12px; color: var(--muted); min-height: 54px; }
    .doc-title { text-align: center; margin: 6px 0 12px; }
    .doc-title h1 { font-size: 19px; margin: 0 0 4px; color: var(--navy); }
    .doc-title span { font-size: 12px; color: var(--muted); }
    .print-actions button { padding: 8px 18px; font-size: 13px; cursor: pointer; }
    @media print { .print-actions { display: none; } }
    .ex-table th { width: auto !important; white-space: nowrap; }
    .ex-table td { font-size: 11.5px; }
    .ex-table tr { break-inside: avoid; }
  </style></head><body>
  <div class="sheet">
    ${letterheadHeader(office)}
    <div class="doc-title"><h1>${esc(title)}</h1><span>${esc(ref)} — ${esc(new Date().toISOString().slice(0, 10))}</span></div>
    <div class="doc-body">${bodyHtml}</div>
    ${letterheadFooter(office)}
  </div>
  <div class="print-actions" style="text-align:center;margin:16px"><button onclick="window.print()">🖨 طباعة الكشف</button></div>
  </body></html>`;
}
