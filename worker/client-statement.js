/**
 * كشف حساب الموكل الشامل.
 *
 * يجمع أتعاب القضايا (case_fee_schedules المبنية على case_installments)،
 * وأتعاب الجلسات عند غياب جدول الأقساط، وحركات finance_transactions،
 * وأمانات client_trust_transactions المنفصلة. كل الحسابات تجري لكل عملة
 * على حدة، مع عزل الإسناد للمحامي والمتدرب في طبقة الاستعلام.
 */

const CURRENCY_CODES = new Set(['YER', 'USD', 'SAR', 'LYD']);
const CURRENCY_NAMES = { YER: 'ريال يمني', USD: 'دولار أمريكي', SAR: 'ريال سعودي', LYD: 'دينار ليبي' };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const day = (value) => String(value || '').slice(0, 10);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

function filtersFrom(params) {
  const caseId = text(params.get('case_id'), 80);
  const currency = text(params.get('currency'), 8).toUpperCase();
  const from = text(params.get('from'), 10);
  const to = text(params.get('to'), 10);
  if (currency && !CURRENCY_CODES.has(currency)) throw bad('عملة غير مدعومة');
  if ((from && !DATE_RE.test(from)) || (to && !DATE_RE.test(to))) throw bad('نطاق التاريخ غير صالح');
  if (from && to && from > to) throw bad('تاريخ البداية بعد تاريخ النهاية');
  return { caseId, currency, from, to };
}

function within(date, from, to) {
  const value = day(date);
  if (from && value < from) return false;
  if (to && value > to) return false;
  return true;
}

const blankBucket = (currency) => ({
  currency,
  opening_balance: 0,
  period_debit: 0,
  period_credit: 0,
  agreed_fees: 0,
  court_expenses: 0,
  receipts: 0,
  outstanding: 0,
  trust_opening: 0,
  trust_deposits: 0,
  trust_withdrawals: 0,
  trust_balance: 0,
});

export async function loadClientStatement(env, user, clientId, params) {
  const filters = filtersFrom(params);
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  const own = scoped
    ? ' AND (id IN (SELECT client_id FROM cases WHERE assigned_lawyer_id = ?) OR created_by = ?)'
    : '';
  const client = await env.DB.prepare(`SELECT * FROM clients WHERE id = ?${own}`)
    .bind(clientId, ...(scoped ? [user.id, user.id] : []))
    .first();
  if (!client) throw bad('الموكل غير موجود أو خارج نطاق صلاحيتك', 404);

  let caseSql = 'SELECT id, case_number, subject, status, fee_total, fee_currency, fee_mode, opened_at FROM cases WHERE client_id = ?';
  const caseParams = [clientId];
  if (filters.caseId) {
    caseSql += ' AND id = ?';
    caseParams.push(filters.caseId);
  }
  if (scoped) {
    caseSql += ' AND assigned_lawyer_id = ?';
    caseParams.push(user.id);
  }
  const cases = (await env.DB.prepare(`${caseSql} ORDER BY opened_at ASC`).bind(...caseParams).all()).results || [];
  if (filters.caseId && !cases.length) throw bad('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
  const caseIds = cases.map((row) => row.id);
  const caseById = Object.fromEntries(cases.map((row) => [row.id, row]));

  const scheduleWhere = ['s.client_id = ?'];
  const scheduleParams = [clientId];
  if (filters.caseId) {
    scheduleWhere.push('s.case_id = ?');
    scheduleParams.push(filters.caseId);
  }
  if (filters.currency) {
    scheduleWhere.push('s.currency = ?');
    scheduleParams.push(filters.currency);
  }
  const schedules = (
    await env.DB.prepare(
      `SELECT s.id, s.case_id, s.label, s.amount, s.due_date, s.created_at, s.paid,
              s.currency, s.case_number
         FROM case_fee_schedules s
        WHERE ${scheduleWhere.join(' AND ')}
        ORDER BY s.due_date ASC, s.seq ASC`
    )
      .bind(...scheduleParams)
      .all()
  ).results || [];

  const sessionWhere = ['c.client_id = ?'];
  const sessionParams = [clientId];
  if (filters.caseId) {
    sessionWhere.push('c.id = ?');
    sessionParams.push(filters.caseId);
  }
  if (filters.currency) {
    sessionWhere.push('c.fee_currency = ?');
    sessionParams.push(filters.currency);
  }
  const sessionFees = (
    await env.DB.prepare(
      `SELECT f.id, f.case_id, f.session_date, f.amount, f.created_at, f.note,
              c.case_number, c.fee_currency AS currency
         FROM case_session_fees f
         JOIN cases c ON c.id = f.case_id
        WHERE ${sessionWhere.join(' AND ')}
        ORDER BY f.session_date ASC, f.created_at ASC`
    )
      .bind(...sessionParams)
      .all()
  ).results || [];

  const txWhere = [
    '(t.client_id = ? OR t.case_id IN (SELECT id FROM cases WHERE client_id = ?))',
  ];
  const txParams = [clientId, clientId];
  if (filters.caseId) {
    txWhere.push('t.case_id = ?');
    txParams.push(filters.caseId);
  }
  if (filters.currency) {
    txWhere.push('t.currency = ?');
    txParams.push(filters.currency);
  }
  const transactions = (
    await env.DB.prepare(
      `SELECT t.*, c.case_number
         FROM finance_transactions t
         LEFT JOIN cases c ON c.id = t.case_id
        WHERE ${txWhere.join(' AND ')}
        ORDER BY t.txn_date ASC, t.created_at ASC`
    )
      .bind(...txParams)
      .all()
  ).results || [];

  const trustWhere = ['client_id = ?'];
  const trustParams = [clientId];
  if (filters.currency) {
    trustWhere.push('currency = ?');
    trustParams.push(filters.currency);
  }
  const trustRows = (
    await env.DB.prepare(
      `SELECT * FROM client_trust_transactions
        WHERE ${trustWhere.join(' AND ')}
        ORDER BY txn_date ASC, created_at ASC`
    )
      .bind(...trustParams)
      .all()
  ).results || [];

  const invoiceWhere = ['client_id = ?'];
  const invoiceParams = [clientId];
  if (filters.caseId) {
    invoiceWhere.push('case_id = ?');
    invoiceParams.push(filters.caseId);
  }
  if (filters.currency) {
    invoiceWhere.push('currency = ?');
    invoiceParams.push(filters.currency);
  }
  const invoices = (
    await env.DB.prepare(
      `SELECT i.*,
              (SELECT COUNT(*) FROM finance_invoice_items x WHERE x.invoice_id = i.id) AS items_count
         FROM finance_invoices i
        WHERE ${invoiceWhere.join(' AND ')}
        ORDER BY i.issue_date DESC, i.created_at DESC`
    )
      .bind(...invoiceParams)
      .all()
  ).results || [];

  const allMovements = [];
  const schedulesByCase = {};
  for (const row of schedules) (schedulesByCase[row.case_id] ||= []).push(row);
  const sessionsByCase = {};
  for (const row of sessionFees) (sessionsByCase[row.case_id] ||= []).push(row);

  for (const row of cases) {
    const currency = row.fee_currency || 'YER';
    if (filters.currency && currency !== filters.currency) continue;
    const feeRows = schedulesByCase[row.id] || [];
    if (feeRows.length) {
      for (const fee of feeRows) {
        allMovements.push({
          id: `fee:${fee.id}`,
          date: day(fee.due_date) || day(fee.created_at) || day(row.opened_at),
          type: 'fee',
          kind: 'أتعاب',
          case_id: row.id,
          case_number: row.case_number,
          description: fee.label || 'بند أتعاب',
          reference: 'جدول الأتعاب',
          debit: num(fee.amount),
          credit: 0,
          currency,
        });
      }
      continue;
    }
    const sessionRows = sessionsByCase[row.id] || [];
    if (sessionRows.length) {
      for (const fee of sessionRows) {
        allMovements.push({
          id: `session:${fee.id}`,
          date: day(fee.session_date) || day(fee.created_at) || day(row.opened_at),
          type: 'fee',
          kind: 'أتعاب جلسة',
          case_id: row.id,
          case_number: row.case_number,
          description: fee.note || 'أتعاب جلسة',
          reference: 'أتعاب الجلسات',
          debit: num(fee.amount),
          credit: 0,
          currency,
        });
      }
      continue;
    }
    if (num(row.fee_total) > 0) {
      allMovements.push({
        id: `case:${row.id}`,
        date: day(row.opened_at),
        type: 'fee',
        kind: 'أتعاب',
        case_id: row.id,
        case_number: row.case_number,
        description: `اتفاق أتعاب — ${row.subject || row.case_number || ''}`.trim(),
        reference: 'اتفاق الأتعاب',
        debit: num(row.fee_total),
        credit: 0,
        currency,
      });
    }
  }

  for (const row of transactions) {
    const direction = String(row.direction || '');
    const debit = direction === 'صرف' ? num(row.amount) : 0;
    const credit = direction === 'قبض' ? num(row.amount) : 0;
    if (!debit && !credit) continue;
    allMovements.push({
      id: `tx:${row.id}`,
      date: day(row.txn_date) || day(row.created_at),
      type: credit ? 'receipt' : 'expense',
      kind: row.kind || (credit ? 'قبض' : 'صرف'),
      case_id: row.case_id || null,
      case_number: row.case_number || caseById[row.case_id]?.case_number || '—',
      description: row.note || row.kind || (credit ? 'مقبوضات' : 'مصروفات'),
      reference: row.reference || row.id.slice(0, 8),
      debit,
      credit,
      currency: row.currency || 'YER',
    });
  }

  allMovements.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  const running = {};
  const buckets = {};
  const opening = {};
  const ensure = (currency) => {
    const code = currency || 'YER';
    buckets[code] ||= blankBucket(code);
    return code;
  };
  for (const movement of allMovements) {
    const code = ensure(movement.currency);
    movement.currency = code;
    running[code] = (running[code] || 0) + movement.debit - movement.credit;
    movement.balance = running[code];
  }

  const inRange = (movement) => within(movement.date, filters.from, filters.to);
  const started = {};
  for (const movement of allMovements) {
    if (!inRange(movement)) {
      // الرصيد الافتتاحي هو آخر رصيد قبل أول حركة داخل الفترة، لا آخر حركة خارجها
      if (!started[movement.currency]) opening[movement.currency] = movement.balance;
      continue;
    }
    started[movement.currency] = true;
    const bucket = buckets[movement.currency];
    bucket.period_debit += movement.debit;
    bucket.period_credit += movement.credit;
    if (movement.type === 'fee') bucket.agreed_fees += movement.debit;
    if (movement.type === 'expense' && movement.kind === 'رسوم قضائية') {
      bucket.court_expenses += movement.debit;
    }
    if (movement.type === 'receipt') bucket.receipts += movement.credit;
  }

  for (const bucket of Object.values(buckets)) {
    bucket.opening_balance = opening[bucket.currency] || 0;
    bucket.outstanding = bucket.opening_balance + bucket.period_debit - bucket.period_credit;
  }

  const trustRunning = {};
  const trustBuckets = {};
  const trustOpening = {};
  const trustAll = trustRows
    .map((row) => {
      const code = ensure(row.currency);
      const deposit = row.direction === 'إيداع' ? num(row.amount) : 0;
      const withdrawal = row.direction === 'صرف' ? num(row.amount) : 0;
      return { code, date: day(row.txn_date) || day(row.created_at), deposit, withdrawal };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
  for (const row of trustAll) {
    trustRunning[row.code] = (trustRunning[row.code] || 0) + row.deposit - row.withdrawal;
    row.balance = trustRunning[row.code];
    trustBuckets[row.code] ||= blankBucket(row.code);
  }
  const trustStarted = {};
  for (const row of trustAll) {
    if (!within(row.date, filters.from, filters.to)) {
      if (!trustStarted[row.code]) trustOpening[row.code] = row.balance;
      continue;
    }
    trustStarted[row.code] = true;
    const bucket = trustBuckets[row.code];
    bucket.trust_deposits += row.deposit;
    bucket.trust_withdrawals += row.withdrawal;
  }
  for (const bucket of Object.values(trustBuckets)) {
    bucket.trust_opening = trustOpening[bucket.currency] || 0;
    bucket.trust_balance = bucket.trust_opening + bucket.trust_deposits - bucket.trust_withdrawals;
  }

  const currencies = Object.values(buckets)
    .map((bucket) => {
      const trust = trustBuckets[bucket.currency];
      return {
        ...bucket,
        trust_opening: trust?.trust_opening || 0,
        trust_deposits: trust?.trust_deposits || 0,
        trust_withdrawals: trust?.trust_withdrawals || 0,
        trust_balance: trust?.trust_balance || 0,
      };
    })
    .sort((a, b) => a.currency.localeCompare(b.currency));

  const invoiced = new Set(
    (
      await env.DB.prepare('SELECT schedule_id FROM finance_invoice_items WHERE schedule_id IS NOT NULL').all()
    ).results?.map((row) => row.schedule_id) || []
  );

  return {
    client: {
      id: client.id,
      code: client.code,
      name: client.name,
      type: client.type,
      phone: client.phone,
      email: client.email,
    },
    cases: cases.map((row) => ({
      id: row.id,
      case_number: row.case_number,
      subject: row.subject,
      status: row.status,
      currency: row.fee_currency || 'YER',
      fee_total: num(row.fee_total),
    })),
    filters: {
      case_id: filters.caseId || null,
      currency: filters.currency || null,
      from: filters.from || null,
      to: filters.to || null,
    },
    currencies,
    movements: allMovements.filter(inRange),
    fee_schedules: schedules.map((row) => ({
      id: row.id,
      case_id: row.case_id,
      case_number: row.case_number,
      label: row.label,
      amount: num(row.amount),
      due_date: row.due_date || null,
      currency: row.currency || 'YER',
      paid: Number(row.paid) || 0,
      invoiced: invoiced.has(row.id),
    })),
    invoices: invoices.map((row) => ({
      id: row.id,
      invoice_number: row.invoice_number,
      issue_date: row.issue_date,
      due_date: row.due_date,
      status: row.status,
      total: num(row.total),
      paid_amount: num(row.paid_amount),
      currency: row.currency,
      case_id: row.case_id || null,
      items_count: Number(row.items_count) || 0,
    })),
    currency_names: CURRENCY_NAMES,
    case_ids: caseIds,
  };
}
