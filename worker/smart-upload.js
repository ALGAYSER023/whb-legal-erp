/**
 * الرفع الذكي للمستندات + سياق الموكل/القضية للإكمال التلقائي.
 *
 * - /api/smart/context: بحث فوري بالاسم الأول للموكل أو رمزه أو رقم القضية،
 *   يعيد المحكمة والقسم ومركز كل طرف لتعبئة ديباجة العرائض وشاشات الرفع.
 * - /api/cases/:id/smart-upload: يحفظ عدة مستندات دفعة واحدة تحت تبويب الطرف
 *   (موكل/خصم) بترقيم متسلسل وتاريخ جلسة، ثم يؤرشف نسخة في الأرشيف الذكي
 *   ويشغّل OCR العربي في الخلفية ويفهرس النص في FTS5 للبحث العالمي.
 */
import { ensureArcFolder, addDocument, runArcOcr } from './arc-engine.js';
import { searchVariants } from './arabic-number.js';

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();
const today = () => new Date().toISOString().slice(0, 10);

const PARTIES = new Map([
  ['client', 'موكل'],
  ['opponent', 'خصم'],
]);

async function caseInScope(env, id, user) {
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  return env.DB.prepare(
    `SELECT c.*, cl.name AS client_name, cl.code AS client_code
       FROM cases c LEFT JOIN clients cl ON cl.id = c.client_id
      WHERE c.id = ?${scoped ? ' AND c.assigned_lawyer_id = ?' : ''}`
  )
    .bind(...(scoped ? [id, user.id] : [id]))
    .first();
}

function courtLine(row) {
  return [
    row.venue_entity || row.court,
    row.court_specialized || row.court_section || row.venue_branch || row.appeal_division || row.supreme_circuit,
  ]
    .filter(Boolean)
    .join(' — ');
}

export async function handleSmartRoutes({ request, env, url, method, seg, user, perms, sameOrigin }) {
  if (seg[1] !== 'smart' && seg[1] !== 'cases') return null;

  /* ---- سياق الإكمال التلقائي: موكل/قضية/محكمة/مراكز الأطراف ---- */
  if (seg[1] === 'smart' && seg[2] === 'context' && method === 'GET') {
    if (!perms?.modules?.includes('cases') && !perms?.modules?.includes('documents')) {
      return fail('لا تملك صلاحية القضايا أو المستندات', 403);
    }
    const q = text(url.searchParams.get('q'), 120);
    if (q.length < 2) return ok({ items: [] });
    const variants = searchVariants(q);
    const scoped = user.role === 'lawyer' || user.role === 'trainee';
    const rows = await env.DB.prepare(
      `SELECT c.id AS case_id, c.case_number, c.subject, c.opened_at,
              c.client_capacity, c.opponent_name, c.opponent_capacity,
              c.venue_type, c.venue_governorate, c.venue_entity, c.court,
              c.court_section, c.court_specialized, c.venue_branch, c.appeal_division, c.supreme_circuit,
              cl.id AS client_id, cl.name AS client_name, cl.code AS client_code, cl.phone AS client_phone
         FROM cases c JOIN clients cl ON cl.id = c.client_id
        WHERE (${variants.map(() => '(cl.name LIKE ? OR cl.code LIKE ? OR c.case_number LIKE ? OR c.subject LIKE ?)').join(' OR ')})
          ${scoped ? ' AND c.assigned_lawyer_id = ?' : ''}
        ORDER BY c.opened_at DESC LIMIT 25`
    )
      .bind(...variants.flatMap((v) => Array(4).fill(`%${v}%`)), ...(scoped ? [user.id] : []))
      .all();
    return ok({
      items: (rows.results || []).map((r) => ({
        ...r,
        court_line: courtLine(r),
        client_capacity: r.client_capacity || '',
        opponent_capacity: r.opponent_capacity || '',
      })),
    });
  }

  if (seg[1] !== 'cases' || !seg[2] || seg[3] !== 'smart-upload') return null;
  if (method !== 'POST') return fail('طريقة الطلب غير مدعومة', 405);
  if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
  if (!perms?.modules?.includes('cases') && !perms?.modules?.includes('documents')) {
    return fail('لا تملك صلاحية رفع المستندات', 403);
  }
  if (!perms.canWrite?.('cases') && !perms.canWrite?.('documents')) {
    return fail('صلاحيتك للقراءة فقط — لا رفع', 403);
  }
  const caseRow = await caseInScope(env, seg[2], user);
  if (!caseRow) return fail('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);

  const body = await request.json().catch(() => ({}));
  const party = text(body.party, 20);
  if (!PARTIES.has(party)) return fail('حدّد جهة تقديم المستند: الموكل أو الخصم', 400);
  const sessionDate = text(body.session_date, 10) || today();
  const files = Array.isArray(body.files) ? body.files.slice(0, 40) : [];
  if (!files.length) return fail('لم يتم إرسال ملفات', 400);

  const partyLabel = PARTIES.get(party);
  let seq = Number(
    (
      await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM case_documents WHERE case_id = ? AND party = ?'
      )
        .bind(caseRow.id, party)
        .first()
    )?.n || 0
  );

  // مجلد الأرشيف الذكي للقضية (يُنشأ تلقائيًا إن لم يكن)
  const arc = await ensureArcFolder(env, user, caseRow.id);
  const createdAt = nowIso();
  const items = [];

  for (const raw of files) {
    const key = typeof raw?.key === 'string' ? raw.key : '';
    if (!key.startsWith('uploads/')) return fail('مفتاح ملف غير صالح', 400);
    const name = text(raw?.name, 200) || 'مستند';
    const mime = text(raw?.mime, 120) || 'application/octet-stream';
    const size = Math.max(0, num(raw?.size));
    const groupTitle = text(body.title, 160);
    const groupDescription = text(body.description, 2000);
    const title = text(raw?.title, 160) || groupTitle || `مستند ${partyLabel} رقم ${seq + 1}`;
    const description = text(raw?.description, 2000) || groupDescription || null;
    seq += 1;
    const docId = uuid();

    await env.DB.prepare(
      `INSERT INTO case_documents
         (id, case_id, client_id, category, title, description, file_key, file_name, mime, size,
          uploaded_by, created_at, review_status, party, doc_seq, session_date, ocr_status)
       VALUES (?, ?, ?, 'أوليات', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
    )
      .bind(
        docId,
        caseRow.id,
        caseRow.client_id,
        title,
        description,
        key,
        name,
        mime,
        size,
        user.id,
        createdAt,
        user.role === 'trainee' ? 'قيد المراجعة' : 'معتمد',
        party,
        seq,
        sessionDate
      )
      .run();

    let arcDocId = null;
    if (arc?.arc_id) {
      const added = await addDocument(env, user, arc.arc_id, {
        file_key: key,
        file_name: name,
        mime,
        size,
        title: `مستند ${partyLabel} رقم ${seq} — ${title}`.slice(0, 200),
        doc_kind: party === 'client' ? 'مستند موكل' : 'مستند خصم',
        tags: `${caseRow.case_number} ${caseRow.client_code || ''} ${partyLabel}`,
        upload_source: text(body.source, 20) || 'web',
        ocr_text: '',
      });
      if (added?.id) {
        arcDocId = added.id;
        // قراءة ضوئية خلفية ثم فهرسة FTS5 — لا تُعطّل الحفظ إن تعذّرت
        runArcOcr(env, added.id).catch(() => {});
      }
    }

    items.push({
      id: docId,
      title,
      description,
      party,
      party_label: partyLabel,
      doc_seq: seq,
      session_date: sessionDate,
      file_key: key,
      file_name: name,
      mime,
      size,
      arc_doc_id: arcDocId,
      ocr_status: 'pending',
    });
  }

  return ok(
    {
      ok: true,
      case: {
        id: caseRow.id,
        case_number: caseRow.case_number,
        client_name: caseRow.client_name,
        client_code: caseRow.client_code,
        party,
        party_label: partyLabel,
      },
      items,
      archive: arc ? { arc_id: arc.arc_id, archive_no: arc.archive_no } : null,
    },
    201
  );
}
