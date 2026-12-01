/**
 * ملف الموكل الموحّد — GET /api/clients/:id/full
 * يجمع بيانات الموكل وقضاياه ومستنداته وأماناته وحركاته في طلب واحد،
 * مع نفس عزل الصلاحيات المطبّق في CRUD العام (المحامي يرى موكليه فقط).
 */

const fail = (message, status = 400) => Response.json({ error: message }, { status });

export async function handleClientRoutes(ctx) {
  const { env, method, seg, user, perms } = ctx;
  if (seg[1] !== 'clients' || !seg[2] || seg[3] !== 'full') return null;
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
