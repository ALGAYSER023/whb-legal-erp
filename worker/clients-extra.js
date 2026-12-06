/**
 * ملف الموكل الموحّد — GET /api/clients/:id/full
 * يجمع بيانات الموكل وقضاياه ومستنداته وأماناته وحركاته في طلب واحد،
 * مع نفس عزل الصلاحيات المطبّق في CRUD العام (المحامي يرى موكليه فقط).
 */

import { loadClientStatement } from './client-statement.js';
import { tafqit, CURRENCY_WORDS, fmt } from './finance-extra.js';
import { readOffice, sheetStyles, letterheadHeader, letterheadFooter, htmlResponse, esc } from './letterhead.js';

const fail = (message, status = 400) => Response.json({ error: message }, { status });

function statementHtml(data, office) {
  const cards = data.currencies.length
    ? data.currencies
        .map(
          (b) => `
      <div class="sum-card">
        <div class="sum-title">${esc(CURRENCY_WORDS[b.currency] || b.currency)} (${esc(b.currency)})</div>
        <div class="sum-grid">
          <div><span>الأتعاب المتفق عليها</span><b>${fmt(b.agreed_fees)}</b></div>
          <div><span>المصروفات القضائية</span><b>${fmt(b.court_expenses)}</b></div>
          <div><span>المقبوضات</span><b>${fmt(b.receipts)}</b></div>
          <div><span>الرصيد المستحق</span><b class="due">${fmt(b.outstanding)}</b></div>
          <div><span>رصيد الأمانات</span><b>${fmt(b.trust_balance)}</b></div>
        </div>
        <div class="tafqit">المستحق كتابةً: ${esc(tafqit(b.outstanding))} ${esc(CURRENCY_WORDS[b.currency] || b.currency)}</div>
      </div>`
        )
        .join('')
    : '<p class="empty">لا توجد حركات مالية مطابقة.</p>';

  const rows = data.movements.length
    ? data.movements
        .map(
          (m) => `
      <tr>
        <td>${esc(m.date || '—')}</td>
        <td>${esc(m.case_number || '—')}</td>
        <td>${esc(m.kind || '')}${m.description ? ' — ' + esc(m.description) : ''}</td>
        <td>${esc(m.reference || '—')}</td>
        <td class="num debit">${m.debit ? fmt(m.debit) : '—'}</td>
        <td class="num credit">${m.credit ? fmt(m.credit) : '—'}</td>
        <td class="num">${fmt(m.balance)}</td>
        <td>${esc(m.currency)}</td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="8" class="empty">لا توجد حركات في هذه الفترة.</td></tr>';

  const range = [data.filters.from, data.filters.to].filter(Boolean).join(' — ') || 'كل الفترات';
  return htmlResponse(`<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>كشف حساب الموكل — ${esc(data.client.name)}</title>
<style>
  ${sheetStyles({ page: 'A4 portrait', office })}
  .sheet { width:210mm; min-height:297mm; padding:12mm; }
  h2 { text-align:center; margin:10px 0 2px; font-size:21px; color:var(--navy); }
  .sub { text-align:center; font-size:11.5px; color:var(--muted); margin-bottom:12px; }
  .meta { display:flex; justify-content:space-between; gap:12px; font-size:11.5px; color:var(--muted); border-bottom:1px solid #dbe2ef; padding-bottom:8px; margin-bottom:12px; }
  .sum-card { border:1px solid #dbe2ef; border-radius:8px; padding:9px 11px; margin-bottom:9px; background:#fafbfe; }
  .sum-title { font-weight:700; color:var(--navy); margin-bottom:6px; font-size:12.5px; }
  .sum-grid { display:grid; grid-template-columns:repeat(5, 1fr); gap:8px; }
  .sum-grid span { display:block; color:var(--muted); font-size:10px; margin-bottom:2px; }
  .sum-grid b { font-size:12px; color:var(--navy); }
  .sum-grid b.due { color:#9a1b1b; }
  .tafqit { margin-top:6px; font-size:10.5px; color:var(--muted); }
  table { width:100%; border-collapse:collapse; font-size:10.5px; margin-top:10px; }
  th, td { border:1px solid #dbe2ef; padding:5px 6px; vertical-align:top; }
  th { background:#f4f7ff; color:var(--navy); font-weight:600; }
  td.num { text-align:left; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .debit { color:#9a1b1b; }
  .credit { color:#17623a; }
  .empty { text-align:center; color:var(--muted); }
  .sign { display:flex; justify-content:space-between; gap:28px; margin-top:26px; font-size:11px; color:var(--muted); }
  .sign div { flex:1; border-top:1px dashed #a9b6cf; padding-top:7px; text-align:center; }
</style></head>
<body>
  <div class="sheet">
    ${letterheadHeader(office)}
    <h2>كشف حساب الموكل الشامل</h2>
    <div class="sub">${esc(data.client.name)} — ${esc(data.client.code || data.client.id.slice(0, 8))}</div>
    <div class="meta">
      <span>الفترة: ${esc(range)}</span>
      <span>${data.filters.currency ? 'العملة: ' + esc(data.filters.currency) : 'جميع العملات'}</span>
      <span>تاريخ الإصدار: ${esc(new Date().toISOString().slice(0, 10))}</span>
    </div>
    ${cards}
    <table>
      <thead><tr><th>التاريخ</th><th>القضية</th><th>البيان</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th><th>العملة</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="sign"><div>المحاسب</div><div>الموكل</div><div>ختم المكتب</div></div>
    ${letterheadFooter(office)}
  </div>
  <div class="actions"><button onclick="window.print()">طباعة كشف الحساب</button></div>
</body></html>`);
}

export async function handleClientRoutes(ctx) {
  const { env, method, seg, user, perms, url } = ctx;
  if (seg[1] !== 'clients' || !seg[2] || seg[3] !== 'statement') {
    if (seg[1] !== 'clients' || !seg[2] || seg[3] !== 'full') return null;
  }

  if (seg[3] === 'statement') {
    if (method !== 'GET') return fail('طريقة الطلب غير مدعومة', 405);
    if (!perms?.canWrite?.('finance')) return fail('لا تملك صلاحية الوصول إلى المالية', 403);
    if (seg[4] && seg[4] !== 'print') return null;
    try {
      const data = await loadClientStatement(env, user, seg[2], url.searchParams);
      if (seg[4] === 'print') return statementHtml(data, await readOffice(env));
      return Response.json(data);
    } catch (error) {
      return fail(error.message || 'تعذر إنشاء كشف الحساب', error.status || 500);
    }
  }

  if (method !== 'GET') return fail('طريقة الطلب غير مدعومة', 405);
  if (!perms?.canWrite?.('clients')) return fail('لا تملك صلاحية الوصول إلى الموكلين', 403);

  const clientId = seg[2];
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  const own = scoped
    ? ' AND (id IN (SELECT client_id FROM cases WHERE assigned_lawyer_id = ?) OR created_by = ?)'
    : '';
  const params = scoped ? [clientId, user.id, user.id] : [clientId];
  const client = await env.DB.prepare(`SELECT * FROM clients WHERE id = ?${own}`).bind(...params).first();
  if (!client) return fail('الموكل غير موجود أو خارج نطاق صلاحيتك', 404);

  const caseScope = scoped ? ' AND assigned_lawyer_id = ?' : '';
  const caseParams = scoped ? [clientId, user.id] : [clientId];

  const [cases, documents, trust, transactions, hearings, poas] = await Promise.all([
    env.DB.prepare(`SELECT * FROM cases WHERE client_id = ?${caseScope} ORDER BY opened_at DESC`).bind(...caseParams).all(),
    env.DB.prepare('SELECT * FROM client_documents WHERE client_id = ? ORDER BY created_at DESC').bind(clientId).all(),
    env.DB.prepare(
      `SELECT direction, currency, SUM(amount) AS total FROM client_trust_transactions
        WHERE client_id = ? GROUP BY direction, currency`
    ).bind(clientId).all(),
    env.DB.prepare('SELECT * FROM client_trust_transactions WHERE client_id = ? ORDER BY txn_date DESC LIMIT 100').bind(clientId).all(),
    env.DB.prepare(
      `SELECT h.*, c.case_number FROM hearings h JOIN cases c ON c.id = h.case_id
        WHERE c.client_id = ?${scoped ? ' AND c.assigned_lawyer_id = ?' : ''}
        ORDER BY h.date DESC LIMIT 50`
    ).bind(...caseParams).all(),
    env.DB.prepare('SELECT * FROM client_poas WHERE client_id = ? ORDER BY issued_at ASC, created_at ASC')
      .bind(clientId)
      .all(),
  ]);

  const caseRows = cases.results || [];
  const balances = {};
  for (const row of trust.results || []) {
    const key = row.currency || 'YER';
    balances[key] = balances[key] || { currency: key, deposits: 0, withdrawals: 0, balance: 0 };
    if (row.direction === 'إيداع') balances[key].deposits += Number(row.total) || 0;
    else balances[key].withdrawals += Number(row.total) || 0;
    balances[key].balance = balances[key].deposits - balances[key].withdrawals;
  }

  return Response.json({
    client,
    cases: caseRows,
    documents: documents.results || [],
    hearings: hearings.results || [],
    poas: poas.results || [],
    trust: {
      balances: Object.values(balances),
      transactions: transactions.results || [],
    },
    summary: {
      open_cases: caseRows.filter((c) => !['منتهية', 'مؤرشفة', 'حكم قطعي'].includes(String(c.status))).length,
      total_cases: caseRows.length,
      total_poas: (poas.results || []).length,
      trust_yer_balance: (balances.YER?.balance || 0),
    },
  });
}
