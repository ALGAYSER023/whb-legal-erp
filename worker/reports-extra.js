/**
 * التقارير الإدارية والمالية — مصدر واحد للعرض والطباعة والتصدير.
 *
 * كل تقرير يعيد: ملخصًا، أقسامًا ذات أعمدة وصفوف، وفلاتر مطبقة. تعتمد
 * نفس الدالة عليها واجهة JSON وطباعة A4 وCSV وExcel، فلا تختلف الأرقام
 * بين الشاشة والورق والملف.
 *
 * الصلاحية: المدير لكل التقارير، والمحاسب للتقارير المالية الثلاثة
 * (الديون والأتعاب، الإيرادات والمصروفات، أمانات الموكلين).
 */
import { CURRENCIES, CURRENCY_CODES, currencyName, ROLE_LABELS } from '../shared/modules.js';
import {
  esc,
  htmlResponse,
  letterheadFooter,
  letterheadHeader,
  paginateScript,
  readOffice,
  sheetStyles,
} from './letterhead.js';

export const REPORT_DEFINITIONS = {
  aging: {
    title: 'أعمار الديون والأتعاب المتأخرة',
    description: 'المتبقي على الفواتير والأقساط المستحقة موزعًا على 0–30 و31–60 و61–90 وأكثر من 90 يومًا.',
  },
  revenue: {
    title: 'الإيرادات والمصروفات وصافي الدخل الشهري',
    description: 'حركة الصندوق شهريًا حسب العملة، مع صافي الدخل وما يعادله بالريال اليمني.',
  },
  trust: {
    title: 'أمانات الموكلين',
    description: 'إيداعات وأرصدة أمانات الموكلين المتبقية حسب الموكل والعملة، منفصلة عن أتعاب المكتب.',
  },
  productivity: {
    title: 'توزيع القضايا وإنتاجية المحامين',
    description: 'القضايا النشطة والمغلقة والجلسات المنجزة والمهام المتأخرة لكل محامٍ.',
  },
  upcoming: {
    title: 'الجلسات القادمة والمواعيد الحتمية',
    description: 'الجلسات والطعون والاستئناف خلال 7 أو 14 أو 30 يومًا.',
  },
  registry: {
    title: 'سجل التركات والوكالات المنتهية أو قريبة الانتهاء',
    description: 'ملفات التركات في مرحلة الإنهاء أو المنتهية، والوكالات المنتهية أو التي تنتهي قريبًا.',
  },
};

const REPORT_KEYS = Object.keys(REPORT_DEFINITIONS);
const REPORT_ROLES = new Set(['admin', 'accountant']);
/* تقارير القضايا والتركات والوكالات لا تُكشف للمحاسب الذي لا يملك صلاحية تلك الوحدات. */
const ADMIN_ONLY_REPORTS = new Set(['productivity', 'upcoming', 'registry']);
const MAX_ROWS = 2000;
const BUCKETS = ['0–30 يومًا', '31–60 يومًا', '61–90 يومًا', 'أكثر من 90 يومًا'];
/* الحركات لا تخزّن سعر صرف (الافتراضي 1)، فنتحول إلى سعر المكتب قبل 1:1 الخاطئ */
const BASE_RATE_SQL = 'COALESCE(NULLIF(cr.rate_to_yer, 0), NULLIF(t.rate, 0), 1)';

const text = (value, max = 300) => String(value ?? '').trim().slice(0, max);
const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const money = (value) => Math.round(num(value) * 100) / 100;
const fmt = (value) =>
  new Intl.NumberFormat('ar-LY', { maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(num(value));
const isoToday = () => new Date().toISOString().slice(0, 10);
const validDate = (value) => {
  const raw = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00Z`);
  /* 2026-02-31 يمر بالتعبير النمطي لكن SQLite يحوّله إلى NULL فيُفرغ التقرير صامتًا */
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw ? null : raw;
};
const REPORT_BUILDERS = {
  aging: agingReport,
  revenue: revenueReport,
  trust: trustReport,
  productivity: productivityReport,
  upcoming: upcomingReport,
  registry: registryReport,
};

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return date;
  d.setUTCDate(d.getUTCDate() + Number(days || 0));
  return d.toISOString().slice(0, 10);
}

function daysBetween(from, to) {
  if (!from || !to) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

function monthList(from, to) {
  const start = /^\d{4}-\d{2}/.test(from || '') ? `${from.slice(0, 7)}-01` : '';
  const end = /^\d{4}-\d{2}/.test(to || '') ? `${to.slice(0, 7)}-01` : '';
  if (!start || !end) return [];
  const out = [];
  let d = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  while (d <= last && out.length < 60) {
    out.push(d.toISOString().slice(0, 7));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

function section(key, title, columns, rows) {
  return { key, title, columns, rows };
}

function col(key, label, format = 'text', align = 'right') {
  return { key, label, format, align };
}

function canUseReports(user, key = '') {
  if (!user || !REPORT_ROLES.has(user.role)) return false;
  return !key || user.role === 'admin' || !ADMIN_ONLY_REPORTS.has(key);
}

async function readRates(env) {
  const rates = { YER: 1 };
  try {
    const rows = await env.DB.prepare('SELECT code, rate_to_yer FROM currency_rates').all();
    for (const row of rows.results || []) {
      const rate = Number(row.rate_to_yer);
      if (Number.isFinite(rate) && rate > 0) rates[row.code] = rate;
    }
  } catch {
    /* غياب الجدول لا يمنع بقية التقارير */
  }
  return rates;
}

async function lawyerRow(env, id) {
  if (!id) return null;
  try {
    return await env.DB.prepare('SELECT id, name, role FROM users WHERE id = ?').bind(id).first();
  } catch {
    return null;
  }
}

function filtersFor(key, params, today) {
  const window = [7, 14, 30].includes(Number(params.get('window'))) ? Number(params.get('window')) : 30;
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const defaults = {
    aging: { from: '', to: today },
    revenue: { from: yearStart, to: today },
    trust: { from: '', to: today },
    productivity: { from: yearStart, to: today },
    upcoming: { from: today, to: addDays(today, window) },
    registry: { from: '', to: addDays(today, 90) },
  }[key] || { from: '', to: today };

  /* قيمة فارغة تعني «استخدم الافتراضي» لا «بلا حد» — وإلا صار date('') = NULL وأفرغ التقرير */
  const from = (params.get('from') ?? '').trim() || defaults.from;
  const to = (params.get('to') ?? '').trim() || defaults.to;
  if (from && !validDate(from)) throw new Error('تاريخ البداية غير صالح');
  if (to && !validDate(to)) throw new Error('تاريخ النهاية غير صالح');
  if (from && to && from > to) throw new Error('تاريخ البداية بعد تاريخ النهاية');

  const currency = text(params.get('currency'), 8).toUpperCase();
  if (currency && !CURRENCY_CODES.includes(currency)) throw new Error('العملة غير مدعومة');

  return {
    from,
    to,
    currency,
    lawyer: text(params.get('lawyer'), 80),
    window,
    today,
  };
}

/* ------------------------------------------------------------------ */
/* 1) أعمار الديون                                                     */
/* ------------------------------------------------------------------ */
async function agingReport(env, filters) {
  const where = [];
  const binds = [];
  if (filters.from) {
    where.push('date(x.due_date) >= date(?)');
    binds.push(filters.from);
  }
  where.push('date(x.due_date) <= date(?)');
  binds.push(filters.to);
  if (filters.currency) {
    where.push('x.currency = ?');
    binds.push(filters.currency);
  }
  if (filters.lawyer) {
    where.push('x.assigned_lawyer_id = ?');
    binds.push(filters.lawyer);
  }

  const sql = `
    SELECT * FROM (
      SELECT 'invoice' AS source, i.id AS record_id, i.invoice_number AS reference,
             COALESCE(i.currency, 'YER') AS currency,
             substr(COALESCE(NULLIF(i.due_date, ''), i.issue_date), 1, 10) AS due_date,
             CASE WHEN i.total > i.paid_amount THEN i.total - i.paid_amount ELSE 0 END AS remaining,
             i.client_id AS client_id, cl.name AS client_name, cl.code AS client_code,
             i.case_id AS case_id, k.case_number AS case_number, k.subject AS case_subject,
             k.assigned_lawyer_id AS assigned_lawyer_id, u.name AS lawyer_name
        FROM finance_invoices i
        JOIN clients cl ON cl.id = i.client_id
        LEFT JOIN cases k ON k.id = i.case_id
        LEFT JOIN users u ON u.id = k.assigned_lawyer_id
       WHERE i.total > i.paid_amount
      UNION ALL
      SELECT 'installment' AS source, ci.id AS record_id, 'قسط ' || ci.seq AS reference,
             COALESCE(c.fee_currency, 'YER') AS currency, substr(ci.due_date, 1, 10) AS due_date,
             ci.amount AS remaining, c.client_id AS client_id, cl.name AS client_name, cl.code AS client_code,
             c.id AS case_id, c.case_number AS case_number, c.subject AS case_subject,
             c.assigned_lawyer_id AS assigned_lawyer_id, u.name AS lawyer_name
        FROM case_installments ci
        JOIN cases c ON c.id = ci.case_id
        JOIN clients cl ON cl.id = c.client_id
        LEFT JOIN users u ON u.id = c.assigned_lawyer_id
        LEFT JOIN finance_invoice_items fii ON fii.schedule_id = ci.id
       WHERE ci.paid = 0 AND fii.id IS NULL AND ci.due_date IS NOT NULL AND ci.due_date <> ''
    ) x
    WHERE ${where.join(' AND ')}
    ORDER BY x.currency ASC, date(x.due_date) ASC
    LIMIT ${MAX_ROWS + 1}`;

  const rows = (await env.DB.prepare(sql).bind(...binds).all()).results || [];
  const truncated = rows.length > MAX_ROWS;
  const allDetails = rows.map((row) => {
    const daysLate = Math.max(0, daysBetween(row.due_date, filters.to) || 0);
    const bucket =
      daysLate <= 30 ? BUCKETS[0] : daysLate <= 60 ? BUCKETS[1] : daysLate <= 90 ? BUCKETS[2] : BUCKETS[3];
    return {
      ...row,
      remaining: money(row.remaining),
      days_late: daysLate,
      bucket,
    };
  });
  const details = allDetails.slice(0, MAX_ROWS);

  const summaryRows = [];
  for (const code of CURRENCY_CODES) {
    const codeRows = details.filter((r) => r.currency === code);
    for (const bucket of BUCKETS) {
      const bucketRows = codeRows.filter((r) => r.bucket === bucket);
      if (!bucketRows.length) continue;
      summaryRows.push({
        bucket,
        currency: code,
        items: bucketRows.length,
        total: money(bucketRows.reduce((sum, r) => sum + r.remaining, 0)),
      });
    }
  }

  const totals = new Map();
  for (const row of details) {
    const bucket = totals.get(row.currency) || { currency: row.currency, items: 0, total: 0 };
    bucket.items += 1;
    bucket.total += row.remaining;
    totals.set(row.currency, bucket);
  }

  return {
    summary: [...totals.values()].map((row) => ({
      label: `إجمالي المتأخرات ${row.currency}`,
      value: money(row.total),
      format: 'money',
      currency: row.currency,
      note: `${row.items} بندًا`,
    })),
    sections: [
      section(
        'details',
        'تفصيل المتأخرات',
        [
          col('client_name', 'الموكل'),
          col('client_code', 'كود الموكل', 'text', 'left'),
          col('case_number', 'رقم القضية', 'text', 'left'),
          col('case_subject', 'موضوع القضية'),
          col('reference', 'المرجع', 'text', 'left'),
          col('due_date', 'الاستحقاق', 'date', 'center'),
          col('days_late', 'التأخير (يوم)', 'int', 'center'),
          col('bucket', 'الفئة', 'text', 'center'),
          col('remaining', 'المتبقي', 'money', 'left'),
          col('currency', 'العملة', 'text', 'center'),
          col('lawyer_name', 'المحامي'),
        ],
        details
      ),
      section(
        'aging_summary',
        'ملخص الأعمار حسب العملة',
        [
          col('bucket', 'الفئة', 'text', 'right'),
          col('currency', 'العملة', 'text', 'center'),
          col('items', 'عدد البنود', 'int', 'center'),
          col('total', 'الإجمالي', 'money', 'left'),
        ],
        summaryRows
      ),
    ],
    notes: [
      `الأعمار محسوبة حتى ${filters.to}.`,
      'يشمل التقرير أرصدة الفواتير غير المسددة والأقساط غير المفوتَرة؛ لا تُحتسب أمانات الموكلين ضمن الأتعاب.',
      ...(truncated ? [`عُرض أول ${MAX_ROWS} بندًا فقط والإجماليات تخص المعروض؛ ضيّق الفترة أو العملة للمزيد.`] : []),
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 2) الإيرادات والمصروفات                                             */
/* ------------------------------------------------------------------ */
async function revenueReport(env, filters) {
  const where = [];
  const binds = [];
  if (filters.from) {
    where.push('date(t.txn_date) >= date(?)');
    binds.push(filters.from);
  }
  if (filters.to) {
    where.push('date(t.txn_date) <= date(?)');
    binds.push(filters.to);
  }
  if (filters.currency) {
    where.push('t.currency = ?');
    binds.push(filters.currency);
  }
  if (filters.lawyer) {
    where.push('EXISTS (SELECT 1 FROM cases c WHERE c.id = t.case_id AND c.assigned_lawyer_id = ?)');
    binds.push(filters.lawyer);
  }
  const rows =
    (
      await env.DB.prepare(
        `SELECT substr(t.txn_date, 1, 7) AS month, COALESCE(t.currency, 'YER') AS currency,
                SUM(CASE WHEN t.direction = 'قبض' THEN t.amount ELSE 0 END) AS income,
                SUM(CASE WHEN t.direction = 'صرف' THEN t.amount ELSE 0 END) AS expense,
                SUM(CASE WHEN t.direction = 'قبض'
                         THEN COALESCE(NULLIF(t.base_amount, 0), t.amount * ${BASE_RATE_SQL})
                         ELSE 0 END) AS income_base,
                SUM(CASE WHEN t.direction = 'صرف'
                         THEN COALESCE(NULLIF(t.base_amount, 0), t.amount * ${BASE_RATE_SQL})
                         ELSE 0 END) AS expense_base
           FROM finance_transactions t
           LEFT JOIN currency_rates cr ON cr.code = t.currency
          WHERE ${where.length ? where.join(' AND ') : '1=1'}
          GROUP BY month, currency
          ORDER BY month ASC, currency ASC`
      )
        .bind(...binds)
        .all()
    ).results || [];

  const currencies = filters.currency ? [filters.currency] : CURRENCY_CODES;
  let months = monthList(filters.from, filters.to);
  if (!months.length) {
    months = [...new Set(rows.map((r) => String(r.month || '')))].filter(Boolean).sort();
  }
  if (!months.length) months = [filters.today.slice(0, 7)];

  const lookup = new Map(rows.map((r) => [`${r.month}:${r.currency}`, r]));
  const details = [];
  for (const month of months) {
    for (const code of currencies) {
      const row = lookup.get(`${month}:${code}`);
      const income = money(row?.income);
      const expense = money(row?.expense);
      const net = money(income - expense);
      const netYer = money(num(row?.income_base) - num(row?.expense_base));
      details.push({ month, currency: code, income, expense, net, net_yer: netYer });
    }
  }

  const currencyTotals = currencies
    .map((code) => {
      const list = rows.filter((r) => r.currency === code);
      const income = money(list.reduce((sum, r) => sum + num(r.income), 0));
      const expense = money(list.reduce((sum, r) => sum + num(r.expense), 0));
      return {
        currency: code,
        income,
        expense,
        net: money(income - expense),
        net_yer: money(
          list.reduce((sum, r) => sum + num(r.income_base) - num(r.expense_base), 0)
        ),
        months: list.length,
      };
    });

  const totalNetYer = money(currencyTotals.reduce((sum, row) => sum + row.net_yer, 0));
  return {
    summary: [
      ...currencyTotals.map((row) => ({
        label: `صافي ${row.currency}`,
        value: row.net,
        format: 'money',
        currency: row.currency,
        note: `≈ ${fmt(row.net_yer)} YER`,
      })),
      { label: 'صافي الدخل بالريال اليمني', value: totalNetYer, format: 'money', currency: 'YER' },
    ],
    sections: [
      section(
        'monthly',
        'الحركة الشهرية حسب العملة',
        [
          col('month', 'الشهر', 'text', 'center'),
          col('currency', 'العملة', 'text', 'center'),
          col('income', 'الإيرادات', 'money', 'left'),
          col('expense', 'المصروفات', 'money', 'left'),
          col('net', 'الصافي', 'money', 'left'),
          col('net_yer', 'الصافي باليمني', 'money', 'left'),
        ],
        details
      ),
      section(
        'currency_totals',
        'الإجمالي حسب العملة',
        [
          col('currency', 'العملة', 'text', 'center'),
          col('income', 'الإيرادات', 'money', 'left'),
          col('expense', 'المصروفات', 'money', 'left'),
          col('net', 'الصافي', 'money', 'left'),
          col('net_yer', 'الصافي باليمني', 'money', 'left'),
          col('months', 'أشهر نشطة', 'int', 'center'),
        ],
        currencyTotals
      ),
    ],
    notes: [
      'الإيرادات والمصروفات من حركات الصندوق فقط؛ أمانات الموكلين منفصلة في تقريرها.',
      'الصافي بالريال اليمني يستخدم المبلغ الأساسي المحفوظ مع الحركة، ثم سعر الصرف في جدول العملات.',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 3) أمانات الموكلين                                                  */
/* ------------------------------------------------------------------ */
async function trustReport(env, filters) {
  const rates = await readRates(env);
  const periodFrom = filters.from || '0000-01-01';
  const where = ['date(t.txn_date) <= date(?)'];
  const whereBinds = [filters.to];
  if (filters.currency) {
    where.push('t.currency = ?');
    whereBinds.push(filters.currency);
  }
  if (filters.lawyer) {
    where.push('EXISTS (SELECT 1 FROM cases c WHERE c.client_id = t.client_id AND c.assigned_lawyer_id = ?)');
    whereBinds.push(filters.lawyer);
  }
  const rawRows =
    (
      await env.DB.prepare(
        `SELECT t.client_id, COALESCE(cl.name, '—') AS client_name, COALESCE(cl.code, '') AS client_code,
                COALESCE(t.currency, 'YER') AS currency,
                SUM(CASE WHEN t.direction = 'صرف' THEN -t.amount ELSE t.amount END) AS balance,
                SUM(CASE WHEN t.direction = 'إيداع' AND date(t.txn_date) >= date(?) AND date(t.txn_date) <= date(?) THEN t.amount ELSE 0 END) AS deposits,
                SUM(CASE WHEN t.direction = 'صرف' AND date(t.txn_date) >= date(?) AND date(t.txn_date) <= date(?) THEN t.amount ELSE 0 END) AS withdrawals,
                MAX(t.txn_date) AS last_date
           FROM client_trust_transactions t
           LEFT JOIN clients cl ON cl.id = t.client_id
          WHERE ${where.join(' AND ')}
          GROUP BY t.client_id, t.currency
          HAVING balance <> 0 OR deposits <> 0 OR withdrawals <> 0
          ORDER BY ABS(balance) DESC, client_name ASC
          LIMIT ${MAX_ROWS + 1}`
      )
        .bind(periodFrom, filters.to, periodFrom, filters.to, ...whereBinds)
        .all()
    ).results || [];
  const truncated = rawRows.length > MAX_ROWS;

  const details = rawRows.slice(0, MAX_ROWS).map((row) => {
    const rate = rates[row.currency] ?? null;
    const balance = money(row.balance);
    return {
      ...row,
      balance,
      deposits: money(row.deposits),
      withdrawals: money(row.withdrawals),
      balance_yer: rate === null ? null : money(balance * rate),
      state: balance < 0 ? 'رصيد سالب' : balance === 0 ? 'مصفّر' : 'قائم',
    };
  });
  const byCurrency = new Map();
  for (const row of details) {
    const current = byCurrency.get(row.currency) || { currency: row.currency, clients: new Set(), balance: 0 };
    current.clients.add(row.client_id);
    current.balance += row.balance;
    byCurrency.set(row.currency, current);
  }
  const totalYer = money(
    [...byCurrency.values()].reduce((sum, row) => sum + (rates[row.currency] == null ? 0 : row.balance * rates[row.currency]), 0)
  );

  return {
    summary: [
      ...[...byCurrency.values()].map((row) => ({
        label: `إجمالي أمانات ${row.currency}`,
        value: money(row.balance),
        format: 'money',
        currency: row.currency,
        note: `${row.clients.size} موكلًا`,
      })),
      { label: 'إجمالي الأمانات بالريال اليمني', value: totalYer, format: 'money', currency: 'YER' },
    ],
    sections: [
      section(
        'balances',
        'أرصدة الأمانات لكل موكل',
        [
          col('client_name', 'الموكل'),
          col('client_code', 'الكود', 'text', 'left'),
          col('currency', 'العملة', 'text', 'center'),
          col('balance', 'الرصيد المتبقي', 'money', 'left'),
          col('balance_yer', 'ما يعادله باليمني', 'money', 'left'),
          col('deposits', 'إيداعات الفترة', 'money', 'left'),
          col('withdrawals', 'مصروفات الفترة', 'money', 'left'),
          col('last_date', 'آخر حركة', 'date', 'center'),
          col('state', 'الحالة', 'text', 'center'),
        ],
        details
      ),
    ],
    notes: [
      `الرصيد محسوب من كل الحركات حتى ${filters.to}؛ إيداعات/مصروفات الفترة تظهر من ${filters.from || 'البداية'} إلى ${filters.to}.`,
      'أمانات الموكلين حساب منفصل ولا تدخل في صافي أتعاب المكتب.',
      ...(details.some((row) => rates[row.currency] == null)
        ? ['العملات التي لا سعر صرف لها لا تدخل في إجمالي الريال اليمني.']
        : []),
      ...(truncated ? [`عُرض أول ${MAX_ROWS} رصيدًا فقط؛ ضيّق الفلتر للمزيد.`] : []),
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 4) توزيع القضايا وإنتاجية المحامين                                  */
/* ------------------------------------------------------------------ */
async function productivityReport(env, filters) {
  const lawyerWhere = filters.lawyer ? ' AND id = ?' : '';
  const lawyers =
    (
      await env.DB.prepare(
        `SELECT id, name, role FROM users
          WHERE active = 1 AND role IN ('admin','lawyer','trainee')${lawyerWhere}
          ORDER BY name ASC`
      )
        .bind(...(filters.lawyer ? [filters.lawyer] : []))
        .all()
    ).results || [];

  const caseRows =
    (
      await env.DB.prepare(
        `SELECT assigned_lawyer_id,
                COUNT(*) AS total,
                SUM(CASE WHEN status IN ('منتهية','مؤرشفة') THEN 1 ELSE 0 END) AS closed,
                SUM(CASE WHEN status NOT IN ('منتهية','مؤرشفة') THEN 1 ELSE 0 END) AS active
           FROM cases
          WHERE assigned_lawyer_id IS NOT NULL${filters.lawyer ? ' AND assigned_lawyer_id = ?' : ''}
          GROUP BY assigned_lawyer_id`
      )
        .bind(...(filters.lawyer ? [filters.lawyer] : []))
        .all()
    ).results || [];

  const hearingWhere = ["h.status = 'منعقدة'"];
  const hearingBinds = [];
  if (filters.from) {
    hearingWhere.push('date(h.date) >= date(?)');
    hearingBinds.push(filters.from);
  }
  if (filters.to) {
    hearingWhere.push('date(h.date) <= date(?)');
    hearingBinds.push(filters.to);
  }
  if (filters.lawyer) {
    hearingWhere.push('c.assigned_lawyer_id = ?');
    hearingBinds.push(filters.lawyer);
  }
  const hearingRows =
    (
      await env.DB.prepare(
        `SELECT c.assigned_lawyer_id, COUNT(*) AS completed
           FROM hearings h JOIN cases c ON c.id = h.case_id
          WHERE ${hearingWhere.join(' AND ')}
          GROUP BY c.assigned_lawyer_id`
      )
        .bind(...hearingBinds)
        .all()
    ).results || [];

  const taskRows =
    (
      await env.DB.prepare(
        `SELECT assignee, COUNT(*) AS overdue
           FROM tasks
          WHERE done = 0 AND due IS NOT NULL AND date(due) < date(?)
          GROUP BY assignee`
      )
        .bind(filters.today)
        .all()
    ).results || [];

  const caseMap = new Map(caseRows.map((r) => [r.assigned_lawyer_id, r]));
  const hearingMap = new Map(hearingRows.map((r) => [r.assigned_lawyer_id, num(r.completed)]));
  /* tasks.assignee يحفظ معرّف المستخدم، فمفتاح واحد يكفي */
  const taskById = new Map(taskRows.map((row) => [row.assignee, num(row.overdue)]));

  const rows = lawyers.map((lawyer) => {
    const cases = caseMap.get(lawyer.id) || {};
    return {
      lawyer_id: lawyer.id,
      lawyer_name: lawyer.name,
      role: ROLE_LABELS[lawyer.role] || lawyer.role,
      active: num(cases.active),
      closed: num(cases.closed),
      total: num(cases.total),
      hearings_completed: hearingMap.get(lawyer.id) || 0,
      overdue_tasks: taskById.get(lawyer.id) || 0,
    };
  });

  const typeRows =
    (
      await env.DB.prepare(
        `SELECT type,
                SUM(CASE WHEN status NOT IN ('منتهية','مؤرشفة') THEN 1 ELSE 0 END) AS active,
                SUM(CASE WHEN status IN ('منتهية','مؤرشفة') THEN 1 ELSE 0 END) AS closed,
                COUNT(*) AS total
           FROM cases
          WHERE 1=1${filters.lawyer ? ' AND assigned_lawyer_id = ?' : ''}
          GROUP BY type ORDER BY total DESC`
      )
        .bind(...(filters.lawyer ? [filters.lawyer] : []))
        .all()
    ).results || [];

  return {
    summary: [
      { label: 'قضايا نشطة', value: rows.reduce((sum, r) => sum + r.active, 0), format: 'int' },
      { label: 'قضايا مغلقة/مؤرشفة', value: rows.reduce((sum, r) => sum + r.closed, 0), format: 'int' },
      { label: 'جلسات منجزة في الفترة', value: rows.reduce((sum, r) => sum + r.hearings_completed, 0), format: 'int' },
      { label: 'مهام متأخرة', value: rows.reduce((sum, r) => sum + r.overdue_tasks, 0), format: 'int' },
    ],
    sections: [
      section(
        'lawyers',
        'إنتاجية المحامين',
        [
          col('lawyer_name', 'المحامي'),
          col('role', 'الدور', 'text', 'center'),
          col('active', 'قضايا نشطة', 'int', 'center'),
          col('closed', 'قضايا مغلقة', 'int', 'center'),
          col('total', 'الإجمالي', 'int', 'center'),
          col('hearings_completed', 'جلسات منجزة', 'int', 'center'),
          col('overdue_tasks', 'مهام متأخرة', 'int', 'center'),
        ],
        rows
      ),
      section(
        'types',
        'توزيع القضايا حسب النوع',
        [
          col('type', 'نوع القضية'),
          col('active', 'نشطة', 'int', 'center'),
          col('closed', 'مغلقة', 'int', 'center'),
          col('total', 'الإجمالي', 'int', 'center'),
        ],
        typeRows
      ),
    ],
    notes: [
      `الجلسات المنجزة تُحسب من ${filters.from || 'البداية'} إلى ${filters.to}.`,
      'القضايا النشطة والمغلقة هي الحالة الحالية، والمهام المتأخرة هي غير المنجزة التي فات تاريخها حتى اليوم.',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 5) الجلسات القادمة والمواعيد الحتمية                                */
/* ------------------------------------------------------------------ */
async function upcomingReport(env, filters) {
  const from = filters.from || filters.today;
  const to = filters.to || addDays(filters.today, filters.window);
  /* الملخص ثابت على 7/14/30 يومًا، فنقرأ حتى نهاية الثلاثين مهما كان النطاق المعروض */
  const summaryEnd = addDays(filters.today, 30);
  const upper = to > summaryEnd ? to : summaryEnd;

  const hearingWhere = ["h.status NOT IN ('منعقدة','ملغاة')", 'date(h.date) >= date(?)', 'date(h.date) <= date(?)'];
  const hearingBinds = [from, upper];
  if (filters.lawyer) {
    hearingWhere.push('c.assigned_lawyer_id = ?');
    hearingBinds.push(filters.lawyer);
  }
  const hearings =
    (
      await env.DB.prepare(
        `SELECT h.id, h.date AS due_date, h.time, h.status, h.decision,
                c.id AS case_id, c.case_number, c.subject, c.court, c.assigned_lawyer_id,
                cl.name AS client_name, u.name AS lawyer_name
           FROM hearings h
           JOIN cases c ON c.id = h.case_id
           LEFT JOIN clients cl ON cl.id = c.client_id
           LEFT JOIN users u ON u.id = c.assigned_lawyer_id
          WHERE ${hearingWhere.join(' AND ')}
          ORDER BY date(h.date) ASC, h.time ASC
          LIMIT ${MAX_ROWS}`
      )
        .bind(...hearingBinds)
        .all()
    ).results || [];

  const deadlineWhere = ["d.status <> 'منتهية'", 'date(d.due_date) >= date(?)', 'date(d.due_date) <= date(?)'];
  const deadlineBinds = [from, upper];
  if (filters.lawyer) {
    deadlineWhere.push('c.assigned_lawyer_id = ?');
    deadlineBinds.push(filters.lawyer);
  }
  const deadlines =
    (
      await env.DB.prepare(
        `SELECT d.id, d.due_date, d.kind, d.basis, d.status, d.notes,
                c.id AS case_id, c.case_number, c.subject, c.court, c.assigned_lawyer_id,
                cl.name AS client_name, u.name AS lawyer_name
           FROM case_deadlines d
           JOIN cases c ON c.id = d.case_id
           LEFT JOIN clients cl ON cl.id = c.client_id
           LEFT JOIN users u ON u.id = c.assigned_lawyer_id
          WHERE ${deadlineWhere.join(' AND ')}
          ORDER BY date(d.due_date) ASC
          LIMIT ${MAX_ROWS}`
      )
        .bind(...deadlineBinds)
        .all()
    ).results || [];

  const inRange = (date) => date >= from && date <= to;
  const hearingRows = hearings
    .filter((row) => inRange(String(row.due_date || '').slice(0, 10)))
    .map((row) => ({
      ...row,
      days_left: daysBetween(filters.today, String(row.due_date).slice(0, 10)),
      kind_label: 'جلسة',
    }));
  const deadlineRows = deadlines
    .filter((row) => inRange(String(row.due_date || '').slice(0, 10)))
    .map((row) => ({
      ...row,
      days_left: daysBetween(filters.today, String(row.due_date).slice(0, 10)),
      kind_label: 'موعد حتمي',
    }));

  const all = [...hearings, ...deadlines];
  const countWithin = (days) =>
    all.filter((row) => {
      const left = daysBetween(filters.today, String(row.due_date || '').slice(0, 10));
      return left !== null && left >= 0 && left <= days;
    }).length;

  return {
    summary: [
      { label: 'خلال 7 أيام', value: countWithin(7), format: 'int' },
      { label: 'خلال 14 يومًا', value: countWithin(14), format: 'int' },
      { label: 'خلال 30 يومًا', value: countWithin(30), format: 'int' },
    ],
    sections: [
      section(
        'hearings',
        'الجلسات القادمة',
        [
          col('due_date', 'التاريخ', 'date', 'center'),
          col('time', 'الوقت', 'text', 'center'),
          col('days_left', 'المتبقي (يوم)', 'int', 'center'),
          col('case_number', 'رقم القضية', 'text', 'left'),
          col('subject', 'الموضوع'),
          col('client_name', 'الموكل'),
          col('court', 'المحكمة'),
          col('lawyer_name', 'المحامي'),
          col('status', 'الحالة', 'text', 'center'),
        ],
        hearingRows
      ),
      section(
        'deadlines',
        'المواعيد الحتمية (الطعون والاستئناف)',
        [
          col('due_date', 'الاستحقاق', 'date', 'center'),
          col('days_left', 'المتبقي (يوم)', 'int', 'center'),
          col('kind', 'النوع'),
          col('basis', 'الأساس'),
          col('case_number', 'رقم القضية', 'text', 'left'),
          col('subject', 'الموضوع'),
          col('client_name', 'الموكل'),
          col('lawyer_name', 'المحامي'),
          col('status', 'الحالة', 'text', 'center'),
        ],
        deadlineRows
      ),
    ],
    notes: [
      `النطاق المعروض من ${from} إلى ${to}، والملخص يحسب 7/14/30 يومًا من ${filters.today}.`,
      'تُستبعد الجلسات المنعقدة والملغاة والمواعيد المنتهية.',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* 6) التركات والوكالات                                                */
/* ------------------------------------------------------------------ */
async function registryReport(env, filters) {
  /* حالات التركة الفعلية: قيد الحصر، قيد النظر، قيد القسمة، منتهي — والإنهاء هو الأخيرتان فقط */
  const estateWhere = ["e.status IN ('قيد القسمة','منتهي')"];
  const estateBinds = [];
  if (filters.from) {
    estateWhere.push('date(e.updated_at) >= date(?)');
    estateBinds.push(filters.from);
  }
  if (filters.to) {
    estateWhere.push('date(e.updated_at) <= date(?)');
    estateBinds.push(filters.to);
  }
  if (filters.lawyer) {
    estateWhere.push(
      'EXISTS (SELECT 1 FROM estate_assignments a WHERE a.estate_id = e.id AND a.user_id = ?)'
    );
    estateBinds.push(filters.lawyer);
  }
  const estates =
    (
      await env.DB.prepare(
        `SELECT e.id, e.ref, e.deceased_name, e.status, e.court, e.estate_value, e.updated_at,
                (SELECT COUNT(*) FROM estate_heirs h WHERE h.estate_id = e.id) AS heirs_count,
                (SELECT GROUP_CONCAT(DISTINCT u.name) FROM estate_assignments a
                   JOIN users u ON u.id = a.user_id WHERE a.estate_id = e.id) AS lawyers
           FROM estate_cases e
          WHERE ${estateWhere.join(' AND ')}
          ORDER BY date(e.updated_at) DESC
          LIMIT ${MAX_ROWS}`
      )
        .bind(...estateBinds)
        .all()
    ).results || [];

  const poaWhere = ["c.poa_expires_at IS NOT NULL", "c.poa_expires_at <> ''", 'date(c.poa_expires_at) <= date(?)'];
  const poaBinds = [filters.to || addDays(filters.today, 90)];
  if (filters.from) {
    poaWhere.push('date(c.poa_expires_at) >= date(?)');
    poaBinds.push(filters.from);
  }
  if (filters.lawyer) {
    poaWhere.push('c.assigned_lawyer_id = ?');
    poaBinds.push(filters.lawyer);
  }
  const poas =
    (
      await env.DB.prepare(
        `SELECT c.id, c.case_number, c.subject, c.poa_number, c.poa_issued_at, c.poa_expires_at,
                c.assigned_lawyer_id, cl.name AS client_name, u.name AS lawyer_name
           FROM cases c
           LEFT JOIN clients cl ON cl.id = c.client_id
           LEFT JOIN users u ON u.id = c.assigned_lawyer_id
          WHERE ${poaWhere.join(' AND ')}
          ORDER BY date(c.poa_expires_at) ASC
          LIMIT ${MAX_ROWS}`
      )
        .bind(...poaBinds)
        .all()
    ).results || [];

  const poaRows = poas.map((row) => {
    const daysLeft = daysBetween(filters.today, String(row.poa_expires_at).slice(0, 10));
    return {
      ...row,
      days_left: daysLeft,
      state: daysLeft === null ? 'غير محدد' : daysLeft < 0 ? 'منتهية' : daysLeft <= 30 ? 'تنتهي قريبًا' : 'سارية',
    };
  });

  const ended = estates.filter((row) => row.status === 'منتهي').length;
  const closing = estates.length - ended;
  const expired = poaRows.filter((row) => row.state === 'منتهية').length;
  const soon = poaRows.filter((row) => row.state === 'تنتهي قريبًا').length;

  return {
    summary: [
      { label: 'تركات منتهية', value: ended, format: 'int' },
      { label: 'تركات في مرحلة الإنهاء', value: closing, format: 'int' },
      { label: 'وكالات منتهية', value: expired, format: 'int' },
      { label: 'وكالات تنتهي خلال 30 يومًا', value: soon, format: 'int' },
    ],
    sections: [
      section(
        'estates',
        'التركات المنتهية أو في مرحلة الإنهاء',
        [
          col('ref', 'رقم الملف', 'text', 'left'),
          col('deceased_name', 'اسم المتوفى'),
          col('status', 'الحالة', 'text', 'center'),
          col('court', 'الجهة'),
          col('heirs_count', 'الورثة', 'int', 'center'),
          col('estate_value', 'قيمة التركة', 'money', 'left'),
          col('lawyers', 'المكلفون'),
          col('updated_at', 'آخر تحديث', 'date', 'center'),
        ],
        estates
      ),
      section(
        'poas',
        'الوكالات المنتهية أو قريبة الانتهاء',
        [
          col('poa_number', 'رقم الوكالة', 'text', 'left'),
          col('client_name', 'الموكل'),
          col('case_number', 'رقم القضية', 'text', 'left'),
          col('subject', 'الموضوع'),
          col('poa_issued_at', 'الإصدار', 'date', 'center'),
          col('poa_expires_at', 'الانتهاء', 'date', 'center'),
          col('days_left', 'المتبقي (يوم)', 'int', 'center'),
          col('state', 'الحالة', 'text', 'center'),
          col('lawyer_name', 'المحامي'),
        ],
        poaRows
      ),
    ],
    notes: [
      `الوكالات المعروضة تنتهي حتى ${filters.to}${filters.from ? ` وابتداءً من ${filters.from}` : ''}.`,
      'التركات تشمل المنتهية والملفات في مرحلة القسمة/الإنهاء؛ تاريخ التحديث يطبق على فلتر الفترة.',
    ],
  };
}

/* ------------------------------------------------------------------ */
/* البيانات والاستجابة                                                 */
/* ------------------------------------------------------------------ */
async function buildReport(env, key, filters) {
  const base = { key, today: filters.today, filters };
  const body = await REPORT_BUILDERS[key](env, filters);
  const lawyer = filters.lawyer ? await lawyerRow(env, filters.lawyer) : null;
  return {
    ...base,
    title: REPORT_DEFINITIONS[key].title,
    description: REPORT_DEFINITIONS[key].description,
    generated_at: new Date().toISOString(),
    filters: {
      from: filters.from,
      to: filters.to,
      currency: filters.currency || '',
      currency_name: filters.currency ? currencyName(filters.currency) : 'كل العملات',
      lawyer_id: filters.lawyer || '',
      lawyer_name: lawyer?.name || 'كل المحامين',
      window: filters.window,
    },
    ...body,
  };
}

function csvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  return `"${raw.replace(/"/g, '""')}"`;
}

function cellText(column, row) {
  const value = row?.[column.key];
  if (value === null || value === undefined || value === '') return '';
  if (column.format === 'money') return String(money(value));
  if (column.format === 'int') return String(Math.round(num(value)));
  return String(value);
}

function csvReport(report) {
  const lines = [];
  lines.push(csvCell(report.title));
  lines.push(csvCell(`الفترة: ${report.filters.from || 'البداية'} — ${report.filters.to || 'النهاية'}`));
  lines.push(csvCell(`العملة: ${report.filters.currency_name} · المحامي: ${report.filters.lawyer_name}`));
  lines.push('');
  if (report.summary?.length) {
    lines.push(csvCell('الملخص'));
    for (const item of report.summary) {
      const value =
        item.format === 'money'
          ? `${money(item.value)}${item.currency ? ` ${item.currency}` : ''}`
          : item.value;
      lines.push([csvCell(item.label), csvCell(value)].join(','));
    }
    lines.push('');
  }
  for (const part of report.sections) {
    lines.push(csvCell(part.title));
    lines.push(part.columns.map((c) => csvCell(c.label)).join(','));
    for (const row of part.rows) {
      lines.push(part.columns.map((c) => csvCell(cellText(c, row))).join(','));
    }
    lines.push('');
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

function xml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function excelReport(report) {
  const cells = [];
  const row = (values, style = '') =>
    `<Row>${values
      .map((value) => {
        if (value === null || value === undefined || value === '') return '<Cell/>';
        const numeric = typeof value === 'number' && Number.isFinite(value);
        return `<Cell${style ? ` ss:StyleID="${style}"` : ''}><Data ss:Type="${numeric ? 'Number' : 'String'}">${xml(
          numeric ? value : String(value)
        )}</Data></Cell>`;
      })
      .join('')}</Row>`;

  cells.push(row([report.title], 'title'));
  cells.push(
    row([
      `الفترة: ${report.filters.from || 'البداية'} — ${report.filters.to || 'النهاية'}`,
      `العملة: ${report.filters.currency_name}`,
      `المحامي: ${report.filters.lawyer_name}`,
    ])
  );
  cells.push('<Row/>');
  if (report.summary?.length) {
    cells.push(row(['الملخص'], 'section'));
    for (const item of report.summary) {
      const numeric = item.format === 'money' || item.format === 'int';
      cells.push(
        row([
          item.label,
          numeric ? Math.round(num(item.value) * 100) / 100 : item.value,
          item.currency || '',
        ])
      );
    }
    cells.push('<Row/>');
  }
  for (const part of report.sections) {
    cells.push(row([part.title], 'section'));
    cells.push(row(part.columns.map((c) => c.label), 'header'));
    for (const item of part.rows) {
      cells.push(
        row(
          part.columns.map((c) => {
            const value = item?.[c.key];
            if (c.format === 'money' || c.format === 'int') return value == null || value === '' ? '' : Number(value);
            return value ?? '';
          })
        )
      );
    }
    cells.push('<Row/>');
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <Styles>
  <Style ss:ID="title"><Font ss:Bold="1" ss:Size="15" ss:Color="#0D1F42"/><Alignment ss:Horizontal="Right"/></Style>
  <Style ss:ID="section"><Font ss:Bold="1" ss:Size="12" ss:Color="#1C3F7D"/><Interior ss:Color="#EEF2FA" ss:Pattern="Solid"/></Style>
  <Style ss:ID="header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0D1F42" ss:Pattern="Solid"/><Alignment ss:Horizontal="Center"/></Style>
 </Styles>
 <Worksheet ss:Name="تقرير" ss:RightToLeft="1">
  <Table>
   <Column ss:Width="120"/><Column ss:Width="120"/><Column ss:Width="100"/><Column ss:Width="100"/>
   <Column ss:Width="100"/><Column ss:Width="100"/><Column ss:Width="100"/><Column ss:Width="100"/>
   <Column ss:Width="100"/><Column ss:Width="100"/>
   ${cells.join('\n')}
  </Table>
 </Worksheet>
</Workbook>`;
}

function displayCell(report, column, row) {
  const value = row?.[column.key];
  if (value === null || value === undefined || value === '') return '—';
  if (column.format === 'money') return `${fmt(value)}${row.currency ? ` ${row.currency}` : ''}`;
  if (column.format === 'int') return fmt(value);
  return String(value);
}

export function printReport(report, office) {
  /* الورق المطبوع مسبقًا: إخفاء الترويسة وترك المسافة العلوية بالملم */
  const prePrinted = office?.paperMode === 'preprinted';
  const topMm = Math.min(80, Math.max(0, Number(office?.paperMarginMm ?? 40) || 0));
  const summary = report.summary?.length
    ? `<div class="summary">${report.summary
        .map(
          (item) =>
            `<div><span>${esc(item.label)}</span><strong>${esc(
              item.format === 'money' ? `${fmt(item.value)}${item.currency ? ` ${item.currency}` : ''}` : fmt(item.value)
            )}</strong>${item.note ? `<small>${esc(item.note)}</small>` : ''}</div>`
        )
        .join('')}</div>`
    : '';
  const sections = report.sections
    .map((part) => {
      const head = part.columns
        .map((c) => `<th class="${c.align === 'left' ? 'left' : c.align === 'center' ? 'center' : ''}">${esc(c.label)}</th>`)
        .join('');
      const body = part.rows.length
        ? part.rows
            .map(
              (row) =>
                `<tr>${part.columns
                  .map(
                    (c) =>
                      `<td class="${c.align === 'left' ? 'left' : c.align === 'center' ? 'center' : ''}">${esc(
                        displayCell(report, c, row)
                      )}</td>`
                  )
                  .join('')}</tr>`
            )
            .join('')
        : `<tr><td colspan="${part.columns.length}" class="empty">لا توجد بيانات في هذه الفترة.</td></tr>`;
      return `<section class="report-section"><h3>${esc(part.title)}</h3>
        <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`;
    })
    .join('');
  const notes = (report.notes || []).length
    ? `<div class="notes">${report.notes.map((note) => `<div>• ${esc(note)}</div>`).join('')}</div>`
    : '';
  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(report.title)}</title>
<style>
  ${sheetStyles({ page: 'A4 portrait', office })}
  .sheet.report { width:210mm; height:297mm; min-height:297mm; padding:${prePrinted ? topMm : 10}mm 11mm 9mm; overflow:hidden; }
  .page-head { flex:0 0 auto; }
  .flow { flex:1 1 auto; min-height:0; overflow:hidden; }
  .sheet.report .lh-foot { position:static; left:auto; right:auto; bottom:auto; margin-top:5px; }
  .sheet.report .lh-page { position:static; text-align:center; margin-top:2px; }
  h1 { text-align:center; margin:2px 0 2px; font-size:19px; color:#0d1f42; }
  .sub { text-align:center; color:#5b6577; font-size:10.5px; margin-bottom:7px; }
  .filters { display:flex; flex-wrap:wrap; gap:6px 18px; border:1px solid #dbe2ef; background:#fafbfe; border-radius:7px; padding:7px 10px; font-size:10.5px; color:#5b6577; margin-bottom:9px; }
  .filters b { color:#0d1f42; }
  .summary { display:grid; grid-template-columns:repeat(4, 1fr); gap:6px; margin:0 0 10px; }
  .summary div { border:1px solid #dbe2ef; border-radius:6px; padding:6px 8px; background:#fbfcff; }
  .summary span { display:block; font-size:9.5px; color:#5b6577; }
  .summary strong { display:block; font-size:13px; color:#0d1f42; margin-top:2px; }
  .summary small { display:block; font-size:8.5px; color:#7b8495; margin-top:2px; }
  .report-section { margin-top:9px; }
  .report-section h3 { font-size:12.5px; color:#1c3f7d; margin:0 0 4px; border-right:3px solid #c1a24e; padding-right:7px; }
  table { width:100%; max-width:100%; table-layout:fixed; border-collapse:collapse; font-size:9.2px; }
  th, td { border:1px solid #dbe2ef; padding:3.5px 5px; vertical-align:top; overflow-wrap:anywhere; word-break:break-word; }
  th { background:#eef2fa; color:#0d1f42; font-weight:700; }
  td { line-height:1.55; }
  .left { text-align:left; } .center { text-align:center; }
  .empty { text-align:center; color:#5b6577; padding:10px; }
  tbody tr:nth-child(even) { background:#fbfcff; }
  .notes { margin-top:10px; padding:7px 9px; border:1px dashed #c8d3e6; font-size:9.5px; color:#5b6577; line-height:1.8; }
  .actions { position:fixed; left:16px; bottom:16px; }
  .actions button { padding:9px 16px; border:0; border-radius:7px; background:#0d1f42; color:#fff; font:inherit; cursor:pointer; }
  @media print {
    .sheet.report { box-shadow:none; margin:0; page-break-after:always; break-after:page; }
    .sheet.report:last-of-type { page-break-after:auto; break-after:auto; }
    .actions { display:none; }
  }
</style></head>
<body><div class="sheet report" data-split-tables="1"${prePrinted ? ' data-preprinted="1"' : ''}>
  ${prePrinted ? '' : `<div class="page-head">${letterheadHeader(office)}</div>`}
  <div class="flow">
    <div>
      <h1>${esc(report.title)}</h1>
      <div class="sub">${esc(report.description)} · أُنشئ في ${esc(new Date(report.generated_at).toLocaleString('ar-LY'))}</div>
    </div>
    <div class="filters">
      <span>الفترة: <b>${esc(report.filters.from || 'البداية')} — ${esc(report.filters.to || 'النهاية')}</b></span>
      <span>العملة: <b>${esc(report.filters.currency_name)}</b></span>
      <span>المحامي: <b>${esc(report.filters.lawyer_name)}</b></span>
      ${report.key === 'upcoming' ? `<span>النطاق: <b>${esc(report.filters.window)} يومًا</b></span>` : ''}
    </div>
    ${summary}
    ${sections}
    ${notes}
  </div>
  ${letterheadFooter(office, { pageLabel: true })}
</div><div class="actions"><button data-print type="button">طباعة / حفظ PDF</button></div>
<script>${paginateScript}</script></body></html>`;
}

function filenameFor(report, ext) {
  return `whb-report-${report.key}-${report.today}.${ext}`;
}

/**
 * يعالج كل مسارات التقارير. يُستدعى من worker/index.js بعد التحقق من الجلسة.
 */
export async function handleReportsRoutes({ request, env, url, method, seg, user }) {
  if (seg[1] !== 'admin' || seg[2] !== 'reports') return null;
  if (!canUseReports(user)) {
    return Response.json({ error: 'التقارير الإدارية والمالية للمدير والمحاسب فقط' }, { status: 403 });
  }
  if (method !== 'GET') return Response.json({ error: 'طريقة الطلب غير مدعومة' }, { status: 405 });

  if (seg[3] === 'meta') {
    const lawyers =
      (
        await env.DB.prepare(
          "SELECT id, name, role FROM users WHERE active = 1 AND role IN ('admin','lawyer','trainee') ORDER BY name"
        ).all()
      ).results || [];
    return Response.json({
      today: isoToday(),
      currencies: CURRENCIES.map(([code, name]) => ({ code, name })),
      lawyers: lawyers.map((row) => ({ ...row, role_label: ROLE_LABELS[row.role] || row.role })),
      reports: REPORT_KEYS.filter((key) => canUseReports(user, key)).map((key) => ({
        key,
        ...REPORT_DEFINITIONS[key],
      })),
    });
  }

  const key = text(seg[3], 40);
  if (!REPORT_KEYS.includes(key)) return Response.json({ error: 'تقرير غير معروف' }, { status: 404 });
  if (!canUseReports(user, key)) {
    return Response.json({ error: 'هذا التقرير متاح لمدير المكتب فقط' }, { status: 403 });
  }
  let filters;
  try {
    filters = filtersFor(key, url.searchParams, isoToday());
  } catch (e) {
    return Response.json({ error: e.message }, { status: 400 });
  }

  let report;
  try {
    report = await buildReport(env, key, filters);
  } catch (e) {
    console.error('report failed', key, e?.stack || e);
    return Response.json({ error: `تعذر إنشاء التقرير: ${e?.message || e}` }, { status: 500 });
  }

  if (seg[4] === 'print') {
    const office = await readOffice(env);
    return htmlResponse(printReport(report, office));
  }
  if (seg[4] === 'export') {
    const format = text(url.searchParams.get('format'), 10).toLowerCase();
    if (format === 'csv') {
      return new Response(csvReport(report), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filenameFor(report, 'csv')}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    if (format === 'excel' || format === 'xls') {
      return new Response(excelReport(report), {
        headers: {
          'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
          'Content-Disposition': `attachment; filename="${filenameFor(report, 'xls')}"`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return Response.json({ error: 'صيغة التصدير يجب أن تكون csv أو excel' }, { status: 400 });
  }

  return Response.json({ report });
}
