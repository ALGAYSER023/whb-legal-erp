/**
 * العرائض والمذكرات — تحرير داخل النظام ثم طباعة على ورقة A4 بترويسة المكتب.
 *
 * كل مستند يُولَّد هنا يحمل: شعار المكتب واسمه وبيانات التواصل (من الإعدادات)،
 * بيانات القضية تلقائيًا، ثم متن المحرَّر، وتوقيع المكتب، وتذييل الترويسة.
 * التخزين في case_drafts (مسودة/معتمدة) والطباعة عبر /api/drafts/:id/print.
 */
import { esc, readOffice, sheetStyles, letterheadHeader, letterheadFooter } from './letterhead.js';

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const text = (v, max = 20000) => String(v ?? '').trim().slice(0, max);
const nowIso = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();

export const DRAFT_KINDS = ['عريضة دعوى', 'مذكرة دفاع', 'إنذار قانوني', 'طلب/التماس', 'مراسلة', 'أخرى'];
const STATUSES = ['مسودة', 'معتمدة'];

const DRAFT_FIELDS = `d.id, d.case_id, d.client_id, d.kind, d.title, d.body, d.status,
  d.library_refs, d.created_by, d.created_at, d.updated_at,
  c.case_number, c.court, c.subject AS case_subject, c.opponent_name,
  cl.name AS client_name`;


/** مراجع مكتبية مستخدمة في المستند — تُخزَّن JSON وتُعاد مصفوفة للواجهة */
function cleanRefs(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of input.slice(0, 30)) {
    const id = text(raw?.id, 100);
    const reference = text(raw?.reference, 300);
    if (!id || !reference || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      reference,
      law: text(raw?.law, 300),
      quote: text(raw?.quote, 2000),
    });
  }
  return out;
}

function hydrateDraft(row) {
  if (!row) return row;
  let refs = [];
  try {
    refs = JSON.parse(row.library_refs || '[]');
  } catch {
    refs = [];
  }
  return { ...row, library_refs: Array.isArray(refs) ? refs : [] };
}

/** صلاحية فتح القضية: المحامي والمتدرب مقصوران على ما أُسند إليهما */
async function draftCase(env, caseId, user) {
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  return env.DB.prepare(
    `SELECT id, case_number, court, subject, opponent_name FROM cases WHERE id = ?${
      scoped ? ' AND assigned_lawyer_id = ?' : ''
    }`
  )
    .bind(...(scoped ? [caseId, user.id] : [caseId]))
    .first();
}

function bodyHtml(body) {
  const blocks = String(body || '')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (!blocks.length) return '<p class="lead">—</p>';
  return blocks
    .map((block) =>
      `<p>${block
        .split('\n')
        .map((line) => esc(line))
        .join('<br>')}</p>`
    )
    .join('');
}

function printHtml(draft, office) {
  const ref = `DRF-${String(draft.id).slice(0, 6).toUpperCase()}`;
  const today = new Date().toISOString().slice(0, 10);
  const rows = [
    draft.court ? `<div><b>المحكمة</b><span>${esc(draft.court)}</span></div>` : '',
    draft.case_number ? `<div><b>رقم القضية</b><span>${esc(draft.case_number)}</span></div>` : '',
    draft.case_subject ? `<div><b>الموضوع</b><span>${esc(draft.case_subject)}</span></div>` : '',
    draft.client_name ? `<div><b>الموكل</b><span>${esc(draft.client_name)}</span></div>` : '',
    draft.opponent_name ? `<div><b>الخصم</b><span>${esc(draft.opponent_name)}</span></div>` : '',
  ].filter(Boolean);

  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(draft.title)} — ${esc(office.name)}</title>
<style>${sheetStyles({ page: 'A4 portrait' })}
  .refs { margin-top: 22px; font-size: 12px; color: #35435f; }
  .refs h3 { font-size: 13px; color: var(--navy); margin: 0 0 6px; border-bottom: 1px solid #e3e8f2; padding-bottom: 4px; }
  .refs ol { margin: 0; padding-inline-start: 18px; }
  .refs li { margin-bottom: 6px; line-height: 1.8; }
  .ref-quote { color: var(--muted); font-size: 11.5px; }
</style></head>
<body>
  <div class="sheet">
    ${letterheadHeader(office)}
    <div class="doc-meta">
      <span>المرجع: ${esc(ref)}</span>
      <span>التاريخ: ${esc(today)}</span>
    </div>
    <div class="doc-kind">${esc(draft.kind)}</div>
    <h1 class="doc-title">${esc(draft.title)}</h1>
    ${rows.length ? `<section class="case-box">${rows.join('')}</section>` : ''}
    <section class="body">${bodyHtml(draft.body)}</section>
    ${(draft.library_refs || []).length
      ? `<section class="refs">
          <h3>المراجع القانونية المستخدمة</h3>
          <ol>${draft.library_refs
            .map(
              (ref, i) =>
                `<li><b>${esc(ref.reference)}</b>${ref.law ? ` — ${esc(ref.law)}` : ''}${
                  ref.quote ? `<div class="ref-quote">«${esc(ref.quote)}»</div>` : ''
                }</li>`
            )
            .join('')}</ol>
        </section>`
      : ''}
    <p class="respect">وتفضلوا بقبول فائق الاحترام.</p>
    <div class="sign">
      <div class="sign-box">
        <div>${esc(office.name)}</div>
        <div class="sign-line">المحامي المختص</div>
      </div>
    </div>
    ${letterheadFooter(office)}
  </div>
  <div class="actions">
    <button onclick="window.print()">طباعة / حفظ PDF</button>
    <div class="hint">اختر «حفظ كـ PDF» في نافذة الطباعة لحفظ نسخة إلكترونية.</div>
  </div>
</body></html>`;
}

export async function handleDraftRoutes({ request, env, path, method, seg, user, perms, sameOrigin }) {
  if (seg[1] !== 'drafts') return null;
  if (!perms.modules.includes('documents')) return fail('لا تملك صلاحية العرائض والمذكرات', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  const canWrite = perms.canWrite('documents');
  const id = seg[2];


  /* ---- مراجع المكتبة المرتبطة بالقضية (للاقتباس داخل المذكرة) ---- */
  if (seg[2] === 'reference-options' && method === 'GET') {
    const caseId = text(new URL(request.url).searchParams.get('case_id'), 100);
    if (!caseId) return fail('اختر قضية أولًا');
    const caseRow = await draftCase(env, caseId, user);
    if (!caseRow) return fail('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
    const rows = await env.DB.prepare(
      `SELECT s.id, s.kind, s.reference, s.law, s.court, s.year, s.text, s.source_org,
              l.created_at AS linked_at
         FROM case_library_links l
         JOIN legal_sources s ON s.id = l.source_id
        WHERE l.case_id = ?
        ORDER BY l.created_at DESC LIMIT 50`
    )
      .bind(caseId)
      .all();
    const items = (rows.results || []).map((r) => ({
      id: r.id,
      kind: r.kind,
      reference: r.reference,
      law: r.law,
      court: r.court,
      year: r.year,
      source_org: r.source_org,
      linked_at: r.linked_at,
      excerpt: String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, 220),
      quote: String(r.text || '').trim().slice(0, 2000),
    }));
    return ok({ case: caseRow, items });
  }

  /* ---- الطباعة بترويسة المكتب ---- */
  if (id && seg[3] === 'print' && method === 'GET') {
    const draft = await env.DB.prepare(
      `SELECT ${DRAFT_FIELDS}
         FROM case_drafts d
         LEFT JOIN cases c ON c.id = d.case_id
         LEFT JOIN clients cl ON cl.id = COALESCE(d.client_id, c.client_id)
        WHERE d.id = ?`
    )
      .bind(id)
      .first();
    if (!draft) return fail('المستند غير موجود', 404);
    const office = await readOffice(env);
    return new Response(printHtml(hydrateDraft(draft), office), {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'SAMEORIGIN',
      },
    });
  }

  /* ---- قراءة مستند واحد ---- */
  if (id && method === 'GET') {
    const draft = await env.DB.prepare(
      `SELECT ${DRAFT_FIELDS}
         FROM case_drafts d
         LEFT JOIN cases c ON c.id = d.case_id
         LEFT JOIN clients cl ON cl.id = COALESCE(d.client_id, c.client_id)
        WHERE d.id = ?`
    )
      .bind(id)
      .first();
    if (!draft) return fail('المستند غير موجود', 404);
    return ok({ item: hydrateDraft(draft) });
  }

  /* ---- القائمة ---- */
  if (!id && method === 'GET') {
    const rows = await env.DB.prepare(
      `SELECT ${DRAFT_FIELDS}
         FROM case_drafts d
         LEFT JOIN cases c ON c.id = d.case_id
         LEFT JOIN clients cl ON cl.id = COALESCE(d.client_id, c.client_id)
        ORDER BY d.updated_at DESC LIMIT 300`
    ).all();
    return ok({ items: (rows.results || []).map(hydrateDraft), kinds: DRAFT_KINDS });
  }

  /* ---- إنشاء ---- */
  if (!id && method === 'POST') {
    if (!canWrite) return fail('لا تملك صلاحية تحرير المستندات', 403);
    const body = await request.json().catch(() => ({}));
    const title = text(body.title, 300);
    const kind = DRAFT_KINDS.includes(body.kind) ? body.kind : DRAFT_KINDS[0];
    if (!title) return fail('عنوان المستند مطلوب');
    const status = STATUSES.includes(body.status) ? body.status : 'مسودة';
    const caseId = text(body.case_id, 100) || null;
    let clientId = text(body.client_id, 100) || null;
    if (caseId) {
      const row = await draftCase(env, caseId, user);
      if (!row) return fail('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
      const full = await env.DB.prepare('SELECT client_id FROM cases WHERE id = ?').bind(caseId).first();
      clientId = clientId || full?.client_id || null;
    }
    const draftId = uuid();
    const at = nowIso();
    await env.DB.prepare(
      `INSERT INTO case_drafts (id, case_id, client_id, kind, title, body, status, library_refs, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        draftId,
        caseId,
        clientId,
        kind,
        title,
        text(body.body, 200000),
        status,
        JSON.stringify(cleanRefs(body.library_refs)),
        user.id,
        at,
        at
      )
      .run();
    const item = await env.DB.prepare(`SELECT ${DRAFT_FIELDS} FROM case_drafts d LEFT JOIN cases c ON c.id = d.case_id LEFT JOIN clients cl ON cl.id = COALESCE(d.client_id, c.client_id) WHERE d.id = ?`)
      .bind(draftId)
      .first();
    return ok({ item: hydrateDraft(item) }, 201);
  }

  /* ---- تعديل ---- */
  if (id && (method === 'PUT' || method === 'PATCH')) {
    if (!canWrite) return fail('لا تملك صلاحية تحرير المستندات', 403);
    const current = await env.DB.prepare('SELECT * FROM case_drafts WHERE id = ?').bind(id).first();
    if (!current) return fail('المستند غير موجود', 404);
    const body = await request.json().catch(() => ({}));
    const title = 'title' in body ? text(body.title, 300) : current.title;
    if (!title) return fail('عنوان المستند مطلوب');
    const kind = 'kind' in body && DRAFT_KINDS.includes(body.kind) ? body.kind : current.kind;
    const status = 'status' in body && STATUSES.includes(body.status) ? body.status : current.status;
    const caseId = 'case_id' in body ? text(body.case_id, 100) || null : current.case_id;
    if (caseId && caseId !== current.case_id && !(await draftCase(env, caseId, user))) {
      return fail('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
    }
    const draftBody = 'body' in body ? text(body.body, 200000) : current.body;
    const libraryRefs = 'library_refs' in body ? JSON.stringify(cleanRefs(body.library_refs)) : current.library_refs;
    await env.DB.prepare(
      'UPDATE case_drafts SET title = ?, kind = ?, status = ?, case_id = ?, body = ?, library_refs = ?, updated_at = ? WHERE id = ?'
    )
      .bind(title, kind, status, caseId, draftBody, libraryRefs, nowIso(), id)
      .run();
    const item = await env.DB.prepare(`SELECT ${DRAFT_FIELDS} FROM case_drafts d LEFT JOIN cases c ON c.id = d.case_id LEFT JOIN clients cl ON cl.id = COALESCE(d.client_id, c.client_id) WHERE d.id = ?`)
      .bind(id)
      .first();
    return ok({ item: hydrateDraft(item) });
  }

  /* ---- حذف ---- */
  if (id && method === 'DELETE') {
    if (!canWrite) return fail('لا تملك صلاحية حذف المستندات', 403);
    const current = await env.DB.prepare('SELECT created_by FROM case_drafts WHERE id = ?').bind(id).first();
    if (!current) return fail('المستند غير موجود', 404);
    if (user.role !== 'admin' && current.created_by !== user.id) {
      return fail('حذف مستند محرِّره غيره متاح للمدير فقط', 403);
    }
    await env.DB.prepare('DELETE FROM case_drafts WHERE id = ?').bind(id).run();
    return ok({ ok: true });
  }

  return null;
}
