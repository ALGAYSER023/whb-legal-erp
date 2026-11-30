/**
 * ملف التركة الكامل — مسارات فرعية تحت /api/estates/:id
 *
 * يعمل فوق الجداول الموجودة (estate_heirs, estate_parcels, estate_sessions,
 * estate_documents, estate_assignments, estate_audit_log) ويضيف:
 * - حساب الفروض الشرعية (فرائض + عول + رد) مع تنبيهات للحالات المعقّدة.
 * - التراكيز: توزيع صافي التركة على الأنصبة، ثم توقيعها بمستند.
 * - محاضر جلسات القسمة.
 *
 * كل العمليات تمر بصلاحية وحدة «المواريث» وصلاحية التعديل/الحذف المنفصلتين.
 */

import { computeFarz } from './farz.js';

/* ---------------------------- أدوات محلية ---------------------------- */

const ok = (data) => Response.json(data);
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const uid = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/* ------------------------ مساعدات قاعدة البيانات ---------------------- */

async function audit(env, user, estateId, action, entityType, entityId, summary, changes) {
  try {
    await env.DB.prepare(
      `INSERT INTO estate_audit_log (id, estate_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, summary, changes_json, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(uid(), estateId, user.id, user.name || user.username || 'مستخدم', user.role, action, entityType, entityId || null, summary, changes ? JSON.stringify(changes).slice(0, 8000) : null, stamp())
      .run();
  } catch {
    /* سجل التدقيق مساعد ولا يُفشل العملية */
  }
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/* ------------------------------ المسارات ---------------------------- */

const CHILD_TABLES = {
  heirs: {
    table: 'estate_heirs',
    columns: ['name', 'relation', 'age', 'status', 'guardian', 'guardian_relation', 'guardian_phone', 'guardian_document_id', 'notes', 'sort_order'],
    required: ['name', 'relation'],
    order: 'sort_order ASC, name ASC',
    label: 'وارث',
    // جدول الورثة بلا عمود إنشاء — لا يُدرج له created_at
    createdAt: false,
  },
  parcels: {
    table: 'estate_parcels',
    columns: ['place', 'area', 'unit', 'price', 'north', 'south', 'east', 'west', 'engineer', 'notes', 'map_document_id'],
    required: ['place'],
    order: 'created_at ASC',
    label: 'موضع مسح',
  },
  sessions: {
    table: 'estate_sessions',
    columns: ['seq', 'date', 'time', 'place', 'attendees', 'decisions', 'next_date', 'status', 'secretary_name'],
    required: ['date'],
    order: 'seq ASC',
    label: 'جلسة قسمة',
  },
  assignments: {
    table: 'estate_assignments',
    columns: ['user_id', 'role'],
    required: ['user_id', 'role'],
    order: 'created_at ASC',
    label: 'تكليف',
  },
  documents: {
    table: 'estate_documents',
    columns: ['category', 'title', 'file_key', 'file_name', 'mime', 'size', 'heir_id', 'session_id', 'parcel_id', 'pages_count', 'presented_by', 'description'],
    required: ['category', 'title', 'file_key', 'file_name', 'mime'],
    order: 'created_at DESC',
    label: 'مستند',
  },
};

// أرقام الجداول الفرعية كلها غير سالبة (عمر، مساحة، سعر، رقم جلسة، حجم، صفحات)
const NUMERIC_CHILD_FIELDS = new Set(['age', 'sort_order', 'area', 'price', 'seq', 'size', 'pages_count']);

const SCHOOL_CODES = new Set(['shafii', 'maliki', 'hanbali', 'hanafi']);
const pickSchool = (value, fallback = 'shafii') => {
  const code = String(value || '').trim();
  return SCHOOL_CODES.has(code) ? code : fallback;
};

/** يقبل فقط مفاتيح الرفع التي ينشئها الخادم — لا روابط خارجية ولا مسارات عشوائية */
function uploadKeyProblem(value) {
  const key = String(value || '').trim();
  if (!key) return 'الملف مطلوب';
  if (key.length > 500 || !key.startsWith('uploads/') || key.includes('..')) return 'مسار الملف غير صالح';
  return null;
}

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

function coerceValue(column, raw) {
  if (NUMERIC_CHILD_FIELDS.has(column)) return Math.max(0, num(raw));
  return text(raw, 20000) || null;
}

export async function handleEstateRoutes(ctx) {
  const { request, env, url, path, method, seg, user, perms, sameOrigin } = ctx;
  if (seg[1] !== 'estates' || !seg[2] || !seg[3]) return null;
  if (!perms?.canWrite?.('estates')) return fail('لا تملك صلاحية الوصول إلى المواريث', 403);
  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);

  const estateId = seg[2];
  const resource = seg[3];
  const schoolOptions = { school: pickSchool(url.searchParams.get('school')) };
  const childId = seg[4] || null;
  // العزل: وحدة «المواريث» غير مقسّمة بين المحامين (كما في قائمة الوحدة)،
  // فالوصول هنا بصلاحية الوحدة لا بمنشئ الملف — وإلا رأى المحامي القائمة ولم يفتح الملف.
  const estate = await env.DB.prepare('SELECT * FROM estate_cases WHERE id = ?').bind(estateId).first();
  if (!estate) return fail('ملف الميراث غير موجود', 404);

  if (method === 'DELETE') {
    if (!perms.canDelete) return fail('لا تملك صلاحية الحذف', 403);
  } else if (method !== 'GET' && !perms.canEdit) {
    return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);
  }

  /* -------- الملف الكامل: طلب واحد لكل تبويبات الشاشة -------- */
  if (resource === 'full' && method === 'GET') {
    const [heirs, parcels, sessions, documents, assignments, auditRows, staff] = await Promise.all([
      env.DB.prepare('SELECT * FROM estate_heirs WHERE estate_id = ? ORDER BY sort_order ASC, name ASC').bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_parcels WHERE estate_id = ? ORDER BY created_at ASC').bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_sessions WHERE estate_id = ? ORDER BY seq ASC').bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_documents WHERE estate_id = ? ORDER BY created_at DESC').bind(estateId).all(),
      env.DB.prepare(
        `SELECT a.*, u.name AS user_name, u.role AS user_role FROM estate_assignments a
           LEFT JOIN users u ON u.id = a.user_id WHERE a.estate_id = ? ORDER BY a.created_at ASC`
      ).bind(estateId).all(),
      env.DB.prepare('SELECT * FROM estate_audit_log WHERE estate_id = ? ORDER BY created_at DESC LIMIT 80').bind(estateId).all(),
      env.DB.prepare("SELECT id, name, role FROM users WHERE active = 1 AND role IN ('admin','lawyer','clerk','trainee') ORDER BY name").all(),
    ]);
    const heirRows = heirs.results || [];
    return ok({
      estate,
      heirs: heirRows,
      parcels: parcels.results || [],
      sessions: (sessions.results || []).map((s) => ({ ...s, minute: parseJson(s.minutes_json, null) })),
      documents: documents.results || [],
      assignments: assignments.results || [],
      staff: staff.results || [],
      audit: (auditRows.results || []).map((a) => ({ ...a, changes: parseJson(a.changes_json, null) })),
      farz: computeFarz(heirRows, schoolOptions),
      concentration: parseJson(estate.concentration_json, null),
    });
  }

  /* -------- الفروض -------- */
  if (resource === 'farz' && method === 'GET') {
    const heirs = await env.DB.prepare('SELECT * FROM estate_heirs WHERE estate_id = ?').bind(estateId).all();
    return ok(computeFarz(heirs.results || [], schoolOptions));
  }

  /* -------- التراكيز -------- */
  if (resource === 'concentration') {
    if (method === 'GET') return ok({ concentration: parseJson(estate.concentration_json, null) });

    if (method === 'POST' && !childId) {
      const heirs = (await env.DB.prepare('SELECT * FROM estate_heirs WHERE estate_id = ?').bind(estateId).all()).results || [];
      const parcels = (await env.DB.prepare('SELECT * FROM estate_parcels WHERE estate_id = ?').bind(estateId).all()).results || [];
      const body = await request.json().catch(() => ({}));
      const farz = computeFarz(heirs, { school: pickSchool(body?.school, schoolOptions.school) });
      const parcelsTotal = parcels.reduce((sum, p) => sum + num(p.price), 0);
      const gross = parcelsTotal > 0 ? parcelsTotal : num(estate.estate_value);
      const debts = Math.min(num(estate.debts), gross);
      const net = Math.max(0, gross - debts);
      const rows = farz.rows.map((r) => ({ ...r, amount: Number(((net * r.percent) / 100).toFixed(2)) }));
      const concentration = {
        status: 'مسودة',
        at: stamp(),
        by: user.name || user.username,
        basis: parcelsTotal > 0 ? 'مجموع أثمان مواضع المسح' : 'قيمة التركة المسجلة',
        parcels_total: Number(parcelsTotal.toFixed(2)),
        gross: Number(gross.toFixed(2)),
        debts: Number(debts.toFixed(2)),
        net: Number(net.toFixed(2)),
        farz_status: farz.status,
        school: farz.school,
        school_label: farz.school_label,
        warnings: farz.warnings,
        rows,
        signed: null,
      };
      await env.DB.prepare('UPDATE estate_cases SET concentration_json = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(concentration), stamp(), estateId)
        .run();
      await audit(env, user, estateId, 'توليد التراكيز', 'concentration', null, `توليد تراكيز على صافي ${net.toFixed(2)}`, { net, rows: rows.length });
      return ok({ concentration });
    }

    if (method === 'POST' && childId === 'sign') {
      const current = parseJson(estate.concentration_json, null);
      if (!current || !Array.isArray(current.rows) || !current.rows.length) {
        return fail('لا توجد تراكيز مولّدة لتوقيعها — ولّد التراكيز أولًا', 409);
      }
      const body = await request.json().catch(() => ({}));
      const signedKey = text(body.file_key, 500);
      if (!signedKey) return fail('ارفع نسخة التراكيز الموقّعة أولًا ثم أعد المحاولة', 400);
      const signed = {
        file_key: signedKey,
        file_name: text(body.file_name, 300) || 'تراكيز موقعة',
        mime: text(body.mime, 120) || 'application/octet-stream',
        size: num(body.size),
        note: text(body.note, 1000),
        signed_at: stamp(),
        signed_by: text(body.signed_by, 200) || user.name || user.username,
      };
      const next = { ...current, status: 'موقّع', signed };
      await env.DB.prepare('UPDATE estate_cases SET concentration_json = ?, updated_at = ? WHERE id = ?')
        .bind(JSON.stringify(next), stamp(), estateId)
        .run();
      await audit(env, user, estateId, 'توقيع التراكيز', 'concentration', null, `إرفاق التراكيز الموقعة (${signed.file_name})`, { file_key: signedKey });
      return ok({ concentration: next });
    }
    return fail('مسار التراكيز غير معروف', 404);
  }

  /* -------- محضر جلسة القسمة -------- */
  if (resource === 'sessions' && childId && seg[5] === 'minute') {
    const session = await env.DB.prepare('SELECT * FROM estate_sessions WHERE id = ? AND estate_id = ?').bind(childId, estateId).first();
    if (!session) return fail('الجلسة غير موجودة', 404);
    if (method === 'GET') return ok({ minute: parseJson(session.minutes_json, null), session });
    if (method === 'PUT' || method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const pages = Array.isArray(body.pages) ? body.pages.slice(0, 40) : [];
      const minute = {
        header: text(body.header, 300),
        place: text(body.place, 200),
        date: text(body.date, 40) || session.date,
        attendees: text(body.attendees, 2000),
        body: text(body.body, 20000),
        decisions: text(body.decisions, 8000),
        next_date: text(body.next_date, 40),
        pages,
        // الواجهة ترسل «مسحوب»، وبعض الطلبات القديمة «مسحود» — نقبل الصيغتين
        status: ['مسحوب', 'مسحود'].includes(String(body.status || '')) ? 'مسحوب' : 'مسودة',
        updated_at: stamp(),
        updated_by: user.name || user.username,
      };
      await env.DB.prepare(
        `UPDATE estate_sessions SET minutes_json = ?, minutes_status = ?, minutes_updated_at = ?, minutes_updated_by = ? WHERE id = ?`
      )
        .bind(JSON.stringify(minute), minute.status, minute.updated_at, minute.updated_by, childId)
        .run();
      await audit(env, user, estateId, 'تحرير محضر', 'session', childId, `محضر جلسة القسمة رقم ${session.seq}`, { status: minute.status });
      return ok({ minute });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('UPDATE estate_sessions SET minutes_json = NULL, minutes_status = ? WHERE id = ?').bind('none', childId).run();
      await audit(env, user, estateId, 'حذف محضر', 'session', childId, `حذف محضر الجلسة رقم ${session.seq}`);
      return ok({ ok: true });
    }
  }

  /* -------- CRUD للجداول الفرعية -------- */
  const spec = CHILD_TABLES[resource];
  if (!spec) return fail('مسار غير معروف', 404);

  if (method === 'GET' && !childId) {
    const rows = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE estate_id = ? ORDER BY ${spec.order}`).bind(estateId).all();
    return ok({ items: rows.results || [] });
  }

  if (method === 'POST' && !childId) {
    const body = await request.json().catch(() => ({}));
    const values = {};
    for (const column of spec.columns) {
      if (!(column in body)) continue;
      values[column] = coerceValue(column, body[column]);
    }
    for (const required of spec.required) {
      if (values[required] === undefined || values[required] === null || values[required] === '') {
        return fail(`الحقل «${required}» مطلوب`, 400);
      }
    }
    if (resource === 'documents') {
      const keyProblem = uploadKeyProblem(values.file_key);
      if (keyProblem) return fail(keyProblem, 400);
      if (num(values.size) > MAX_UPLOAD_BYTES) return fail('حجم المستند يتجاوز 25 ميجابايت', 400);
    }
    if (resource === 'assignments') {
      const member = await env.DB.prepare('SELECT id FROM users WHERE id = ? AND active = 1').bind(values.user_id).first();
      if (!member) return fail('العضو غير موجود أو غير مفعّل', 400);
      const duplicate = await env.DB.prepare('SELECT id FROM estate_assignments WHERE estate_id = ? AND user_id = ?').bind(estateId, values.user_id).first();
      if (duplicate) return fail('هذا العضو مكلّف بالملف مسبقًا', 409);
    }
    if (resource === 'sessions') {
      // الرقم يُحسب في الخادم حتى لا يتكرر أو يقفز بعد الحذف
      const last = await env.DB.prepare('SELECT MAX(seq) AS max_seq FROM estate_sessions WHERE estate_id = ?').bind(estateId).first();
      values.seq = num(last?.max_seq) + 1;
    }
    const id = uid();
    const now = stamp();
    const createdAt = spec.createdAt === false ? [] : ['created_at'];
    const columns = ['id', 'estate_id', ...createdAt, ...Object.keys(values)];
    const params = [id, estateId, ...(createdAt.length ? [now] : []), ...Object.values(values)];
    const placeholders = columns.map(() => '?').join(', ');
    try {
      await env.DB.prepare(
        `INSERT INTO ${spec.table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${placeholders})`
      )
        .bind(...params)
        .run();
    } catch (e) {
      return fail(`تعذّر حفظ ${spec.label}: ${e?.message || e}`, 400);
    }
    await audit(env, user, estateId, `إضافة ${spec.label}`, resource, id, `إضافة ${spec.label}: ${values.title || values.name || values.place || values.date || values.role || ''}`);
    const row = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).bind(id).first();
    return Response.json({ item: row }, { status: 201 });
  }

  if (childId && (method === 'PATCH' || method === 'PUT' || method === 'DELETE')) {
    const existing = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE id = ? AND estate_id = ?`).bind(childId, estateId).first();
    if (!existing) return fail(`${spec.label} غير موجود`, 404);
    if (method === 'DELETE') {
      await env.DB.prepare(`DELETE FROM ${spec.table} WHERE id = ? AND estate_id = ?`).bind(childId, estateId).run();
      await audit(env, user, estateId, `حذف ${spec.label}`, resource, childId, `حذف ${spec.label}`, { before: existing });
      return ok({ ok: true });
    }
    const body = await request.json().catch(() => ({}));
    const sets = [];
    const params = [];
    for (const column of spec.columns) {
      if (!(column in body)) continue;
      // الرقم التسلسلي للجلسة لا يُعدّل يدويًا
      if (resource === 'sessions' && column === 'seq') continue;
      sets.push(`"${column}" = ?`);
      params.push(coerceValue(column, body[column]));
    }
    if (resource === 'documents' && 'file_key' in body) {
      const keyProblem = uploadKeyProblem(body.file_key);
      if (keyProblem) return fail(keyProblem, 400);
    }
    if (!sets.length) return fail('لا يوجد ما يُحدَّث');
    await env.DB.prepare(`UPDATE ${spec.table} SET ${sets.join(', ')} WHERE id = ? AND estate_id = ?`)
      .bind(...params, childId, estateId)
      .run();
    const row = await env.DB.prepare(`SELECT * FROM ${spec.table} WHERE id = ?`).bind(childId).first();
    await audit(env, user, estateId, `تعديل ${spec.label}`, resource, childId, `تعديل ${spec.label}`, { before: existing, after: row });
    return ok({ item: row });
  }

  return fail('طريقة الطلب غير مدعومة', 405);
}
