/**
 * ملف التحكيم الكامل — مسارات فرعية تحت /api/arbitration/:id
 *
 * يبني على أعمدة arbitration_cases الموجودة (parties_json, agreement_json,
 * arbitrators_json, sessions_json, docs_json, draft_json, award_json)
 * بلا جداول جديدة: كل مورد فرعي يُخزَّن ويُحدَّث داخل عموده.
 */

const ok = (data) => Response.json(data);
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const text = (v, max = 20000) => String(v ?? '').trim().slice(0, max);
const parse = (value, fallback) => {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

/** مفتاح رفع ينشئه الخادم فقط — لا روابط خارجية ولا مسارات نسبية */
function uploadKeyProblem(value, required = true) {
  const key = String(value || '').trim();
  if (!key) return required ? 'ارفع الملف أولًا' : null;
  if (key.length > 500 || !key.startsWith('uploads/') || key.includes('..')) return 'مسار الملف غير صالح';
  return null;
}

function sanitizeSections(input, knownKeys) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const keys = knownKeys ? knownKeys.map(([key]) => key) : Object.keys(source).slice(0, 20);
  const clean = {};
  for (const key of keys) clean[key] = text(source[key], 40000);
  return clean;
}

function addMonths(iso, months) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  date.setMonth(date.getMonth() + Number(months || 0));
  return date.toISOString().slice(0, 10);
}

async function logArb(env, user, caseId, action, summary) {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_trail (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(uid(), 'arbitration_cases', caseId, action, user.id, user.name || user.username, user.role, null, JSON.stringify({ summary }).slice(0, 8000), stamp())
      .run();
  } catch {
    /* سجل التدقيق مساعد */
  }
}

const DRAFT_SECTIONS = [
  ['preamble', 'ديباجة المذكرة'],
  ['facts', 'الوقائع'],
  ['claims', 'الطلبات'],
  ['defense', 'الدفاع'],
  ['reasons', 'الحيثيات'],
  ['operative', 'منطوق الحكم'],
];

export async function handleArbitrationRoutes(ctx) {
  const { request, env, url, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'arbitration' || !seg[2] || !seg[3]) return null;
  if (!perms?.canWrite?.('arbitration')) return fail('لا تملك صلاحية الوصول إلى التحكيم', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  const caseId = seg[2];
  const resource = seg[3];
  const itemId = seg[4] || null;
  const record = await env.DB.prepare('SELECT * FROM arbitration_cases WHERE id = ?').bind(caseId).first();
  if (!record) return fail('ملف التحكيم غير موجود', 404);

  if (method === 'DELETE') {
    if (!perms.canDelete) return fail('لا تملك صلاحية الحذف', 403);
  } else if (method !== 'GET' && !perms.canEdit) {
    return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);
  }

  const sessions = parse(record.sessions_json, []);
  const docs = parse(record.docs_json, []);
  const draft = parse(record.draft_json, {});
  const award = parse(record.award_json, null) || { status: 'لم يصدر', sections: {} };
  const agreement = parse(record.agreement_json, {});
  const parties = parse(record.parties_json, []);
  const arbitrators = parse(record.arbitrators_json, []);
  const deadline = addMonths(record.deadline_start, record.deadline_months);
  const deadlinePassed = deadline ? deadline < new Date().toISOString().slice(0, 10) : false;

  const save = async (column, value) => {
    await env.DB.prepare(`UPDATE arbitration_cases SET ${column} = ?, updated_at = ? WHERE id = ?`)
      .bind(JSON.stringify(value), stamp(), caseId)
      .run();
  };

  /* -------- الملف الكامل -------- */
  if (resource === 'full' && method === 'GET') {
    return ok({
      case: record,
      parties,
      arbitrators,
      sessions,
      docs,
      draft,
      draftSections: DRAFT_SECTIONS.map(([key, label]) => ({ key, label })),
      award,
      agreement,
      deadline: { start: record.deadline_start, months: record.deadline_months, due: deadline, passed: deadlinePassed },
    });
  }

  /* -------- الأطراف والهيئة -------- */
  if (resource === 'parties' && method === 'PUT') {
    const body = await request.json().catch(() => ({}));
    const rows = (Array.isArray(body.items) ? body.items : []).slice(0, 40).map((p) => ({
      name: text(p.name, 200),
      role: text(p.role, 60) || 'طرف',
      representative: text(p.representative, 200),
      phone: text(p.phone, 40),
      note: text(p.note, 500),
    }));
    await save('parties_json', rows);
    await logArb(env, user, caseId, 'تعديل الأطراف', `${rows.length} طرف`);
    return ok({ parties: rows });
  }

  if (resource === 'arbitrators' && method === 'PUT') {
    const body = await request.json().catch(() => ({}));
    const rows = (Array.isArray(body.items) ? body.items : []).slice(0, 20).map((p) => ({
      name: text(p.name, 200),
      role: text(p.role, 80) || 'محكم',
      side: text(p.side, 80),
      appointed_at: text(p.appointed_at, 20),
    }));
    await save('arbitrators_json', rows);
    await logArb(env, user, caseId, 'تعديل الهيئة', `${rows.length} عضو`);
    return ok({ arbitrators: rows });
  }

  /* -------- الجلسات -------- */
  if (resource === 'sessions') {
    if (method === 'GET') return ok({ sessions });
    if (method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const entry = {
        id: uid(),
        seq: sessions.reduce((max, s) => Math.max(max, Number(s.seq) || 0), 0) + 1,
        date: text(body.date, 20),
        time: text(body.time, 10),
        place: text(body.place, 200),
        attendees: text(body.attendees, 1000),
        decisions: text(body.decisions, 8000),
        next_date: text(body.next_date, 20),
        minute: text(body.minute, 20000),
        status: text(body.status, 40) || 'مجدولة',
        created_at: stamp(),
      };
      if (!entry.date) return fail('تاريخ الجلسة مطلوب', 400);
      const next = [...sessions, entry];
      await save('sessions_json', next);
      await logArb(env, user, caseId, 'إضافة جلسة تحكيم', `جلسة ${entry.seq} — ${entry.date}`);
      return Response.json({ session: entry, sessions: next }, { status: 201 });
    }
    if (!itemId) return fail('معرّف الجلسة مطلوب', 400);
    const index = sessions.findIndex((s) => s.id === itemId);
    if (index === -1) return fail('الجلسة غير موجودة', 404);
    if (method === 'DELETE') {
      const next = sessions.filter((s) => s.id !== itemId);
      await save('sessions_json', next);
      await logArb(env, user, caseId, 'حذف جلسة تحكيم', `جلسة ${sessions[index].seq}`);
      return ok({ sessions: next });
    }
    if (method === 'PATCH' || method === 'PUT') {
      const body = await request.json().catch(() => ({}));
      const merged = { ...sessions[index], updated_at: stamp() };
      for (const key of ['date', 'time', 'place', 'attendees', 'decisions', 'next_date', 'minute', 'status']) {
        if (key in body) merged[key] = text(body[key], key === 'minute' ? 20000 : 8000);
      }
      const next = sessions.map((s) => (s.id === itemId ? merged : s));
      await save('sessions_json', next);
      await logArb(env, user, caseId, 'تعديل جلسة تحكيم', `جلسة ${merged.seq}`);
      return ok({ session: merged, sessions: next });
    }
  }

  /* -------- المستندات -------- */
  if (resource === 'docs') {
    if (method === 'GET') return ok({ docs });
    if (method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const entry = {
        id: uid(),
        category: text(body.category, 80) || 'مستند',
        title: text(body.title, 300) || 'مستند',
        file_key: text(body.file_key, 500),
        file_name: text(body.file_name, 300),
        mime: text(body.mime, 120),
        size: Number(body.size) || 0,
        note: text(body.note, 1000),
        created_at: stamp(),
        created_by: user.name || user.username,
      };
      const keyProblem = uploadKeyProblem(body.file_key);
      if (keyProblem) return fail(keyProblem, 400);
      if (entry.size > 25 * 1024 * 1024) return fail('حجم المستند يتجاوز 25 ميجابايت', 400);
      const next = [entry, ...docs];
      await save('docs_json', next);
      await logArb(env, user, caseId, 'إضافة مستند تحكيم', entry.title);
      return Response.json({ doc: entry, docs: next }, { status: 201 });
    }
    if (itemId && method === 'DELETE') {
      const next = docs.filter((d) => d.id !== itemId);
      await save('docs_json', next);
      await logArb(env, user, caseId, 'حذف مستند تحكيم', itemId);
      return ok({ docs: next });
    }
  }

  /* -------- مذكرة التحكيم -------- */
  if (resource === 'draft') {
    if (method === 'GET') return ok({ draft, sections: DRAFT_SECTIONS.map(([key, label]) => ({ key, label })) });
    if (method === 'PUT' || method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const clean = sanitizeSections(body.sections, DRAFT_SECTIONS);
      const next = { sections: clean, status: text(body.status, 40) || 'مسودة', updated_at: stamp(), updated_by: user.name || user.username };
      await save('draft_json', next);
      await logArb(env, user, caseId, 'حفظ مذكرة التحكيم', next.status);
      return ok({ draft: next });
    }
  }

  /* -------- اتفاقية التحكيم -------- */
  if (resource === 'agreement') {
    if (method === 'GET') return ok({ agreement });
    if (method === 'PUT' || method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const keyProblem = uploadKeyProblem(body.signed_key, false);
      if (keyProblem) return fail(keyProblem, 400);
      const next = {
        ...agreement,
        title: text(body.title, 300) || 'اتفاقية تحكيم',
        clauses: text(body.clauses, 40000),
        signed_key: body.signed_key ? text(body.signed_key, 500) : agreement.signed_key || null,
        signed_name: body.signed_name ? text(body.signed_name, 300) : agreement.signed_name || null,
        signed_at: body.signed_key ? stamp() : agreement.signed_at || null,
        updated_at: stamp(),
      };
      await save('agreement_json', next);
      await logArb(env, user, caseId, 'حفظ اتفاقية التحكيم', next.signed_key ? 'موقعة' : 'مسودة');
      return ok({ agreement: next });
    }
  }

  /* -------- الحكم -------- */
  if (resource === 'award') {
    if (method === 'GET') return ok({ award });
    if (method === 'PUT' || method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const keyProblem = uploadKeyProblem(body.award_key, false);
      if (keyProblem) return fail(keyProblem, 400);
      const sections = sanitizeSections(body.sections || award.sections);
      const status = ['لم يصدر', 'مسودة', 'صادر', 'مُودَع'].includes(String(body.status)) ? String(body.status) : award.status || 'مسودة';
      const next = {
        status,
        sections,
        issued_at: text(body.issued_at, 20) || award.issued_at || null,
        filed_at: text(body.filed_at, 20) || award.filed_at || null,
        award_key: body.award_key ? text(body.award_key, 500) : award.award_key || null,
        award_name: body.award_name ? text(body.award_name, 300) : award.award_name || null,
        note: text(body.note, 4000),
        updated_at: stamp(),
        updated_by: user.name || user.username,
      };
      await save('award_json', next);
      await logArb(env, user, caseId, 'تحديث حكم التحكيم', status);
      return ok({ award: next });
    }
  }

  return fail('مسار التحكيم غير معروف', 404);
}
