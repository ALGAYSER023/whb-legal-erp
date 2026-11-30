/**
 * ربط القضية بمراجع المكتبة القانونية — /api/cases/:id/library
 *
 * - الاقتراح التلقائي يبني كلمات مفتاحية من موضوع القضية ونوعها ومحكمتها،
 *   ثم يرتّب المصادر بوزن يشرح سببه (تطابق الموضوع/المرجع/الكلمات/المحكمة/النوع).
 * - لا تُعاد نصوص المصادر كاملة، بل مقتطف قصير — العرض الكامل يبقى في المكتبة.
 * - الربط نفسه مسجّل في case_library_links مع من ربطه ووقت الربط.
 */

const ok = (data) => Response.json(data);
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);

const STOPWORDS = new Set([
  'من', 'في', 'على', 'عن', 'إلى', 'الى', 'أن', 'إن', 'التي', 'الذي', 'الذين', 'مع', 'بين', 'ضد',
  'ضده', 'ضدها', 'ضدهم', 'قد', 'كان', 'كانت', 'هذا', 'هذه', 'ذلك', 'تلك', 'ما', 'لا', 'لم', 'لن',
  'أو', 'او', 'ثم', 'كل', 'بعض', 'قضية', 'دعوى', 'الدعوى', 'القضية', 'مطالبة', 'طلب', 'بشأن',
  'بخصوص', 'لدى', 'عند', 'حول', 'وفق', 'بموجب', 'إلا', 'الا', 'كما', 'بعد', 'قبل', 'يوم',
]);

function normalize(value) {
  return String(value || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '') // تشكيل وتطويل
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .toLowerCase();
}

function tokens(value, { min = 3, max = 14 } = {}) {
  return Array.from(
    new Set(
      normalize(value)
        .split(/[^\p{L}\p{N}]+/u)
        .map((t) => t.trim())
        .filter((t) => t.length >= min && !STOPWORDS.has(t))
    )
  ).slice(0, max);
}

/** كلمات العرض بالشكل الأصلي (بلا تطبيع) لتظهر للمستخدم كما كتبها */
function displayTokens(value, max = 10) {
  return Array.from(
    new Set(
      String(value || '')
        .split(/[^\p{L}\p{N}]+/u)
        .map((w) => w.trim())
        .filter((w) => w.length >= 3 && !STOPWORDS.has(normalize(w)))
    )
  ).slice(0, max);
}

async function visibleCase(env, id, user) {
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  const row = await env.DB.prepare(
    `SELECT id, case_number, type, court, subject, judge, client_id FROM cases WHERE id = ?${
      scoped ? ' AND assigned_lawyer_id = ?' : ''
    }`
  )
    .bind(...(scoped ? [id, user.id] : [id]))
    .first();
  return row || null;
}

function excerpt(value, length = 220) {
  const plain = String(value || '').replace(/\s+/g, ' ').trim();
  return plain.length > length ? `${plain.slice(0, length)}…` : plain;
}

function scoreSource(source, caseRow) {
  const subjectTokens = tokens(caseRow.subject);
  const typeTokens = tokens(caseRow.type);
  const courtTokens = tokens(caseRow.court);

  const haystack = {
    reference: normalize(`${source.reference || ''} ${source.source_org || ''}`),
    law: normalize(source.law || ''),
    text: normalize(source.text || ''),
    court: normalize(source.court || ''),
    keywords: normalize(
      (() => {
        try {
          return (JSON.parse(source.keywords_json || '[]') || []).join(' ');
        } catch {
          return '';
        }
      })()
    ),
  };

  let score = Number(source.weight) || 0;
  const reasons = [];

  const subjectHits = [];
  for (const token of subjectTokens) {
    if (haystack.keywords.includes(token)) {
      score += 3;
      subjectHits.push(token);
    } else if (haystack.reference.includes(token)) {
      score += 4;
      subjectHits.push(token);
    } else if (haystack.law.includes(token)) {
      score += 3;
      subjectHits.push(token);
    } else if (haystack.text.includes(token)) {
      score += 1;
      subjectHits.push(token);
    }
  }
  if (subjectHits.length) {
    reasons.push(`تطابق الموضوع: ${Array.from(new Set(subjectHits)).slice(0, 4).join('، ')}`);
    score += Math.min(subjectHits.length, 5) * 0.5;
  }

  if (courtTokens.length && haystack.court) {
    const sameCourt = courtTokens.some((t) => haystack.court.includes(t));
    if (sameCourt) {
      score += 4;
      reasons.push(`ذات صلة بالمحكمة: ${source.court}`);
    }
  }

  if (typeTokens.length) {
    const typeHit = typeTokens.find((t) => haystack.keywords.includes(t) || haystack.text.includes(t) || haystack.law.includes(t));
    if (typeHit) {
      score += 2;
      reasons.push(`نوع الدعوى: ${caseRow.type}`);
    }
  }

  if (source.kind) score += 0.3;
  if (source.attachment_key || source.source_url) score += 0.2;

  return { score, reasons };
}

export async function handleCaseLibraryRoutes(ctx) {
  const { request, env, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'cases' || !seg[2] || seg[3] !== 'library') return null;
  if (!perms?.canWrite?.('cases')) return fail('لا تملك صلاحية الوصول إلى القضايا', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  const caseId = seg[2];
  const caseRow = await visibleCase(env, caseId, user);
  if (!caseRow) return fail('القضية غير موجودة أو خارج نطاق صلاحيتك', 404);

  const linkId = seg[4] || null;
  const isSuggest = linkId === 'suggest';

  /* -------- الاقتراح التلقائي -------- */
  if (isSuggest && method === 'GET') {
    const linked = await env.DB.prepare('SELECT source_id FROM case_library_links WHERE case_id = ?').bind(caseId).all();
    const linkedIds = new Set((linked.results || []).map((r) => r.source_id));
    const subjectTokens = tokens(caseRow.subject, { max: 10 });
    const typeTokens = tokens(caseRow.type, { max: 4 });
    const courtTokens = tokens(caseRow.court, { max: 4 });
    const probe = Array.from(new Set([...subjectTokens, ...typeTokens, ...courtTokens])).slice(0, 10);

    const clauses = probe.map(
      () => '(reference LIKE ? OR COALESCE(law,\'\') LIKE ? OR text LIKE ? OR COALESCE(court,\'\') LIKE ? OR keywords_json LIKE ?)'
    );
    const params = [];
    for (const token of probe) {
      const like = `%${token}%`;
      params.push(like, like, like, like, like);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' OR ')}` : '';
    const rows = await env.DB.prepare(
      `SELECT id, kind, reference, law, text, court, year, weight, keywords_json, degree,
              attachment_key, attachment_name, source_url, source_type, source_org
         FROM legal_sources ${where} ORDER BY created_at DESC LIMIT 120`
    )
      .bind(...params)
      .all();

    const suggestions = (rows.results || [])
      .filter((source) => !linkedIds.has(source.id))
      .map((source) => {
        const { score, reasons } = scoreSource(source, caseRow);
        return {
          source: {
            id: source.id,
            kind: source.kind,
            reference: source.reference,
            law: source.law,
            court: source.court,
            degree: source.degree,
            year: source.year,
            source_type: source.source_type,
            source_org: source.source_org,
            source_url: source.source_url,
            has_attachment: Boolean(source.attachment_key),
            excerpt: excerpt(source.text),
          },
          score: Number(score.toFixed(2)),
          reasons,
        };
      })
      .filter((item) => item.score > 0.5)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    return ok({
      suggestions,
      analyzed: {
        subject: displayTokens(caseRow.subject),
        type: displayTokens(caseRow.type, 3),
        court: displayTokens(caseRow.court, 3),
      },
    });
  }

  /* -------- قائمة المراجع المرتبطة -------- */
  if (method === 'GET' && !linkId) {
    const rows = await env.DB.prepare(
      `SELECT l.id AS link_id, l.note, l.created_at AS linked_at, l.created_by,
              s.id, s.kind, s.reference, s.law, s.text, s.court, s.degree, s.year,
              s.attachment_key, s.attachment_name, s.source_url, s.source_type, s.source_org
         FROM case_library_links l
         JOIN legal_sources s ON s.id = l.source_id
        WHERE l.case_id = ?
        ORDER BY l.created_at DESC`
    )
      .bind(caseId)
      .all();
    const items = (rows.results || []).map((r) => ({
      id: r.link_id,
      note: r.note,
      linked_at: r.linked_at,
      source: {
        id: r.id,
        kind: r.kind,
        reference: r.reference,
        law: r.law,
        court: r.court,
        degree: r.degree,
        year: r.year,
        source_type: r.source_type,
        source_org: r.source_org,
        source_url: r.source_url,
        has_attachment: Boolean(r.attachment_key),
        excerpt: excerpt(r.text),
      },
    }));
    return ok({ items, count: items.length });
  }

  /* -------- ربط مصدر -------- */
  if (method === 'POST' && !linkId) {
    if (!perms.canEdit) return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);
    const body = await request.json().catch(() => ({}));
    const sourceId = text(body.source_id, 80);
    if (!sourceId) return fail('معرّف المصدر مطلوب', 400);
    const source = await env.DB.prepare('SELECT id, reference FROM legal_sources WHERE id = ?').bind(sourceId).first();
    if (!source) return fail('المصدر غير موجود في المكتبة', 404);
    const existing = await env.DB.prepare('SELECT id FROM case_library_links WHERE case_id = ? AND source_id = ?')
      .bind(caseId, sourceId)
      .first();
    if (existing) return fail('هذا المصدر مرتبط بالقضية مسبقًا', 409);
    const id = uid();
    try {
      await env.DB.prepare(
        'INSERT INTO case_library_links (id, case_id, source_id, note, created_by, created_at) VALUES (?,?,?,?,?,?)'
      )
        .bind(id, caseId, sourceId, text(body.note, 1000) || null, user.id, stamp())
        .run();
    } catch (e) {
      return fail(`تعذّر الربط: ${e?.message || e}`, 400);
    }
    return Response.json({ ok: true, id, source_id: sourceId, reference: source.reference }, { status: 201 });
  }

  /* -------- إزالة ربط -------- */
  if (method === 'DELETE' && linkId) {
    if (!perms.canDelete && !perms.canEdit) return fail('لا تملك صلاحية إزالة الربط', 403);
    const row = await env.DB.prepare('SELECT id FROM case_library_links WHERE id = ? AND case_id = ?').bind(linkId, caseId).first();
    if (!row) return fail('الربط غير موجود', 404);
    await env.DB.prepare('DELETE FROM case_library_links WHERE id = ? AND case_id = ?').bind(linkId, caseId).run();
    return ok({ ok: true });
  }

  return fail('طريقة الطلب غير مدعومة', 405);
}
