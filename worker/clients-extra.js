/**
 * ملف الموكل الموحّد — GET /api/clients/:id/full
 * يجمع بيانات الموكل وقضاياه ومستنداته وأماناته وحركاته في طلب واحد،
 * مع نفس عزل الصلاحيات المطبّق في CRUD العام (المحامي يرى موكليه فقط).
 */

import { loadClientStatement } from './client-statement.js';
import { tafqit, CURRENCY_WORDS, fmt } from './finance-extra.js';
import { readOffice, letterheadDocumentHtml, htmlResponse, esc } from './letterhead.js';

const fail = (message, status = 400) => Response.json({ error: message }, { status });

export function statementHtml(data, office) {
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

  const movementRow = (m) => `<tr>
        <td>${esc(m.date || '—')}</td>
        <td>${esc(m.case_number || '—')}</td>
        <td>${esc(m.kind || '')}${m.description ? ' — ' + esc(m.description) : ''}</td>
        <td>${esc(m.reference || '—')}</td>
        <td class="num debit">${m.debit ? fmt(m.debit) : '—'}</td>
        <td class="num credit">${m.credit ? fmt(m.credit) : '—'}</td>
        <td class="num">${fmt(m.balance)}</td>
        <td>${esc(m.currency)}</td>
      </tr>`;
  /*
   * جدول واحد لكل الحركات؛ يتولّى مولّد الطباعة تقسيمه صفًّا صفًّا بين صفحات A4
   * ويعيد رأس الجدول والترويسة والتذييل والترقيم في كل صفحة، فلا يُقتطع صف.
   */
  const table = data.movements.length
    ? `<table class="stmt-table">
      <thead><tr><th>التاريخ</th><th>القضية</th><th>البيان</th><th>المرجع</th><th>مدين</th><th>دائن</th><th>الرصيد</th><th>العملة</th></tr></thead>
      <tbody>${data.movements.map(movementRow).join('')}</tbody>
    </table>`
    : '<p class="empty">لا توجد حركات في هذه الفترة.</p>';

  const range = [data.filters.from, data.filters.to].filter(Boolean).join(' — ') || 'كل الفترات';
  const today = new Date().toISOString().slice(0, 10);
  const body = `
    <h2 class="stmt-title">كشف حساب الموكل الشامل</h2>
    <div class="stmt-sub">${esc(data.client.name)} — ${esc(data.client.code || data.client.id.slice(0, 8))}</div>
    <div class="stmt-meta">
      <span>الفترة: ${esc(range)}</span>
      <span>${data.filters.currency ? 'العملة: ' + esc(data.filters.currency) : 'جميع العملات'}</span>
    </div>
    ${cards}
    ${table}
    <div class="sign"><div>المحاسب</div><div>الموكل</div><div>ختم المكتب</div></div>`;

  const extraCss = `
  .doc-body .stmt-title { text-align:center; margin:2mm 0 1mm; font-size:16pt; color:var(--lh-ink); }
  .doc-body .stmt-sub { text-align:center; font-size:10pt; color:#5b6577; margin-bottom:3mm; }
  .doc-body .stmt-meta { display:flex; justify-content:space-between; gap:12px; font-size:9pt; color:#5b6577; border-bottom:.5pt solid #dbe2ef; padding-bottom:2mm; margin-bottom:3mm; }
  .doc-body .sum-card { border:.5pt solid #dbe2ef; border-radius:2mm; padding:2mm 3mm; margin-bottom:2mm; background:#fafbfe; }
  .doc-body .sum-title { font-weight:700; color:var(--lh-ink); margin-bottom:1.4mm; font-size:10pt; }
  .doc-body .sum-grid { display:grid; grid-template-columns:repeat(5, 1fr); gap:2mm; }
  .doc-body .sum-grid span { display:block; color:#5b6577; font-size:7.4pt; margin-bottom:.4mm; }
  .doc-body .sum-grid b { font-size:9pt; color:var(--lh-ink); }
  .doc-body .sum-grid b.due { color:#9a1b1b; }
  .doc-body .tafqit { margin-top:1.4mm; font-size:8pt; color:#5b6577; }
  .doc-body .stmt-table { width:100%; border-collapse:collapse; font-size:8.2pt; margin:0 0 2mm; }
  .doc-body .stmt-table th, .doc-body .stmt-table td { border:.5pt solid #dbe2ef; padding:1mm 1.4mm; vertical-align:top; }
  .doc-body .stmt-table th { background:#f4f7ff; color:var(--lh-ink); font-weight:600; }
  .doc-body .stmt-table td.num { text-align:left; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .doc-body .debit { color:#9a1b1b; }
  .doc-body .credit { color:#17623a; }
  .doc-body .empty { text-align:center; color:#5b6577; }
  .doc-body .sign { display:flex; justify-content:space-between; gap:8mm; margin-top:6mm; font-size:9pt; color:#5b6577; }
  .doc-body .sign div { flex:1; border-top:.5pt dashed #a9b6cf; padding-top:2mm; text-align:center; }`;

  return htmlResponse(
    letterheadDocumentHtml({
      office,
      title: `كشف حساب الموكل — ${data.client.name}`,
      bodyHtml: body,
      reference: data.client.code || '',
      date: today,
      extraCss,
      splitTables: true,
    })
  );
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
