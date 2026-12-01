/**
 * القضايا — المسارات المخصّصة فوق CRUD العام:
 * - معاينة رقم القضية ورقم الوكالة التسلسليين (قضايا + أرشيف).
 * - الأتعاب المتشعبة: أقساط عقد المقاولة وأتعاب الجلسات وسدادها بسند قبض.
 *
 * كل الحسابات محلية داخل D1، فتعمل دون إنترنت، والترويسة تُقرأ من إعدادات
 * المكتب عند طباعة السند (finance-extra) لا من قيم ثابتة.
 */

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const nowIso = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

const CURRENCY_CODES = new Set(['YER', 'SAR', 'USD']);

/** أعلى رقم لاحقة مسجّل لبادئة معيّنة في عمود نصي */
async function maxSuffix(env, table, column, prefix) {
  try {
    const row = await env.DB.prepare(
      `SELECT MAX(CAST(substr("${column}", ?) AS INTEGER)) AS n FROM "${table}" WHERE "${column}" LIKE ?`
    )
      .bind(prefix.length + 1, `${prefix}%`)
      .first();
    return Number(row?.n) || 0;
  } catch {
    return 0;
  }
}

/**
 * رقم القضية التالي — أعلى رقم موجود في جدول القضايا أو في أرشيف القضايا القديم،
 * أيًا كان مصدره، ثم يزيد واحدًا. التسلسل سنوي بادئة WHB-YYYY-.
 */
export async function nextCaseNumber(env, year = new Date().getFullYear()) {
  const prefix = `WHB-${year}-`;
  const candidates = await Promise.all([
    maxSuffix(env, 'cases', 'case_number', prefix),
    maxSuffix(env, 'archive_documents', 'court_case_no', prefix),
    maxSuffix(env, 'archive_documents', 'case_ref', prefix),
  ]);
  const next = Math.max(0, ...candidates) + 1;
  return `${prefix}${String(next).padStart(4, '0')}`;
}

/** رقم الوكالة التالي — أعلى رقم وكالة مسجّل في القضايا ثم في أرشيف المستندات */
export async function nextPoaNumber(env, year = new Date().getFullYear()) {
  const prefix = `POA-${year}-`;
  const candidates = await Promise.all([
    maxSuffix(env, 'cases', 'poa_number', prefix),
    maxSuffix(env, 'archive_documents', 'case_ref', prefix),
    maxSuffix(env, 'client_poas', 'poa_number', prefix),
  ]);
  const next = Math.max(0, ...candidates) + 1;
  return `${prefix}${String(next).padStart(4, '0')}`;
}

/** رمز الموكل التسلسلي المستمر CLT-0001 — من أعلى رمز مسجّل في جدول الموكلين */
export async function nextClientCode(env) {
  const prefix = 'CLT-';
  const next = (await maxSuffix(env, 'clients', 'code', prefix)) + 1;
  return `${prefix}${String(next).padStart(4, '0')}`;
}

function cleanInstallments(input) {
  if (!Array.isArray(input)) return [];
  return input
    .slice(0, 60)
    .map((raw, i) => ({
      id: text(raw?.id, 100) || null,
      seq: i + 1,
      label: text(raw?.label, 120) || (i === 0 ? 'المقدم' : `القسط ${i + 1}`),
      amount: Math.max(0, num(raw?.amount)),
      due_date: text(raw?.due_date, 10) || null,
      condition: text(raw?.condition, 300) || null,
    }))
    .filter((row) => row.amount > 0 || row.due_date || row.condition);
}

async function loadCase(env, id) {
  return env.DB.prepare(
    `SELECT id, case_number, subject, client_id, fee_mode, fee_stage, fee_currency,
            fee_total, fee_paid, session_fee, poa_number
       FROM cases WHERE id = ?`
  )
    .bind(id)
    .first();
}

async function ensureFinance(perms) {
  return perms?.modules?.includes('finance') && perms?.canWrite?.('finance');
}

/** يقيّد الحالة إلى مالك القضية عند المحامي/المتدرب */
async function caseInScope(env, id, user) {
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  return env.DB.prepare(
    `SELECT c.id FROM cases c WHERE c.id = ?${scoped ? ' AND c.assigned_lawyer_id = ?' : ''}`
  )
    .bind(...(scoped ? [id, user.id] : [id]))
    .first();
}

/** سند قبض للأتعاب — يربط القسط/الجلسة بحركة مالية قابلة للطباعة */
async function receiptFor(env, user, row, { amount, currency, note, clientId, caseId, reference }) {
  const txnId = uuid();
  const at = nowIso();
  await env.DB.prepare(
    `INSERT INTO finance_transactions
       (id, direction, kind, case_id, client_id, amount, currency, method, reference, txn_date, note, created_by, created_at)
     VALUES (?, 'قبض', 'أتعاب قضية', ?, ?, ?, ?, 'نقدًا', ?, ?, ?, ?, ?)`
  )
    .bind(
      txnId,
      caseId,
      clientId,
      amount,
      currency,
      reference || `RCP-${String(row.id).slice(0, 8)}`,
      at.slice(0, 10),
      note,
      user.id,
      at
    )
    .run();
  return txnId;
}

export async function handleCaseExtraRoutes({ request, env, method, seg, user, perms, sameOrigin }) {
  if (seg[1] !== 'cases') return null;
  if (!perms.modules.includes('cases') && !perms.modules.includes('documents')) {
    return fail('لا تملك صلاحية القضايا', 403);
  }
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  /* ---- معاينة الرقم التسلسلي قبل الحفظ ---- */
  if (seg[2] === 'number-preview' && method === 'GET') {
    if (!perms.canWrite('cases')) return fail('لا تملك صلاحية إضافة القضايا', 403);
    const year = new Date().getFullYear();
    return ok({ year, case_number: await nextCaseNumber(env, year) });
  }
  if (seg[2] === 'poa-number-preview' && method === 'GET') {
    if (!perms.canWrite('cases')) return fail('لا تملك صلاحية إضافة القضايا', 403);
    const year = new Date().getFullYear();
    return ok({ year, poa_number: await nextPoaNumber(env, year) });
  }

  const id = seg[2];
  if (!id) return null;
  const caseRow = await loadCase(env, id);
  if (!caseRow) return fail('القضية غير موجودة', 404);
  if (!(await caseInScope(env, id, user))) return fail('القضية خارج نطاق صلاحيتك', 404);

  /* ---- الأوليات والإجراءات السابقة المتعددة مع مرفقاتها ---- */
  if (seg[3] === 'prior-actions') {
    if (method === 'GET') {
      const rows = await env.DB.prepare(
        'SELECT * FROM case_prior_actions WHERE case_id = ? ORDER BY action_date ASC, created_at ASC LIMIT 300'
      )
        .bind(id)
        .all();
      return ok({ items: rows.results || [] });
    }
    if (method === 'POST') {
      if (!perms.canWrite('cases')) return fail('لا تملك صلاحية تعديل القضية', 403);
      const body = await request.json().catch(() => ({}));
      const entity = text(body.entity, 160);
      if (!entity) return fail('جهة الأولية مطلوبة', 400);
      const rowId = uuid();
      const at = nowIso();
      await env.DB.prepare(
        `INSERT INTO case_prior_actions
           (id, case_id, entity, action_date, summary, file_key, file_name, file_mime, file_size, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          rowId,
          id,
          entity,
          text(body.action_date, 10) || null,
          text(body.summary, 4000) || null,
          text(body.file_key, 500) || null,
          text(body.file_name, 300) || null,
          text(body.file_mime, 120) || null,
          Math.max(0, num(body.file_size)),
          user.id,
          at
        )
        .run();
      const row = await env.DB.prepare('SELECT * FROM case_prior_actions WHERE id = ?').bind(rowId).first();
      return ok({ item: row }, 201);
    }
    if (method === 'DELETE' && seg[4]) {
      if (!perms.canWrite('cases')) return fail('لا تملك صلاحية تعديل القضية', 403);
      await env.DB.prepare('DELETE FROM case_prior_actions WHERE id = ? AND case_id = ?').bind(seg[4], id).run();
      return ok({ ok: true });
    }
    return fail('طريقة الطلب غير مدعومة', 405);
  }

  /* ---- قراءة خطة الأتعاب: أقساط + أتعاب جلسات + جلسات القضية ---- */
  if (seg[3] === 'fees' && method === 'GET') {
    if (!perms.modules.includes('finance')) return fail('الاطلاع على الأتعاب متاح للمدير أو المحاسب', 403);
    const [installments, sessionFees, hearings] = await Promise.all([
      env.DB.prepare('SELECT * FROM case_installments WHERE case_id = ? ORDER BY seq ASC, created_at ASC')
        .bind(id)
        .all(),
      env.DB.prepare('SELECT * FROM case_session_fees WHERE case_id = ? ORDER BY session_date ASC, created_at ASC')
        .bind(id)
        .all(),
      env.DB.prepare(
        `SELECT id, date, status, decision FROM hearings WHERE case_id = ? ORDER BY date ASC, created_at ASC`
      )
        .bind(id)
        .all(),
    ]);
    const rows = installments.results || [];
    const fees = sessionFees.results || [];
    const paidInstallments = rows.filter((r) => Number(r.paid)).reduce((s, r) => s + num(r.amount), 0);
    const paidSessions = fees.filter((r) => Number(r.paid)).reduce((s, r) => s + num(r.amount), 0);
    const planned = rows.reduce((s, r) => s + num(r.amount), 0);
    return ok({
      case: caseRow,
      installments: rows,
      session_fees: fees,
      hearings: hearings.results || [],
      totals: {
        planned,
        paid_installments: paidInstallments,
        remaining_installments: Math.max(0, planned - paidInstallments),
        session_total: fees.reduce((s, r) => s + num(r.amount), 0),
        session_paid: paidSessions,
        session_remaining: Math.max(0, fees.reduce((s, r) => s + num(r.amount), 0) - paidSessions),
      },
    });
  }

  /* ---- حفظ خطة الأتعاب (أقساط عقد المقاولة وأتعاب الجلسات) ---- */
  if (seg[3] === 'fees' && (method === 'PUT' || method === 'PATCH')) {
    if (!(await ensureFinance(perms))) return fail('تعديل الأتعاب متاح للمدير أو المحاسب', 403);
    if (!perms.canEdit) return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);
    const body = await request.json().catch(() => ({}));
    const currency = CURRENCY_CODES.has(String(body.currency)) ? String(body.currency) : caseRow.fee_currency || 'YER';
    const installments = cleanInstallments(body.installments);
    const at = nowIso();
    await env.DB.prepare(
      `UPDATE cases SET fee_mode = ?, fee_stage = ?, fee_currency = ?, session_fee = ?, fee_total = ?
        WHERE id = ?`
    )
      .bind(
        ['عقد مقاولة', 'أتعاب بالجلسة'].includes(String(body.fee_mode)) ? String(body.fee_mode) : caseRow.fee_mode,
        text(body.fee_stage, 80) || null,
        currency,
        Math.max(0, num(body.session_fee)),
        Math.max(0, num(body.fee_total)),
        id
      )
      .run();

    const existing = await env.DB.prepare('SELECT id, paid FROM case_installments WHERE case_id = ?').bind(id).all();
    const existingRows = existing.results || [];
    const keep = new Set(installments.map((r) => r.id).filter(Boolean));
    for (const row of existingRows) {
      if (keep.has(row.id) || Number(row.paid)) continue; // المسدّد لا يُحذف حتى يبقى سنده
      await env.DB.prepare('DELETE FROM case_installments WHERE id = ? AND case_id = ?').bind(row.id, id).run();
    }
    for (const row of installments) {
      const owned = row.id ? existingRows.find((r) => r.id === row.id) : null;
      if (owned) {
        await env.DB.prepare(
          `UPDATE case_installments SET seq = ?, label = ?, amount = ?, due_date = ?, condition = ?, updated_at = ?
            WHERE id = ? AND case_id = ?`
        )
          .bind(row.seq, row.label, row.amount, row.due_date, row.condition, at, row.id, id)
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO case_installments (id, case_id, seq, label, amount, due_date, condition, paid, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
          .bind(uuid(), id, row.seq, row.label, row.amount, row.due_date, row.condition, at, at)
          .run();
      }
    }

    const sessionItems = Array.isArray(body.sessions) ? body.sessions.slice(0, 300) : [];
    for (const item of sessionItems) {
      const hearingId = text(item?.hearing_id, 100) || null;
      const amount = Math.max(0, num(item?.amount));
      const sessionDate = text(item?.date, 10) || null;
      const note = text(item?.note, 300) || null;
      const existingFee = await env.DB.prepare(
        'SELECT id, paid FROM case_session_fees WHERE case_id = ? AND (hearing_id = ? OR (hearing_id IS NULL AND id = ?))'
      )
        .bind(id, hearingId, text(item?.id, 100))
        .first();
      if (existingFee) {
        if (Number(existingFee.paid)) continue; // لا يُعاد ضبط جلسة مدفوعة
        await env.DB.prepare(
          'UPDATE case_session_fees SET amount = ?, session_date = ?, note = ?, updated_at = ? WHERE id = ? AND case_id = ?'
        )
          .bind(amount, sessionDate, note, at, existingFee.id, id)
          .run();
      } else if (amount > 0) {
        await env.DB.prepare(
          `INSERT INTO case_session_fees (id, case_id, hearing_id, session_date, amount, paid, note, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
          .bind(uuid(), id, hearingId, sessionDate, amount, note, at, at)
          .run();
      }
    }
    return ok({ ok: true });
  }

  /* ---- سداد قسط: يُنشئ سند قبض قابلًا للطباعة ---- */
  if (seg[3] === 'installments' && seg[4] && seg[5] === 'pay' && method === 'POST') {
    if (!(await ensureFinance(perms))) return fail('سداد الأقساط متاح للمدير أو المحاسب', 403);
    const row = await env.DB.prepare('SELECT * FROM case_installments WHERE id = ? AND case_id = ?')
      .bind(seg[4], id)
      .first();
    if (!row) return fail('القسط غير موجود', 404);
    if (Number(row.paid)) return fail('القسط مسدّد مسبقًا', 409);
    const currency = caseRow.fee_currency || 'YER';
    const txnId = await receiptFor(env, user, row, {
      amount: num(row.amount),
      currency,
      note: `سداد ${row.label}${row.condition ? ` — ${row.condition}` : ''} — القضية ${caseRow.case_number}`,
      clientId: caseRow.client_id,
      caseId: id,
      reference: `RCP-${caseRow.case_number}-${row.seq}`,
    });
    const at = nowIso();
    await env.DB.prepare(
      'UPDATE case_installments SET paid = 1, paid_at = ?, transaction_id = ?, updated_at = ? WHERE id = ? AND case_id = ?'
    )
      .bind(at, txnId, at, row.id, id)
      .run();
    return ok({ ok: true, transaction_id: txnId, receipt_url: `/api/finance/transactions/${txnId}/voucher` });
  }

  /* ---- سداد أتعاب جلسة ---- */
  if (seg[3] === 'session-fees' && seg[4] && seg[5] === 'pay' && method === 'POST') {
    if (!(await ensureFinance(perms))) return fail('سداد أتعاب الجلسات متاح للمدير أو المحاسب', 403);
    const row = await env.DB.prepare('SELECT * FROM case_session_fees WHERE id = ? AND case_id = ?')
      .bind(seg[4], id)
      .first();
    if (!row) return fail('أتعاب الجلسة غير موجودة', 404);
    if (Number(row.paid)) return fail('أتعاب الجلسة مسدّدة مسبقًا', 409);
    const currency = caseRow.fee_currency || 'YER';
    const txnId = await receiptFor(env, user, row, {
      amount: num(row.amount),
      currency,
      note: `أتعاب جلسة ${row.session_date || ''} — القضية ${caseRow.case_number}`,
      clientId: caseRow.client_id,
      caseId: id,
      reference: `RCP-SES-${caseRow.case_number}`,
    });
    const at = nowIso();
    await env.DB.prepare(
      'UPDATE case_session_fees SET paid = 1, paid_at = ?, transaction_id = ?, updated_at = ? WHERE id = ? AND case_id = ?'
    )
      .bind(at, txnId, at, row.id, id)
      .run();
    return ok({ ok: true, transaction_id: txnId, receipt_url: `/api/finance/transactions/${txnId}/voucher` });
  }

  return null;
}
