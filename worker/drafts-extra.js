/**
 * العرائض والمذكرات — تحرير داخل النظام ثم طباعة على ورقة A4 بترويسة المكتب.
 *
 * كل مستند يُولَّد هنا يحمل: شعار المكتب واسمه وبيانات التواصل (من الإعدادات)،
 * بيانات القضية تلقائيًا، ثم متن المحرَّر، وتوقيع المكتب، وتذييل الترويسة.
 * التخزين في case_drafts (مسودة → معتمدة مقفلة → نسخة جديدة) والطباعة عبر /api/drafts/:id/print.
 */
import { esc, readOffice, htmlResponse, letterheadDocumentHtml, sanitizeDocumentHtml } from './letterhead.js';
import { docxResponse } from './draft-docx.js';
import { buildDraftPdf } from './pdf-draft.js';
import { archiveClientEntry, ensureClientArchiveSchema } from './client-archive.js';
import { engineMessage } from './server-engine.js';

const LETTERHEAD_MODES = ['office', 'official', 'blank'];
const cleanMode = (value, fallback = 'office') =>
  LETTERHEAD_MODES.includes(String(value)) ? String(value) : fallback;

/** يربط المذكرة بملف الموكل وأرشيف القضية — لا يُفشل الحفظ إن تعذّر */
async function linkDraftToArchive(env, user, draft, pdf = null) {
  if (!draft?.client_id) return;
  try {
    await ensureClientArchiveSchema(env);
    await archiveClientEntry(env, user, {
      clientId: draft.client_id,
      kind: 'document',
      refId: String(draft.id),
      title: `${draft.kind || 'مستند'} — ${draft.title || ''}`.slice(0, 300),
      caseNumber: draft.case_number || null,
      happenedAt: String(draft.updated_at || draft.created_at || '').slice(0, 10),
      fileKey: pdf?.fileKey || null,
      fileName: pdf?.fileName || null,
      fileMime: pdf?.fileMime || null,
      fileSize: pdf?.fileSize || 0,
    });
  } catch {
    /* الربط مساعد — المستند محفوظ */
  }
}

/** نسخة PDF من المستند في ملف القضية عند الاعتماد */
async function attachApprovedToCase(env, user, draft, pdf, sha256) {
  if (!draft?.case_id || !draft?.client_id || !pdf?.key) return;
  try {
    const existing = await env.DB.prepare(
      "SELECT id FROM case_documents WHERE case_id = ? AND file_key = ? LIMIT 1"
    )
      .bind(draft.case_id, pdf.key)
      .first();
    if (existing) return;
    await env.DB.prepare(
      `INSERT INTO case_documents
         (id, case_id, client_id, category, title, description, file_key, file_name, mime, size,
          file_hash, uploaded_by, uploader_role, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        crypto.randomUUID(),
        draft.case_id,
        draft.client_id,
        'مذكرة/عريضة',
        `${draft.kind || 'مستند'} — ${draft.title || ''}`.slice(0, 200),
        `النسخة المعتمدة v${draft.version || 1} — ${draft.case_number || ''}`.slice(0, 500),
        pdf.key,
        pdf.name || 'draft.pdf',
        'application/pdf',
        pdf.size || 0,
        sha256 || null,
        user.id,
        user.role || null,
        nowIso()
      )
      .run();
  } catch {
    /* نسخة الملف مساعدة — الاعتماد قائم */
  }
}

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const text = (v, max = 20000) => String(v ?? '').trim().slice(0, max);
const nowIso = () => new Date().toISOString();

/**
 * متن المستند يُحفظ HTML غنيًا، وكل وسم/نمط يستهلك أحرفًا لا تظهر في المطبوع،
 * فحدّ ٢٠ ألف حرف كان يقصّ المذكرات الطويلة بصمت. نرفع الحد إلى مليوني حرف،
 * ونرفض التجاوز برسالة صريحة بدل القص الصامت حتى لا يضيع شيء دون علم المحرِّر.
 */
export const MAX_DRAFT_BODY = 2_000_000;
const bodyLimitLabel = new Intl.NumberFormat('ar-EG').format(MAX_DRAFT_BODY);

/** يعيد { value } كما هو (بلا قص) أو { error } إن تجاوز الحد */
export function draftBodyValue(raw) {
  const value = String(raw ?? '').trim();
  if (value.length > MAX_DRAFT_BODY) {
    return {
      error: `متن المستند أطول من الحد المسموح (${bodyLimitLabel} حرف) — قسّمه إلى مستندين أو أكثر ثم أعد الحفظ.`,
    };
  }
  return { value };
}
const uuid = () => crypto.randomUUID();

const DRAFT_KINDS = ['عريضة دعوى', 'مذكرة دفاع', 'إنذار قانوني', 'طلب/التماس', 'مراسلة', 'أخرى'];

const DRAFT_FIELDS = `d.id, d.case_id, d.client_id, d.kind, d.title, d.body,
  d.library_refs, d.letterhead_mode, d.version, d.parent_id, d.locked,
  d.approved_by_name, d.approved_at,
  d.approved_sha256,
  d.approval_requested_at, d.returned_reason, d.returned_by_name, d.returned_at,
  d.created_by, d.created_at, d.updated_at,
  c.case_number, c.court, c.subject AS case_subject, c.opponent_name, c.assigned_lawyer_id,
  cl.name AS client_name, u.name AS created_by_name`;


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
  return {
    ...row,
    library_refs: Array.isArray(refs) ? refs : [],
    letterhead_mode: cleanMode(row.letterhead_mode),
  };
}


/** قراءة مستند واحد مع بيانات القضية والموكل — مصدر واحد لكل المسارات */
const getDraft = (env, id) =>
  env.DB.prepare(
    `SELECT ${DRAFT_FIELDS}
       FROM case_drafts d
       LEFT JOIN cases c ON c.id = d.case_id
       LEFT JOIN clients cl ON cl.id = COALESCE(d.client_id, c.client_id)
       LEFT JOIN users u ON u.id = d.created_by
      WHERE d.id = ?`
  )
    .bind(id)
    .first();

/** صلاحية فتح القضية: المحامي والمتدرب مقصوران على ما أُسند إليهما */
async function draftCase(env, caseId, user) {
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  return env.DB.prepare(
    `SELECT id, case_number, court, subject, opponent_name, client_id FROM cases WHERE id = ?${
      scoped ? ' AND assigned_lawyer_id = ?' : ''
    }`
  )
    .bind(...(scoped ? [caseId, user.id] : [caseId]))
    .first();
}


/** من يملك اعتماد المستند: المحامي ومدير المكتب فقط */
const canApprove = (user) => user.role === 'admin' || user.role === 'lawyer';

/** هل المستند بانتظار اعتماد فعليًا؟ (طلب صريح من محرِّر لا يملك الاعتماد) */
const isPendingApproval = (draft) => !draft.locked && Boolean(draft.approval_requested_at);

/**
 * صلاحية اعتماد المستند: المدير دائمًا، والمحامي إن كانت القضية بلا إسناد،
 * أو مسندة إليه، أو مسندة لمحامٍ فوّضه مؤقتًا (التفويض المنتهي لا يُحتسب).
 */
async function canApproveDraft(env, user, draft) {
  if (user.role === 'admin') return true;
  if (user.role !== 'lawyer') return false;
  const assigned = draft.assigned_lawyer_id;
  if (!assigned || assigned === user.id) return true;
  const owner = await env.DB.prepare(
    'SELECT approval_delegate_id, approval_delegate_until FROM users WHERE id = ?'
  ).bind(assigned).first();
  return Boolean(
    owner?.approval_delegate_id === user.id &&
      owner.approval_delegate_until &&
      owner.approval_delegate_until > nowIso()
  );
}

/** التفويض النشط الحالي للمستخدم (أو null إن انتهى) */
async function currentDelegation(env, userId) {
  const row = await env.DB.prepare(
    `SELECT u.approval_delegate_id, u.approval_delegate_until, d.name AS delegate_name
       FROM users u LEFT JOIN users d ON d.id = u.approval_delegate_id
      WHERE u.id = ?`
  ).bind(userId).first();
  if (!row?.approval_delegate_id || !row.approval_delegate_until || row.approval_delegate_until <= nowIso()) {
    return null;
  }
  return {
    to_user_id: row.approval_delegate_id,
    to_name: row.delegate_name || '',
    expires_at: row.approval_delegate_until,
  };
}

/** إشعار شخصي داخل مركز الإشعارات الموجود (صف user_id واحد لكل مستلم) */
async function notifyUser(env, userId, message, kind = 'عرائض') {
  if (!userId) return;
  try {
    await env.DB.prepare('INSERT INTO notifications (id, user_id, text, kind, at, unread) VALUES (?,?,?,?,?,1)')
      .bind(uuid(), userId, text(message, 500), kind, nowIso())
      .run();
  } catch {
    /* الإشعار مساعد — لا يُفشل حفظ المستند أو اعتماده */
  }
}

/** من يُشعر عند انتظار الاعتماد: المحامي المسند للقضية، وإلا المحامون والمديرون النشطون */
async function approverIds(env, caseId, actorId) {
  const assigned = caseId
    ? await env.DB.prepare('SELECT assigned_lawyer_id FROM cases WHERE id = ?').bind(caseId).first()
    : null;
  let ids = [];
  if (assigned?.assigned_lawyer_id) {
    ids = [assigned.assigned_lawyer_id];
    const owner = await env.DB.prepare(
      'SELECT approval_delegate_id, approval_delegate_until FROM users WHERE id = ?'
    ).bind(assigned.assigned_lawyer_id).first();
    if (owner?.approval_delegate_id && owner.approval_delegate_until > nowIso()) {
      ids.push(owner.approval_delegate_id);
    }
  } else {
    const rows = await env.DB.prepare(
      "SELECT id FROM users WHERE active = 1 AND role IN ('lawyer','admin')"
    ).all();
    ids = (rows.results || []).map((r) => r.id);
  }
  return [...new Set(ids)].filter((id) => id && id !== actorId);
}

const draftLabel = (draft) =>
  `«${draft.title}»${draft.case_number ? ` — القضية ${draft.case_number}` : ''}`;

/** إشعار المحامي بأن السكرتير حفظ مذكرة تنتظر الاعتماد (بلا تكرار قبل القراءة) */
async function notifyPendingApproval(env, draft, actor) {
  if (!['clerk', 'trainee'].includes(actor.role) || draft.locked) return;
  const message = `مذكرة تنتظر اعتمادك: ${draftLabel(draft)} — حفظها ${actor.name || actor.username}`;
  for (const userId of await approverIds(env, draft.case_id, actor.id)) {
    const duplicate = await env.DB.prepare(
      'SELECT 1 AS x FROM notifications WHERE user_id = ? AND text = ? AND unread = 1 LIMIT 1'
    )
      .bind(userId, message)
      .first()
      .catch(() => null);
    if (!duplicate) await notifyUser(env, userId, message);
  }
}


/**
 * جملة تدقيق جاهزة. عند afterChange=true تُكتب فقط إذا غيّرت الجملة السابقة صفًا،
 * فتُستخدم داخل batch مع التغيير نفسه (معاملة واحدة: إما الاثنان أو لا شيء).
 */
function auditStatement(env, user, tableName, recordId, action, summary, afterChange = false) {
  const sql = afterChange
    ? `INSERT INTO audit_trail (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, at)
       SELECT ?,?,?,?,?,?,?,?,?,? WHERE changes() > 0`
    : `INSERT INTO audit_trail (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`;
  return env.DB.prepare(sql).bind(
    crypto.randomUUID(),
    tableName,
    recordId,
    action,
    user.id,
    user.name || user.username,
    user.role,
    null,
    JSON.stringify({ summary }).slice(0, 8000),
    nowIso()
  );
}

/** بصمة SHA-256 بصيغة ست عشرية صغيرة */
async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** تدقيق غير حاسم (مثل التفويض) — لا يُفشل العملية إن تعذّر */
async function logAudit(env, user, tableName, recordId, action, summary) {
  try {
    await auditStatement(env, user, tableName, recordId, action, summary).run();
  } catch {
    /* سجل تدقيق مساعد */
  }
}

function bodyToHtml(body) {
  const raw = String(body || '').trim();
  if (!raw) return '<p>—</p>';
  if (/<(p|div|h[1-4]|ul|ol|li|table|blockquote|br|strong|b|em|i|u|mark)\b/i.test(raw)) {
    return sanitizeDocumentHtml(raw);
  }
  return raw
    .split(/\n{2,}/)
    .map((block) => `<p>${esc(block).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function printHtml(draft, office, { autoPrint = false } = {}) {
  const ref = `DRF-${String(draft.id).slice(0, 6).toUpperCase()}`;
  const today = new Date().toISOString().slice(0, 10);
  const rows = [
    draft.court ? `<div><b>المحكمة</b><span>${esc(draft.court)}</span></div>` : '',
    draft.case_number ? `<div><b>رقم القضية</b><span>${esc(draft.case_number)}</span></div>` : '',
    draft.case_subject ? `<div><b>الموضوع</b><span>${esc(draft.case_subject)}</span></div>` : '',
    draft.client_name ? `<div><b>الموكل</b><span>${esc(draft.client_name)}</span></div>` : '',
    draft.opponent_name ? `<div><b>الخصم</b><span>${esc(draft.opponent_name)}</span></div>` : '',
  ].filter(Boolean);

  /* المرجع والتاريخ يظهران في عمود الترويسة الأيسر — لا نكرّرهما في المتن */
  const meta = `${draft.locked
      ? `<div class="doc-kind">نسخة معتمدة — اعتمدها ${esc(draft.approved_by_name || 'المحامي')}${
          draft.approved_at ? ` بتاريخ ${esc(String(draft.approved_at).slice(0, 10))}` : ''
        }</div>`
      : '<div class="doc-kind">مسودة غير معتمدة</div>'}
    <div class="doc-kind">${esc(draft.kind)}</div>
    <h1 class="doc-title">${esc(draft.title)}</h1>
    ${rows.length ? `<section class="case-box">${rows.join('')}</section>` : ''}`;

  const refs = (draft.library_refs || []).length
    ? `<section class="refs">
        <h3>المراجع القانونية المستخدمة</h3>
        <ol>${draft.library_refs
          .map(
            (item) =>
              `<li><b>${esc(item.reference)}</b>${item.law ? ` — ${esc(item.law)}` : ''}${
                item.quote ? `<div class="ref-quote">«${esc(item.quote)}»</div>` : ''
              }</li>`
          )
          .join('')}</ol>
      </section>`
    : '';

  /* البسملة تظهر في الترويسة الرسمية؛ تُزال من بداية المتن إن كانت محفوظة فيه */
  const rawBody =
    office.paperMode === 'preprinted'
      ? String(draft.body || '')
      : String(draft.body || '').replace(/^\s*<p[^>]*class="basmala"[^>]*>[\s\S]*?<\/p>/i, '');
  const inner =
    meta +
    bodyToHtml(rawBody) +
    refs +
    `<p class="respect">وتفضلوا بقبول فائق الاحترام.</p>
     <div class="sign"><div class="sign-box">
       <div>${esc(office.name || '')}</div>
       <div class="sign-line">${esc(draft.attorney_name || office.manager || 'المحامي المختص')}</div>
     </div></div>`;

  return letterheadDocumentHtml({
    office,
    title: draft.title,
    bodyHtml: inner,
    autoPrint,
    font: draft.font || office.font,
    /* الترويسة الموحّدة: المرجع ورقم القضية وتاريخ الطباعة */
    reference: draft.case_number || ref,
    date: today,
    headerMode: cleanMode(draft.letterhead_mode),
    official: { court: draft.court || '' },
  });
}

export async function handleDraftRoutes({ request, env, url, method, seg, user, perms, sameOrigin }) {
  if (seg[1] !== 'drafts') return null;
  if (!perms.modules.includes('documents')) return fail('لا تملك صلاحية العرائض والمذكرات', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  const canWrite = perms.canWrite('documents');
  const id = seg[2];


  /* ---- مراجع المكتبة المرتبطة بالقضية (للاقتباس داخل المذكرة) ---- */
  if (seg[2] === 'reference-options' && method === 'GET') {
    const caseId = text(url.searchParams.get('case_id'), 100);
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
      quote: String(r.text || '').trim().slice(0, 2000),
    }));
    return ok({ case: caseRow, items });
  }


  /* ---- صندوق «بانتظار اعتمادي»: طلبات الاعتماد التي تخص المستخدم ---- */
  if (seg[2] === 'approval-inbox' && method === 'GET') {
    if (!canApprove(user)) return fail('صندوق الاعتماد متاح للمحامي أو مدير المكتب فقط', 403);
    const now = nowIso();
    let where = 'd.locked = 0 AND d.approval_requested_at IS NOT NULL';
    const params = [];
    if (user.role !== 'admin') {
      // بلا إسناد = كل المحامين، أو المسند إليّ، أو المسند لمحامٍ فوّضني ولم ينتهِ التفويض
      where += ` AND (
        c.assigned_lawyer_id IS NULL
        OR c.assigned_lawyer_id = ?
        OR EXISTS (
          SELECT 1 FROM users du
           WHERE du.id = c.assigned_lawyer_id
             AND du.approval_delegate_id = ?
             AND du.approval_delegate_until > ?
        )
      )`;
      params.push(user.id, user.id, now);
    }
    const rows = await env.DB.prepare(
      `SELECT ${DRAFT_FIELDS}
         FROM case_drafts d
         LEFT JOIN cases c ON c.id = d.case_id
         LEFT JOIN clients cl ON cl.id = COALESCE(d.client_id, c.client_id)
         LEFT JOIN users u ON u.id = d.created_by
        WHERE ${where}
        ORDER BY d.approval_requested_at ASC LIMIT 200`
    )
      .bind(...params)
      .all();
    const items = (rows.results || []).map(hydrateDraft);
    const delegatedFrom =
      user.role === 'lawyer'
        ? (
            await env.DB.prepare(
              `SELECT id, name, approval_delegate_until
                 FROM users
                WHERE approval_delegate_id = ? AND approval_delegate_until > ?`
            )
              .bind(user.id, now)
              .all()
          ).results || []
        : [];
    return ok({
      items,
      count: items.length,
      delegation: await currentDelegation(env, user.id),
      delegated_from: delegatedFrom,
    });
  }

  /* ---- تفويض مؤقت لاعتماد المستندات (محامٍ → محامٍ، بتاريخ انتهاء) ---- */
  if (seg[2] === 'delegation' && (method === 'POST' || method === 'DELETE')) {
    if (user.role !== 'lawyer') return fail('التفويض المؤقت متاح للمحامي فقط', 403);

    if (method === 'DELETE') {
      await env.DB.prepare(
        'UPDATE users SET approval_delegate_id = NULL, approval_delegate_until = NULL WHERE id = ?'
      )
        .bind(user.id)
        .run();
      await logAudit(env, user, 'users', user.id, 'إلغاء تفويض الاعتماد', 'أُلغي التفويض المؤقت للاعتماد');
      return ok({ ok: true });
    }

    const body = await request.json().catch(() => ({}));
    const toId = text(body.to_user_id, 100);
    if (!toId) return fail('اختر المحامي المفوَّض');
    if (toId === user.id) return fail('لا يمكن تفويض نفسك');
    const target = await env.DB.prepare('SELECT id, name, role, active FROM users WHERE id = ?').bind(toId).first();
    if (!target || target.role !== 'lawyer' || !Number(target.active)) {
      return fail('المفوَّض يجب أن يكون محاميًا نشطًا', 400);
    }
    const raw = text(body.expires_at, 40);
    const stamp = Date.parse(raw.length === 10 ? `${raw}T23:59:59.999Z` : raw);
    if (!Number.isFinite(stamp) || stamp <= Date.now()) return fail('اختر تاريخ انتهاء مستقبليًا');
    if (stamp > Date.now() + 180 * 86400000) return fail('أقصى مدة للتفويض 180 يومًا');
    const until = new Date(stamp).toISOString();
    await env.DB.prepare(
      'UPDATE users SET approval_delegate_id = ?, approval_delegate_until = ? WHERE id = ?'
    )
      .bind(target.id, until, user.id)
      .run();
    await logAudit(
      env,
      user,
      'users',
      user.id,
      'تفويض اعتماد مؤقت',
      `فوّض اعتماد المستندات إلى «${target.name}» حتى ${until.slice(0, 10)}`
    );
    await notifyUser(
      env,
      target.id,
      `فُوّض إليك اعتماد مستندات «${user.name || user.username}» حتى ${until.slice(0, 10)}`,
      'اعتماد'
    );
    return ok({
      delegation: { to_user_id: target.id, to_name: target.name || '', expires_at: until },
    });
  }


  /* ---- اعتماد المستند وقفل المتن (المحامي/المدير) ---- */
  if (id && seg[3] === 'approve' && method === 'POST') {
    if (!canApprove(user)) return fail('اعتماد المستندات متاح للمحامي أو مدير المكتب فقط', 403);
    const current = await getDraft(env, id);
    if (!current) return fail('المستند غير موجود', 404);
    if (current.locked) return fail('المستند معتمد ومقفل مسبقًا', 409);
    if (!(await canApproveDraft(env, user, current))) {
      return fail('المستند خارج نطاق اعتمادك', 404);
    }
    if (!env.FILES) return fail('تخزين الملفات غير مهيأ — تعذّر حفظ النسخة المعتمدة', 503);
    const at = nowIso();
    const office = await readOffice(env);
    // النسخة المعتمدة = PDF مولّدة داخل النظام من بيانات المستند المخزّنة.
    // البناء حتمي (تاريخ الإنشاء ثابت = وقت الاعتماد) فتبقى البصمة SHA-256
    // ثابتة عند إعادة التوليد، وتُخزَّن بمفتاح فريد فلا يتصادم اعتمادان متزامنان.
    const snapshot = {
      ...hydrateDraft(current),
      locked: 1,
      approved_by_name: user.name || user.username,
      approved_at: at,
    };
    const pdfBytes = await buildDraftPdf(snapshot, office, {
      creationDate: at,
      headerMode: cleanMode(snapshot.letterhead_mode),
    });
    const sha256 = await sha256Hex(pdfBytes);
    const pdfKey = `drafts/approved/${id}-v${current.version || 1}-${uuid()}.pdf`;
    let stored = false;
    try {
      await env.FILES.put(pdfKey, pdfBytes, {
        httpMetadata: { contentType: 'application/pdf' },
        customMetadata: {
          draft_id: id,
          version: String(current.version || 1),
          sha256,
          approved_by: user.name || user.username,
          approved_at: at,
        },
      });
      stored = true;
      // شرط القفل و updated_at في التحديث نفسه: لا اعتماد على متن تغيّر بعد بناء PDF،
      // والتدقيق في نفس المعاملة: لا اعتماد بلا سطر تدقيق.
      const [approved] = await env.DB.batch([
        env.DB.prepare(
          `UPDATE case_drafts
              SET locked = 1, approved_by_name = ?, approved_at = ?, updated_at = ?,
                  approved_pdf_key = ?, approved_sha256 = ?, approved_pdf_size = ?,
                  approval_requested_at = NULL, returned_reason = NULL, returned_by_name = NULL, returned_at = NULL
            WHERE id = ? AND locked = 0 AND updated_at = ?`
        ).bind(user.name || user.username, at, at, pdfKey, sha256, pdfBytes.length, id, current.updated_at),
        auditStatement(
          env,
          user,
          'case_drafts',
          id,
          'اعتماد مستند',
          `اعتمد «${current.title}» النسخة ${current.version || 1} كنسخة PDF في ${at} — SHA-256: ${sha256}`,
          true
        ),
      ]);
      if (!approved.meta?.changes) {
        await env.FILES.delete(pdfKey).catch(() => {});
        return fail('تغيّر المستند أو اعتُمد أثناء الاعتماد — أعد المحاولة', 409);
      }
    } catch (e) {
      if (stored) await env.FILES.delete(pdfKey).catch(() => {});
      throw e;
    }
    const item = hydrateDraft(await getDraft(env, id));
    // ربط تلقائي: نسخة PDF في ملف القضية وفي أرشيف الموكل
    const pdfName = `${item.kind || 'مستند'}-${item.title || ''}-v${item.version || 1}.pdf`.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120);
    await attachApprovedToCase(env, user, item, { key: pdfKey, name: pdfName, size: pdfBytes.length }, sha256);
    await linkDraftToArchive(env, user, item, {
      fileKey: pdfKey,
      fileName: pdfName,
      fileMime: 'application/pdf',
      fileSize: pdfBytes.length,
    });
    if (current.created_by && current.created_by !== user.id) {
      await notifyUser(
        env,
        current.created_by,
        `اعتُمدت ${draftLabel(item)} (النسخة ${current.version || 1}) بواسطة ${user.name || user.username}`,
        'اعتماد'
      );
    }
    return ok({ item });
  }

  /* ---- إرجاع المستند للتعديل بسبب (المحامي/المدير) ---- */
  if (id && seg[3] === 'return' && method === 'POST') {
    if (!canApprove(user)) return fail('إرجاع المستندات متاح للمحامي أو مدير المكتب فقط', 403);
    const current = await getDraft(env, id);
    if (!current) return fail('المستند غير موجود', 404);
    if (current.locked) return fail('المستند معتمد ومقفل — لا يُرجع', 409);
    if (!isPendingApproval(current)) return fail('المستند ليس بانتظار الاعتماد', 409);
    if (!(await canApproveDraft(env, user, current))) return fail('المستند خارج نطاق اعتمادك', 404);
    const body = await request.json().catch(() => ({}));
    const reason = text(body.reason, 500);
    if (reason.length < 3) return fail('اكتب سبب الإرجاع (3 أحرف على الأقل)');
    const at = nowIso();
    const [returned] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE case_drafts
            SET approval_requested_at = NULL, returned_reason = ?, returned_by_name = ?, returned_at = ?, updated_at = ?
          WHERE id = ? AND locked = 0 AND approval_requested_at IS NOT NULL`
      ).bind(reason, user.name || user.username, at, at, id),
      auditStatement(
        env,
        user,
        'case_drafts',
        id,
        'إرجاع مستند للتعديل',
        `أُعيد «${current.title}» بسبب: ${reason}`,
        true
      ),
    ]);
    if (!returned.meta?.changes) return fail('المستند ليس بانتظار الاعتماد', 409);
    const item = hydrateDraft(await getDraft(env, id));
    if (current.created_by && current.created_by !== user.id) {
      await notifyUser(
        env,
        current.created_by,
        `أُعيدت ${draftLabel(item)} للتعديل: ${reason} — ${user.name || user.username}`,
        'اعتماد'
      );
    }
    return ok({ item });
  }

  /* ---- نسخة جديدة من مستند معتمد للتعديل ---- */
  if (id && seg[3] === 'new-version' && method === 'POST') {
    if (!canWrite) return fail('لا تملك صلاحية تحرير المستندات', 403);
    const current = await getDraft(env, id);
    if (!current) return fail('المستند غير موجود', 404);
    if (!current.locked) return fail('النسخة الجديدة تُنشأ من مستند معتمد فقط — عدّل المسودة نفسها', 409);
    if (current.case_id && user.role !== 'admin' && !(await draftCase(env, current.case_id, user))) {
      return fail('القضية خارج نطاق صلاحيتك', 404);
    }
    const nextId = uuid();
    const at = nowIso();
    const nextVersion = Number(current.version || 1) + 1;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO case_drafts
          (id, case_id, client_id, kind, title, body, library_refs, letterhead_mode, version, parent_id, locked, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      ).bind(
        nextId,
        current.case_id,
        current.client_id,
        current.kind,
        current.title,
        current.body,
        current.library_refs || '[]',
        cleanMode(current.letterhead_mode),
        nextVersion,
        current.id,
        user.id,
        at,
        at
      ),
      auditStatement(
        env,
        user,
        'case_drafts',
        nextId,
        'نسخة جديدة من مستند',
        `أُنشئت النسخة ${nextVersion} من «${current.title}» (المستند السابق ${current.id})`,
        true
      ),
    ]);
    return ok({ item: hydrateDraft(await getDraft(env, nextId)) }, 201);
  }

  /* ---- الطباعة بترويسة المكتب (تدقيق إلزامي) ---- */
  if (id && seg[3] === 'print' && method === 'GET') {
    const draft = await getDraft(env, id);
    if (!draft) return fail('المستند غير موجود', 404);
    await auditStatement(
      env,
      user,
      'case_drafts',
      id,
      'طباعة مستند',
      `طبع «${draft.title}» النسخة ${draft.version || 1}${
        draft.locked ? ` — معتمد (النسخة المعتمدة ${draft.approved_sha256 ? draft.approved_sha256.slice(0, 16) : 'غير مسجّلة'})` : ' — مسودة'
      }`
    ).run();
    // الطباعة = PDF يولّدها الخادم من بيانات المستند المخزّنة، لا صفحة HTML
    // تُطبع من المتصفح. المعتمد يُطبع من ملفه المؤرشف نفسه (بعد التحقق من
    // بصمته) فلا يغيّر تعديل الترويسة لاحقًا ما يُطبع من نسخة معتمدة.
    const item = hydrateDraft(draft);
    let bytes = null;
    let sha256 = '';
    if (draft.locked && draft.approved_sha256 && env.FILES) {
      const stored = await env.DB.prepare(
        'SELECT approved_pdf_key FROM case_drafts WHERE id = ?'
      )
        .bind(id)
        .first();
      // النسخ المعتمدة القديمة حُفظت HTML — تُعاد توليدها PDF عند الطباعة.
      const storedIsPdf = String(stored?.approved_pdf_key || '').endsWith('.pdf');
      const obj = storedIsPdf ? await env.FILES.get(stored.approved_pdf_key) : null;
      if (obj) {
        bytes = new Uint8Array(
          obj.arrayBuffer ? await obj.arrayBuffer() : await new Response(obj.body).arrayBuffer()
        );
        sha256 = await sha256Hex(bytes);
        if (sha256 !== draft.approved_sha256) {
          return fail(
            'بصمة النسخة المخزّنة لا تطابق البصمة المسجّلة — أبلغ مدير المكتب قبل الاستخدام',
            409
          );
        }
      }
    }
    if (!bytes) {
      bytes = await buildDraftPdf(item, await readOffice(env), {
        creationDate: draft.approved_at || draft.updated_at,
        headerMode: cleanMode(item.letterhead_mode),
      });
      sha256 = await sha256Hex(bytes);
    }
    const asciiName = `WHB-draft-${String(id).slice(0, 8)}-v${item.version || 1}.pdf`;
    const utf8Name = `WHB-${String(item.title || 'document')
      .replace(/[^\u0600-\u06FFa-zA-Z0-9]+/g, '-')
      .slice(0, 60)}-v${item.version || 1}.pdf`;
    return new Response(bytes, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': String(bytes.length),
        'Content-Disposition': `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-WHB-SHA256': sha256,
        'X-WHB-Draft-Version': String(item.version || 1),
        ETag: `"${sha256}"`,
      },
    });
  }

  /* ---- تصدير: HTML بترويسة المكتب للمعتمد والمسودة (تدقيق إلزامي) ---- */
  if (id && seg[3] === 'export' && method === 'GET') {
    const draft = await getDraft(env, id);
    if (!draft) return fail('المستند غير موجود', 404);
    await auditStatement(
      env,
      user,
      'case_drafts',
      id,
      'تصدير مستند',
      `صدّر «${draft.title}» النسخة ${draft.version || 1}${
        draft.locked ? ` — معتمد (النسخة المعتمدة ${draft.approved_sha256 ? draft.approved_sha256.slice(0, 16) : 'غير مسجّلة'})` : ' — مسودة'
      }`
    ).run();
    return htmlResponse(
      printHtml(hydrateDraft(draft), await readOffice(env), {
        autoPrint: url.searchParams.get('auto') === '1',
      })
    );
  }

  /* ---- تنزيل النسخة المعتمدة المخزّنة (PDF) مع التحقق من بصمتها ---- */
  if (id && seg[3] === 'approved' && method === 'GET') {
    const draft = await getDraft(env, id);
    if (!draft) return fail('المستند غير موجود', 404);
    if (!draft.locked || !draft.approved_sha256) {
      return fail('المستند غير معتمد — لا توجد نسخة معتمدة مخزّنة', 409);
    }
    if (!env.FILES) return fail('تخزين الملفات غير مهيأ — تعذّر قراءة النسخة المعتمدة', 503);
    const stored = await env.DB.prepare(
      'SELECT approved_pdf_key, approved_pdf_size FROM case_drafts WHERE id = ?'
    )
      .bind(id)
      .first();
    if (!stored?.approved_pdf_key) return fail('النسخة المعتمدة غير مسجّلة في التخزين', 404);
    const obj = await env.FILES.get(stored.approved_pdf_key);
    if (!obj) return fail('النسخة المعتمدة غير موجودة في التخزين', 404);
    const bytes = new Uint8Array(
      obj.arrayBuffer ? await obj.arrayBuffer() : await new Response(obj.body).arrayBuffer()
    );
    // البصمة تُحسب من البايتات المخزّنة نفسها؛ أي اختلاف عن المسجّل في قاعدة البيانات
    // يعني تلاعبًا في التخزين فلا يُسلَّم المستند.
    const sha256 = await sha256Hex(bytes);
    if (sha256 !== draft.approved_sha256) {
      return fail('بصمة النسخة المخزّنة لا تطابق البصمة المسجّلة — أبلغ مدير المكتب قبل الاستخدام', 409);
    }
    if (request.headers.get('if-none-match') === `"${sha256}"`) {
      return new Response(null, { status: 304, headers: { ETag: `"${sha256}"` } });
    }
    await auditStatement(
      env,
      user,
      'case_drafts',
      id,
      'تنزيل النسخة المعتمدة',
      `نزّل النسخة المعتمدة من «${draft.title}» النسخة ${draft.version || 1} (${bytes.length} بايت) — SHA-256: ${sha256}`
    ).run();
    // النسخ المعتمدة القديمة (HTML) تُسلَّم بنوعها الأصلي وبصمتها المسجّلة كما هي.
    const legacyHtml = !String(stored.approved_pdf_key).endsWith('.pdf');
    const ext = legacyHtml ? 'html' : 'pdf';
    const asciiName = `WHB-approved-${String(id).slice(0, 8)}.${ext}`;
    const utf8Name = `WHB-${String(draft.title || 'document')
      .replace(/[^\u0600-\u06FFa-zA-Z0-9]+/g, '-')
      .slice(0, 60)}-v${draft.version || 1}.${ext}`;
    return new Response(bytes, {
      headers: {
        'Content-Type': legacyHtml ? 'text/html; charset=utf-8' : 'application/pdf',
        'Content-Length': String(bytes.length),
        'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(utf8Name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        ETag: `"${sha256}"`,
        'X-WHB-SHA256': sha256,
        'X-WHB-Draft-Version': String(draft.version || 1),
      },
    });
  }

  /* ---- تصدير Word (.docx) قابل للتحرير ---- */
  if (id && seg[3] === 'docx' && method === 'GET') {
    const draft = await getDraft(env, id);
    if (!draft) return fail('المستند غير موجود', 404);
    await auditStatement(env, user, 'case_drafts', id, 'تصدير Word', `صدّر «${draft.title}» كملف Word`).run();
    const item = hydrateDraft(draft);
    try {
      return await docxResponse(item, await readOffice(env), {
        filename: `WHB-${String(item.title || 'draft').replace(/[^\u0600-\u06FFa-zA-Z0-9]+/g, '-').slice(0, 60)}.docx`,
        headerMode: cleanMode(item.letterhead_mode),
      });
    } catch (e) {
      return fail(engineMessage(e, 'تعذّر إنشاء ملف Word لهذا المستند'), 500);
    }
  }

  /* ---- قراءة مستند واحد ---- */
  if (id && method === 'GET') {
    const draft = await getDraft(env, id);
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
         LEFT JOIN users u ON u.id = d.created_by
        ORDER BY d.updated_at DESC LIMIT 300`
    ).all();
    return ok({ items: (rows.results || []).map(hydrateDraft) });
  }

  /* ---- إنشاء ---- */
  if (!id && method === 'POST') {
    if (!canWrite) return fail('لا تملك صلاحية تحرير المستندات', 403);
    const body = await request.json().catch(() => ({}));
    const title = text(body.title, 300);
    const kind = DRAFT_KINDS.includes(body.kind) ? body.kind : DRAFT_KINDS[0];
    if (!title) return fail('عنوان المستند مطلوب');
    const caseId = text(body.case_id, 100) || null;
    let clientId = text(body.client_id, 100) || null;
    if (caseId) {
      const row = await draftCase(env, caseId, user);
      if (!row) return fail('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
      clientId = clientId || row.client_id || null;
    }
    const draftId = uuid();
    const at = nowIso();
    const requestsApproval = ['clerk', 'trainee'].includes(user.role);
    const nextBody = draftBodyValue(body.body);
    if (nextBody.error) return fail(nextBody.error, 413);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO case_drafts
          (id, case_id, client_id, kind, title, body, library_refs, letterhead_mode, version, locked,
           approval_requested_at, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`
      ).bind(
        draftId,
        caseId,
        clientId,
        kind,
        title,
        nextBody.value,
        JSON.stringify(cleanRefs(body.library_refs)),
        cleanMode(body.letterhead_mode),
        requestsApproval ? at : null,
        user.id,
        at,
        at
      ),
      auditStatement(
        env,
        user,
        'case_drafts',
        draftId,
        'إنشاء مستند',
        `أنشأ «${title}»${requestsApproval ? ' وطلب اعتمادها' : ''}`,
        true
      ),
    ]);
    const item = hydrateDraft(await getDraft(env, draftId));
    await linkDraftToArchive(env, user, item);
    await notifyPendingApproval(env, item, user);
    return ok({ item }, 201);
  }

  /* ---- تعديل ---- */
  if (id && (method === 'PUT' || method === 'PATCH')) {
    if (!canWrite) return fail('لا تملك صلاحية تحرير المستندات', 403);
    const current = await getDraft(env, id);
    if (!current) return fail('المستند غير موجود', 404);
    if (current.locked) return fail('المستند معتمد ومقفل — أنشئ نسخة جديدة للتعديل', 409);
    const body = await request.json().catch(() => ({}));
    const title = 'title' in body ? text(body.title, 300) : current.title;
    if (!title) return fail('عنوان المستند مطلوب');
    const kind = 'kind' in body && DRAFT_KINDS.includes(body.kind) ? body.kind : current.kind;
    // الحالة لا تُغيَّر يدويًا — الاعتماد له مساره وصلاحيته
    const caseId = 'case_id' in body ? text(body.case_id, 100) || null : current.case_id;
    if (caseId && caseId !== current.case_id && !(await draftCase(env, caseId, user))) {
      return fail('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);
    }
    const nextBody = 'body' in body ? draftBodyValue(body.body) : { value: current.body };
    if (nextBody.error) return fail(nextBody.error, 413);
    const draftBody = nextBody.value;
    const libraryRefs = 'library_refs' in body ? JSON.stringify(cleanRefs(body.library_refs)) : current.library_refs;
    const letterheadMode = 'letterhead_mode' in body ? cleanMode(body.letterhead_mode, cleanMode(current.letterhead_mode)) : cleanMode(current.letterhead_mode);
    const at = nowIso();
    const requestsApproval = ['clerk', 'trainee'].includes(user.role);
    const changed = [
      title !== current.title ? 'العنوان' : '',
      kind !== current.kind ? 'النوع' : '',
      caseId !== current.case_id ? 'القضية' : '',
      draftBody !== current.body ? 'المتن' : '',
      libraryRefs !== current.library_refs ? 'المراجع' : '',
      letterheadMode !== cleanMode(current.letterhead_mode) ? 'الترويسة' : '',
    ].filter(Boolean);
    const [updated] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE case_drafts
            SET title = ?, kind = ?, case_id = ?, body = ?, library_refs = ?, letterhead_mode = ?, updated_at = ?,
                approval_requested_at = ?, returned_reason = ?, returned_by_name = ?, returned_at = ?
          WHERE id = ?`
      ).bind(
        title,
        kind,
        caseId,
        draftBody,
        libraryRefs,
        letterheadMode,
        at,
        requestsApproval ? at : current.approval_requested_at,
        requestsApproval ? null : current.returned_reason,
        requestsApproval ? null : current.returned_by_name,
        requestsApproval ? null : current.returned_at,
        id
      ),
      auditStatement(
        env,
        user,
        'case_drafts',
        id,
        'تعديل مستند',
        `عدّل «${title}»: ${changed.length ? changed.join('، ') : 'لا حقول ظاهرة'}${
          requestsApproval ? ' — وأُعيد طلب الاعتماد' : ''
        }`,
        true
      ),
    ]);
    if (!updated.meta?.changes) return fail('المستند غير موجود', 404);
    const item = hydrateDraft(await getDraft(env, id));
    await linkDraftToArchive(env, user, item);
    await notifyPendingApproval(env, item, user);
    return ok({ item });
  }

  /* ---- حذف ---- */
  if (id && method === 'DELETE') {
    if (!canWrite) return fail('لا تملك صلاحية حذف المستندات', 403);
    const current = await getDraft(env, id);
    if (!current) return fail('المستند غير موجود', 404);
    // النسخة المعتمدة أصل غير قابل للحذف — لأي دور، بما في ذلك مدير المكتب.
    if (current.locked) {
      return fail('المستند معتمد — لا يمكن حذفه نهائيًا؛ أنشئ نسخة جديدة للتعديل', 403);
    }
    if (user.role !== 'admin' && current.created_by !== user.id) {
      return fail('حذف مستند محرِّره غيره متاح للمدير فقط', 403);
    }
    const [deleted] = await env.DB.batch([
      env.DB.prepare('DELETE FROM case_drafts WHERE id = ?').bind(id),
      auditStatement(
        env,
        user,
        'case_drafts',
        id,
        'حذف مستند',
        `حذف «${current.title}» النسخة ${current.version || 1}${current.locked ? ' — معتمد' : ' — مسودة'}`,
        true
      ),
    ]);
    if (!deleted.meta?.changes) return fail('المستند غير موجود', 404);
    return ok({ ok: true });
  }

  return null;
}
