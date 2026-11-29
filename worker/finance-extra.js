/**
 * المالية — المسارات المخصّصة فوق الوحدات العامة:
 * - توقيع اتفاقيات الأتعاب وإرفاق نسختها الموقّعة.
 * - سندات القبض/الصرف: صفحة طباعة مستقلة (HTML) وإرفاق السند الموقّع.
 * - نظرة مالية موحّدة (اتفاقيات، مستحقات مستحقة، وكلاء، آخر الحركات).
 *
 * الوكلاء الماليون أنفسهم يُدارون عبر CRUD العام بعد إضافة وحدة `agents`.
 */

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

function tafqit(value) {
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

const CURRENCY_WORDS = { YER: 'ريال يمني', USD: 'دولار أمريكي', SAR: 'ريال سعودي', LYD: 'دينار ليبي' };

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmt(n) {
  return new Intl.NumberFormat('ar-LY', { maximumFractionDigits: 2 }).format(num(n));
}

/* ------------------------------- المسارات ------------------------------- */

export async function handleFinanceRoutes(ctx) {
  const { request, env, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'finance') return null;
  if (!perms?.canWrite?.('finance')) return fail('لا تملك صلاحية الوصول إلى المالية', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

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

    const office = parse(
      (await env.DB.prepare("SELECT setting_value FROM office_settings WHERE setting_key = 'minute_letterhead'").first())?.setting_value,
      {}
    );
    const officeName = text(office.officeName, 200) || 'وَهْب ليكس | WHB Lex';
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
  :root { --ink:#0f3b33; --line:#c9d6d2; }
  * { box-sizing:border-box; }
  body { font-family:"Segoe UI",Tahoma,"Noto Naskh Arabic",sans-serif; margin:0; background:#eef2f1; color:#15221f; }
  .sheet { background:#fff; width:190mm; min-height:120mm; margin:16px auto; padding:14mm; border-top:6px solid var(--ink); box-shadow:0 6px 24px rgba(0,0,0,.12); }
  header { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; border-bottom:2px solid var(--ink); padding-bottom:10px; }
  h1 { font-size:18px; margin:0; color:var(--ink); }
  .meta { font-size:11px; color:#5b6b67; text-align:left; line-height:1.7; }
  h2 { text-align:center; margin:16px 0 4px; font-size:22px; letter-spacing:1px; color:var(--ink); }
  .num { text-align:center; font-size:12px; color:#5b6b67; margin-bottom:14px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { border:1px solid var(--line); padding:8px 10px; vertical-align:top; }
  th { background:#f3f7f6; width:32%; text-align:right; font-weight:600; color:#2c423d; }
  .amount { font-size:20px; font-weight:700; color:var(--ink); }
  .tafqit { background:#f7fbfa; font-size:13px; line-height:1.9; }
  .sign { display:flex; justify-content:space-between; gap:24px; margin-top:28px; font-size:12px; }
  .sign div { flex:1; border-top:1px dashed #8fa5a0; padding-top:8px; text-align:center; color:#4b5f5a; }
  .hint { text-align:center; font-size:11px; color:#7a8a86; margin:12px 0 0; }
  .actions { text-align:center; margin:14px 0 28px; }
  button { background:var(--ink); color:#fff; border:0; padding:10px 22px; border-radius:8px; font-size:14px; cursor:pointer; }
  @media print { body{background:#fff;} .sheet{box-shadow:none;margin:0;width:auto;} .actions,.hint{display:none;} @page{size:A5 landscape; margin:10mm;} }
</style></head>
<body>
  <div class="sheet">
    <header>
      <div>
        <h1>${esc(officeName)}</h1>
        <div style="font-size:11px;color:#5b6b67;line-height:1.8;">
          ${office.department ? esc(office.department) + '<br>' : ''}
          ${office.address ? esc(office.address) + '<br>' : ''}
          ${office.phone ? 'هاتف: ' + esc(office.phone) : ''}
        </div>
      </div>
      <div class="meta">
        رقم السند: <b>${esc(row.reference || row.id.slice(0, 8))}</b><br>
        التاريخ: <b>${esc(date)}</b><br>
        طريقة الدفع: ${esc(row.method || '—')}
      </div>
    </header>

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
    <p class="hint">${esc(office.footer || '')}</p>
  </div>
  <div class="actions"><button onclick="window.print()">طباعة السند</button></div>
</body></html>`;

    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'SAMEORIGIN',
      },
    });
  }

  return null;
}
