/**
 * المالية — المسارات المخصّصة فوق الوحدات العامة:
 * - توقيع اتفاقيات الأتعاب وإرفاق نسختها الموقّعة.
 * - سندات القبض/الصرف: صفحة طباعة مستقلة (HTML) وإرفاق السند الموقّع.
 * - نظرة مالية موحّدة (اتفاقيات، مستحقات مستحقة، وكلاء، آخر الحركات).
 *
 * الوكلاء الماليون أنفسهم يُدارون عبر CRUD العام بعد إضافة وحدة `agents`.
 */

import { readOffice, sheetStyles, letterheadHeader, letterheadFooter, htmlResponse } from './letterhead.js';

const ok = (data) => Response.json(data);
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const text = (v, max = 2000) => String(v ?? '').trim().slice(0, max);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const parse = (value, fallback) => {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

/* ------------------------- تفقيط المبلغ بالعربية ------------------------- */
const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TEENS = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

function under1000(n) {
  const parts = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds) parts.push(HUNDREDS[hundreds]);
  if (rest >= 10 && rest < 20) parts.push(TEENS[rest - 10]);
  else {
    const ones = rest % 10;
    const tens = Math.floor(rest / 10);
    if (ones) parts.push(ONES[ones]);
    if (tens) parts.push(TENS[tens]);
  }
  return parts.filter(Boolean).join(' و');
}

export function tafqit(value) {
  const amount = Math.floor(Math.abs(num(value)));
  const fraction = Math.round((Math.abs(num(value)) - amount) * 100);
  if (amount === 0 && fraction === 0) return 'صفر';
  const groups = [
    [1_000_000_000, 'مليار', 'ملياران', 'مليارات'],
    [1_000_000, 'مليون', 'مليونان', 'ملايين'],
    [1000, 'ألف', 'ألفان', 'آلاف'],
  ];
  let rest = amount;
  const parts = [];
  for (const [size, one, two, many] of groups) {
    const count = Math.floor(rest / size);
    if (!count) continue;
    rest %= size;
    if (count === 1) parts.push(one);
    else if (count === 2) parts.push(two);
    else if (count <= 10) parts.push(`${under1000(count)} ${many}`);
    else parts.push(`${under1000(count)} ${one}`);
  }
  if (rest) parts.push(under1000(rest));
  let out = parts.join(' و');
  if (fraction) out += ` و${under1000(fraction)}`;
  return out;
}

export const CURRENCY_WORDS = { YER: 'ريال يمني', USD: 'دولار أمريكي', SAR: 'ريال سعودي', LYD: 'دينار ليبي' };

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function fmt(n) {
  return new Intl.NumberFormat('ar-LY', { maximumFractionDigits: 2 }).format(num(n));
}

/* ------------------------------- المسارات ------------------------------- */

export async function handleFinanceRoutes(ctx) {
  const { request, env, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'finance') return null;
  if (!perms?.canWrite?.('finance')) return fail('لا تملك صلاحية الوصول إلى المالية', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  /* -------- فواتير الأتعاب -------- */
  if (seg[2] === 'invoices') {
    if (method === 'GET' && !seg[3]) {
      const where = [];
      const params = [];
      const clientId = text(new URL(request.url).searchParams.get('client_id'), 80);
      const caseId = text(new URL(request.url).searchParams.get('case_id'), 80);
      const status = text(new URL(request.url).searchParams.get('status'), 40);
      if (clientId) {
        where.push('i.client_id = ?');
        params.push(clientId);
      }
      if (caseId) {
        where.push('i.case_id = ?');
        params.push(caseId);
      }
      if (status) {
        where.push('i.status = ?');
        params.push(status);
      }
      const rows = await env.DB.prepare(
        `SELECT i.*, c.name AS client_name, k.case_number,
                (SELECT COUNT(*) FROM finance_invoice_items x WHERE x.invoice_id = i.id) AS items_count
           FROM finance_invoices i
           LEFT JOIN clients c ON c.id = i.client_id
           LEFT JOIN cases k ON k.id = i.case_id
          ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
          ORDER BY i.issue_date DESC, i.created_at DESC LIMIT 200`
      )
        .bind(...params)
        .all();
      return ok({ invoices: rows.results || [] });
    }

    if (method === 'POST' && !seg[3]) {
      if (!perms.canEdit) return fail('صلاحيتك للقراءة فقط — لا إصدار', 403);
      const body = await request.json().catch(() => ({}));
      const ids = [...new Set((Array.isArray(body.schedule_ids) ? body.schedule_ids : []).map((id) => text(id, 80)).filter(Boolean))];
      if (!ids.length) return fail('اختر بندًا واحدًا على الأقل من بنود الأتعاب', 400);
      if (ids.length > 100) return fail('الحد الأقصى 100 بند في الفاتورة', 400);
      const marks = ids.map(() => '?').join(',');
      const rows = await env.DB.prepare(
        `SELECT s.id, s.case_id, s.label, s.amount, s.due_date, s.paid, s.currency, s.case_number, c.client_id
           FROM case_fee_schedules s JOIN cases c ON c.id = s.case_id
          WHERE s.id IN (${marks})`
      )
        .bind(...ids)
        .all();
      const schedules = rows.results || [];
      if (schedules.length !== ids.length) return fail('بعض بنود الأتعاب غير موجودة', 404);
      const clientId = text(body.client_id, 80) || schedules[0].client_id;
      if (schedules.some((s) => s.client_id !== clientId)) return fail('البنود المختارة لا تخص الموكل نفسه', 400);
      const caseId = text(body.case_id, 80);
      if (caseId && schedules.some((s) => s.case_id !== caseId)) return fail('البنود المختارة لا تخص القضية المحددة', 400);
      if (schedules.some((s) => Number(s.paid))) return fail('لا يمكن إصدار فاتورة لبند مسدّد بالفعل', 400);
      const currency = text(body.currency, 8).toUpperCase() || schedules[0].currency || 'YER';
      if (!['YER', 'USD', 'SAR', 'LYD'].includes(currency)) return fail('عملة غير مدعومة', 400);
      if (schedules.some((s) => (s.currency || 'YER') !== currency)) return fail('بنود الفاتورة يجب أن تكون بعملة واحدة', 400);
      const already = await env.DB.prepare(
        `SELECT schedule_id FROM finance_invoice_items WHERE schedule_id IN (${marks}) LIMIT 1`
      )
        .bind(...ids)
        .first();
      if (already) return fail('أحد البنود صدرت له فاتورة بالفعل', 409);
      const total = schedules.reduce((sum, s) => sum + num(s.amount), 0);
      if (total <= 0) return fail('إجمالي الفاتورة يجب أن يكون أكبر من صفر', 400);

      const today = new Date().toISOString().slice(0, 10);
      const issueDate = text(body.issue_date, 10) || today;
      let dueDate = text(body.due_date, 10);
      if (!dueDate) {
        const d = new Date(`${issueDate}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + 30);
        dueDate = d.toISOString().slice(0, 10);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        return fail('تاريخ الإصدار أو الاستحقاق غير صالح', 400);
      }
      if (dueDate < issueDate) return fail('تاريخ الاستحقاق قبل تاريخ الإصدار', 400);
      let paidAmount = Math.max(0, num(body.paid_amount));
      let status = text(body.status, 30);
      if (!['مدفوعة', 'مدفوعة جزئيًا', 'مستحقة'].includes(status)) {
        status = paidAmount <= 0 ? 'مستحقة' : paidAmount >= total ? 'مدفوعة' : 'مدفوعة جزئيًا';
      }
      if (status === 'مدفوعة' && paidAmount <= 0) paidAmount = total;
      if (status === 'مستحقة') paidAmount = 0;

      const year = issueDate.slice(0, 4);
      let invoice = null;
      let lastError = null;
      for (let attempt = 0; attempt < 5 && !invoice; attempt += 1) {
        const last = await env.DB.prepare(
          'SELECT seq FROM finance_invoices WHERE invoice_number LIKE ? ORDER BY seq DESC LIMIT 1'
        )
          .bind(`INV-${year}-%`)
          .first();
        const seq = num(last?.seq) + 1;
        const invoiceNumber = `INV-${year}-${String(seq).padStart(4, '0')}`;
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        try {
          await env.DB.prepare(
            `INSERT INTO finance_invoices
              (id, invoice_number, seq, client_id, case_id, currency, issue_date, due_date, status,
               subtotal, total, paid_amount, notes, created_by, created_at, updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
          )
            .bind(
              id, invoiceNumber, seq, clientId, caseId || (new Set(schedules.map((s) => s.case_id)).size === 1 ? schedules[0].case_id : null),
              currency, issueDate, dueDate, status, total, total, paidAmount, text(body.notes, 2000) || null,
              user.id, now, now
            )
            .run();
          invoice = { id, invoice_number: invoiceNumber, seq };
        } catch (error) {
          lastError = error;
          if (!/UNIQUE|constraint/i.test(String(error?.message || error))) break;
        }
      }
      if (!invoice) return fail(lastError?.message || 'تعذر توليد رقم الفاتورة', 500);

      const items = schedules.map((s) => ({
        id: crypto.randomUUID(),
        schedule_id: s.id,
        description: `${s.label || 'بند أتعاب'}${s.case_number ? ' — ' + s.case_number : ''}`,
        amount: num(s.amount),
      }));
      try {
        await env.DB.batch(
          items.map((item) =>
            env.DB.prepare(
              'INSERT INTO finance_invoice_items (id, invoice_id, schedule_id, description, amount, created_at) VALUES (?,?,?,?,?,?)'
            ).bind(item.id, invoice.id, item.schedule_id, item.description, item.amount, new Date().toISOString())
          )
        );
      } catch (error) {
        await env.DB.prepare('DELETE FROM finance_invoices WHERE id = ?').bind(invoice.id).run().catch(() => {});
        return fail('تعذر حفظ بنود الفاتورة: ' + (error?.message || 'خطأ غير معروف'), 500);
      }
      return Response.json(
        { invoice: { ...invoice, client_id: clientId, case_id: caseId || null, currency, issue_date: issueDate, due_date: dueDate, status, total, paid_amount: paidAmount, items } },
        { status: 201 }
      );
    }

    if (method === 'GET' && seg[3] && seg[4] === 'print') {
      const invoice = await env.DB.prepare(
        `SELECT i.*, c.name AS client_name, c.code AS client_code, c.phone AS client_phone,
                k.case_number, k.subject AS case_subject
           FROM finance_invoices i
           LEFT JOIN clients c ON c.id = i.client_id
           LEFT JOIN cases k ON k.id = i.case_id
          WHERE i.id = ?`
      )
        .bind(seg[3])
        .first();
      if (!invoice) return fail('الفاتورة غير موجودة', 404);
      const items = (
        await env.DB.prepare('SELECT * FROM finance_invoice_items WHERE invoice_id = ? ORDER BY created_at ASC')
          .bind(invoice.id)
          .all()
      ).results || [];
      const office = await readOffice(env);
      const currencyName = CURRENCY_WORDS[invoice.currency] || invoice.currency;
      const remaining = Math.max(0, num(invoice.total) - num(invoice.paid_amount));
      const statusColor = invoice.status === 'مدفوعة' ? '#17623a' : invoice.status === 'مدفوعة جزئيًا' ? '#8a5a00' : '#9a1b1b';
      const rows = items
        .map(
          (item, index) => `<tr><td>${index + 1}</td><td>${esc(item.description)}</td><td class="num">${fmt(item.amount)}</td></tr>`
        )
        .join('');
      const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>فاتورة أتعاب ${esc(invoice.invoice_number)}</title>
<style>
  ${sheetStyles({ page: 'A4 portrait', office })}
  .sheet { width:210mm; min-height:297mm; padding:12mm; }
  h2 { text-align:center; margin:12px 0 3px; font-size:22px; color:var(--navy); }
  .num-line { text-align:center; font-size:12px; color:var(--muted); margin-bottom:12px; }
  .meta { display:grid; grid-template-columns:1fr 1fr; gap:8px 18px; font-size:12px; border:1px solid #dbe2ef; border-radius:8px; padding:10px 12px; margin-bottom:12px; background:#fafbfe; }
  .meta span { display:flex; justify-content:space-between; gap:8px; color:var(--muted); }
  .meta b { color:var(--navy); font-weight:600; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th, td { border:1px solid #dbe2ef; padding:7px 9px; }
  th { background:#f4f7ff; color:var(--navy); text-align:right; }
  td.num { text-align:left; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .totals { margin-top:12px; margin-right:auto; width:62%; font-size:12.5px; }
  .totals div { display:flex; justify-content:space-between; padding:6px 9px; border-bottom:1px solid #dbe2ef; }
  .totals .grand { background:#f4f7ff; font-weight:700; color:var(--navy); border:1px solid #dbe2ef; }
  .tafqit { margin-top:10px; padding:10px; background:#fafbfe; border:1px dashed #c8d3e6; font-size:12px; line-height:1.9; }
  .status { text-align:center; margin:10px 0; font-weight:700; color:${statusColor}; }
  .sign { display:flex; justify-content:space-between; gap:28px; margin-top:28px; font-size:12px; color:var(--muted); }
  .sign div { flex:1; border-top:1px dashed #a9b6cf; padding-top:8px; text-align:center; }
</style></head>
<body>
  <div class="sheet">
    ${letterheadHeader(office)}
    <h2>فاتورة أتعاب</h2>
    <div class="num-line">رقم الفاتورة: <b>${esc(invoice.invoice_number)}</b></div>
    <div class="meta">
      <span>الموكل: <b>${esc(invoice.client_name || '—')}</b></span>
      <span>كود الموكل: <b>${esc(invoice.client_code || '—')}</b></span>
      <span>القضية: <b>${esc(invoice.case_number || 'متعددة / غير محددة')}</b></span>
      <span>العملة: <b>${esc(currencyName)} (${esc(invoice.currency)})</b></span>
      <span>تاريخ الإصدار: <b>${esc(invoice.issue_date)}</b></span>
      <span>تاريخ الاستحقاق: <b>${esc(invoice.due_date || '—')}</b></span>
    </div>
    <div class="status">حالة الفاتورة: ${esc(invoice.status)}</div>
    <table>
      <thead><tr><th style="width:36px">م</th><th>البيان</th><th style="width:130px">المبلغ</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="totals">
      <div><span>الإجمالي</span><b>${fmt(invoice.total)} ${esc(invoice.currency)}</b></div>
      <div><span>المدفوع</span><b>${fmt(invoice.paid_amount)} ${esc(invoice.currency)}</b></div>
      <div class="grand"><span>المتبقي</span><b>${fmt(remaining)} ${esc(invoice.currency)}</b></div>
    </div>
    <div class="tafqit">المبلغ كتابةً: ${esc(tafqit(invoice.total))} ${esc(currencyName)}${invoice.currency === 'YER' ? ' لا غير' : ''}</div>
    ${invoice.notes ? `<div class="tafqit">ملاحظات: ${esc(invoice.notes)}</div>` : ''}
    <div class="sign"><div>المحاسب</div><div>الموكل</div><div>ختم المكتب</div></div>
    ${letterheadFooter(office)}
  </div>
  <div class="actions"><button onclick="window.print()">طباعة الفاتورة</button></div>
</body></html>`;
      return htmlResponse(html);
    }
    return null;
  }

  /* -------- نظرة مالية موحّدة -------- */
  if (seg[2] === 'overview' && method === 'GET') {
    const [agreements, charges, agents, transactions, signed] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS n FROM finance_agreements').first(),
      env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount),0) AS total FROM finance_charges').first(),
      env.DB.prepare('SELECT COUNT(*) AS n FROM finance_agents WHERE active = 1').first(),
      env.DB.prepare('SELECT COUNT(*) AS n FROM finance_transactions').first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM finance_agreements WHERE status = 'موقّعة'").first(),
    ]);
    const due = await env.DB.prepare(
      `SELECT id, title, amount, due_date, client_id, case_id FROM finance_charges
        WHERE due_date IS NOT NULL AND substr(due_date,1,10) <= ? ORDER BY due_date ASC LIMIT 20`
    )
      .bind(new Date().toISOString().slice(0, 10))
      .all();
    return ok({
      counts: {
        agreements: num(agreements?.n),
        signed_agreements: num(signed?.n),
        charges: num(charges?.n),
        charges_total: num(charges?.total),
        agents: num(agents?.n),
        transactions: num(transactions?.n),
      },
      due_charges: due.results || [],
    });
  }

  /* -------- توقيع اتفاقية أتعاب -------- */
  if (seg[2] === 'agreements' && seg[3] && seg[4] === 'sign' && method === 'POST') {
    if (!perms.canEdit) return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);
    const agreement = await env.DB.prepare('SELECT * FROM finance_agreements WHERE id = ?').bind(seg[3]).first();
    if (!agreement) return fail('الاتفاقية غير موجودة', 404);
    const body = await request.json().catch(() => ({}));
    const fileKey = text(body.file_key, 500);
    if (!fileKey) return fail('ارفع نسخة الاتفاقية الموقّعة أولًا', 400);
    const signedAt = new Date().toISOString();
    try {
      await env.DB.prepare(
        `UPDATE finance_agreements
            SET status = 'موقّعة', signed_key = ?, signed_name = ?, signed_mime = ?, signed_size = ?,
                signed_at = ?, updated_at = ?
          WHERE id = ?`
      )
        .bind(
          fileKey,
          text(body.file_name, 300) || 'اتفاقية موقعة',
          text(body.mime, 120) || 'application/octet-stream',
          num(body.size),
          signedAt,
          signedAt,
          seg[3]
        )
        .run();
    } catch (e) {
      return fail(`تعذّر حفظ التوقيع: ${e?.message || e}`, 400);
    }
    const row = await env.DB.prepare('SELECT * FROM finance_agreements WHERE id = ?').bind(seg[3]).first();
    return ok({ item: row, signed_at: signedAt });
  }

  /* -------- إرفاق السند الموقّع على حركة -------- */
  if (seg[2] === 'transactions' && seg[3] && seg[4] === 'voucher' && method === 'POST') {
    if (!perms.canEdit) return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);
    const row = await env.DB.prepare('SELECT * FROM finance_transactions WHERE id = ?').bind(seg[3]).first();
    if (!row) return fail('الحركة غير موجودة', 404);
    const body = await request.json().catch(() => ({}));
    const fileKey = text(body.file_key, 500);
    if (!fileKey) return fail('ارفع صورة/ملف السند الموقّع أولًا', 400);
    await env.DB.prepare(
      `UPDATE finance_transactions
          SET voucher_key = ?, voucher_name = ?, voucher_mime = ?, voucher_size = ?
        WHERE id = ?`
    )
      .bind(fileKey, text(body.file_name, 300) || 'سند موقّع', text(body.mime, 120) || 'application/octet-stream', num(body.size), seg[3])
      .run();
    const after = await env.DB.prepare('SELECT * FROM finance_transactions WHERE id = ?').bind(seg[3]).first();
    return ok({ item: after });
  }

  /* -------- سند قبض/صرف قابل للطباعة -------- */
  if (seg[2] === 'transactions' && seg[3] && seg[4] === 'voucher' && method === 'GET') {
    const row = await env.DB.prepare(
      `SELECT t.*, c.name AS client_name, c.phone AS client_phone, cs.case_number, cs.subject AS case_subject
         FROM finance_transactions t
         LEFT JOIN clients c ON c.id = t.client_id
         LEFT JOIN cases cs ON cs.id = t.case_id
        WHERE t.id = ?`
    )
      .bind(seg[3])
      .first();
    if (!row) return fail('الحركة غير موجودة', 404);

    const office = await readOffice(env);
    const officeName = office.name;
    const isReceipt = row.direction === 'قبض';
    const title = isReceipt ? 'سند قبض' : 'سند صرف';
    const currency = CURRENCY_WORDS[row.currency] || row.currency;
    const partyLabel = isReceipt ? 'استُلم من' : 'صُرف إلى';
    const party = isReceipt
      ? row.payee || row.beneficiary || row.client_name || '—'
      : row.beneficiary || row.payee || row.client_name || '—';
    const date = String(row.txn_date || '').slice(0, 10);
    const html = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ${esc(row.reference || row.id.slice(0, 8))}</title>
<style>
  ${sheetStyles({ page: 'A5 landscape', office })}
  .sheet { width:190mm; min-height:120mm; padding:12mm; border-top:6px solid var(--navy); }
  h2 { text-align:center; margin:14px 0 2px; font-size:21px; letter-spacing:1px; color:var(--navy); }
  .voucher-meta { display:flex; justify-content:space-between; gap:10px; font-size:11px; color:var(--muted); margin-top:8px; }
  .num { text-align:center; font-size:12px; color:var(--muted); margin-bottom:12px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { border:1px solid #dbe2ef; padding:8px 10px; vertical-align:top; }
  th { background:#f4f7ff; width:32%; text-align:right; font-weight:600; color:var(--navy); }
  .amount { font-size:20px; font-weight:700; color:var(--navy); }
  .tafqit { background:#fafbfe; font-size:13px; line-height:1.9; }
  .sign { display:flex; justify-content:space-between; gap:24px; margin-top:24px; font-size:12px; }
  .sign div { flex:1; border-top:1px dashed #a9b6cf; padding-top:8px; text-align:center; color:var(--muted); }
  .hint { text-align:center; font-size:11px; color:#8792a6; margin:12px 0 0; }
</style></head>
<body>
  <div class="sheet">
    ${letterheadHeader(office)}
    <div class="voucher-meta">
      <span>رقم السند: <b>${esc(row.reference || row.id.slice(0, 8))}</b></span>
      <span>التاريخ: <b>${esc(date)}</b></span>
      <span>طريقة الدفع: ${esc(row.method || '—')}</span>
    </div>

    <h2>${title}</h2>
    <div class="num">${esc(title)} رقم ${esc(row.reference || row.id.slice(0, 8))} — ${esc(row.kind || '')}</div>

    <table>
      <tr><th>${partyLabel}</th><td>${esc(party)}</td></tr>
      <tr><th>المبلغ</th><td><span class="amount">${fmt(row.amount)} ${esc(currency)}</span></td></tr>
      <tr><th>المبلغ كتابةً</th><td class="tafqit">${esc(tafqit(row.amount))} ${esc(currency)}${row.currency !== 'YER' ? '' : ' لا غير'}</td></tr>
      <tr><th>البيان</th><td>${esc(row.note || row.kind || '—')}</td></tr>
      ${row.case_number ? `<tr><th>القضية</th><td>${esc(row.case_number)} — ${esc(row.case_subject || '')}</td></tr>` : ''}
      ${row.client_name ? `<tr><th>الموكل</th><td>${esc(row.client_name)}${row.client_phone ? ' — ' + esc(row.client_phone) : ''}</td></tr>` : ''}
    </table>

    <div class="sign">
      <div>المحاسب</div>
      <div>${isReceipt ? 'المستلم' : 'المستفيد'}</div>
      <div>ختم المكتب</div>
    </div>
    ${letterheadFooter(office)}
  </div>
  <div class="actions"><button onclick="window.print()">طباعة السند</button></div>
</body></html>`;

    return htmlResponse(html);
  }

  return null;
}
