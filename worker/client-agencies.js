/**
 * الوكالات المتعددة للموكل + رمز الموكل التسلسلي.
 *
 * كل وكالة سجل مستقل (رقم القيد، الجهة الموثقة، تاريخ القيد، أسماء الموكلين،
 * وملف سكانر/PDF)، فيمكن للموكل الواحد أو للموكلين المتعددين إسناد أكثر من
 * وكالة للمكتب. كل شيء محلي في D1 وملفات المكتب المشفّرة.
 */
import { nextClientCode, nextPoaNumber } from './cases-extra.js';
import {
  archiveClientEntry,
  ensureClientArcFolder,
  ensureClientArchiveSchema,
  removeClientArchiveEntry,
} from './client-archive.js';

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });
const text = (v, max = 4000) => String(v ?? '').trim().slice(0, max);
const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const uuid = () => crypto.randomUUID();
const nowIso = () => new Date().toISOString();

async function clientInScope(env, id, user) {
  const scoped = user.role === 'lawyer' || user.role === 'trainee';
  return env.DB.prepare(
    `SELECT id, name, code FROM clients WHERE id = ?
      ${scoped ? ' AND (id IN (SELECT client_id FROM cases WHERE assigned_lawyer_id = ?) OR created_by = ?)' : ''}`
  )
    .bind(...(scoped ? [id, user.id, user.id] : [id]))
    .first();
}

function cleanFile(body) {
  const key = text(body.file_key, 500);
  if (!key) return { file_key: null, file_name: null, file_mime: null, file_size: 0 };
  if (!key.startsWith('uploads/')) return null;
  return {
    file_key: key,
    file_name: text(body.file_name, 300) || 'وكالة',
    file_mime: text(body.file_mime, 120) || 'application/octet-stream',
    file_size: Math.max(0, num(body.file_size)),
  };
}

export async function handleClientAgencyRoutes({ request, env, method, seg, user, perms, sameOrigin }) {
  if (seg[1] !== 'clients') return null;
  if (!perms?.modules?.includes('clients')) return fail('لا تملك صلاحية الموكلين', 403);

  /* ---- معاينة رمز الموكل التسلسلي ---- */
  if (seg[2] === 'code-preview' && method === 'GET') {
    if (!perms.canWrite('clients')) return fail('لا تملك صلاحية إضافة الموكلين', 403);
    return ok({ code: await nextClientCode(env) });
  }

  const clientId = seg[2];

  /* ---- ملف الأرشيف الموحّد للموكل ---- */
  if (clientId && seg[3] === 'archive') {
    const client = await clientInScope(env, clientId, user);
    if (!client) return fail('الموكل غير موجود أو خارج نطاق صلاحيتك', 404);
    if (method !== 'GET') return fail('طريقة الطلب غير مدعومة', 405);
    await ensureClientArchiveSchema(env);
    const folder = await ensureClientArcFolder(env, user, client);
    const rows = await env.DB.prepare(
      `SELECT * FROM client_archive WHERE client_id = ?
        ORDER BY COALESCE(happened_at, created_at) ASC, created_at ASC LIMIT 500`
    )
      .bind(clientId)
      .all();
    return ok({ client, folder, items: rows.results || [] });
  }

  if (!clientId || seg[3] !== 'poas') return null;
  const client = await clientInScope(env, clientId, user);
  if (!client) return fail('الموكل غير موجود أو خارج نطاق صلاحيتك', 404);

  if (method === 'GET') {
    const rows = await env.DB.prepare(
      'SELECT * FROM client_poas WHERE client_id = ? ORDER BY issued_at ASC, created_at ASC LIMIT 300'
    )
      .bind(clientId)
      .all();
    return ok({ items: rows.results || [], client });
  }

  if (method !== 'GET' && !sameOrigin(request)) return fail('طلب غير مسموح', 403);
  if (!perms.canWrite('clients')) return fail('صلاحيتك للقراءة فقط — لا تعديل', 403);

  if (method === 'POST') {
    const body = await request.json().catch(() => ({}));
    const file = cleanFile(body);
    if (!file) return fail('مفتاح ملف الوكالة غير صالح', 400);
    const poaNumber = text(body.poa_number, 80) || (await nextPoaNumber(env));
    const duplicate = await env.DB.prepare('SELECT id FROM client_poas WHERE client_id = ? AND poa_number = ?')
      .bind(clientId, poaNumber)
      .first();
    if (duplicate) return fail('رقم الوكالة مسجّل لهذا الموكل مسبقًا', 409);
    const row = {
      id: uuid(),
      client_id: clientId,
      poa_number: poaNumber,
      court_reg_no: text(body.court_reg_no, 120) || null,
      court_name: text(body.court_name, 200) || null,
      issued_at: text(body.issued_at, 10) || null,
      clients_names: text(body.clients_names, 500) || null,
      ...file,
      created_by: user.id,
      created_at: nowIso(),
    };
    await env.DB.prepare(
      `INSERT INTO client_poas
         (id, client_id, poa_number, court_reg_no, court_name, issued_at, clients_names,
          file_key, file_name, file_mime, file_size, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        row.id,
        row.client_id,
        row.poa_number,
        row.court_reg_no,
        row.court_name,
        row.issued_at,
        row.clients_names,
        row.file_key,
        row.file_name,
        row.file_mime,
        row.file_size,
        row.created_by,
        row.created_at
      )
      .run();
    await archiveClientEntry(env, user, {
      clientId,
      kind: 'poa',
      refId: row.id,
      title: `وكالة رقم ${poaNumber} — ${row.court_name || 'بدون جهة'}`,
      poaNumber,
      happenedAt: row.issued_at,
      fileKey: row.file_key,
      fileName: row.file_name,
      fileMime: row.file_mime,
      fileSize: row.file_size,
    }).catch(() => null);
    return ok({ item: row }, 201);
  }

  if ((method === 'PATCH' || method === 'PUT') && seg[4]) {
    const body = await request.json().catch(() => ({}));
    const current = await env.DB.prepare('SELECT * FROM client_poas WHERE id = ? AND client_id = ?')
      .bind(seg[4], clientId)
      .first();
    if (!current) return fail('الوكالة غير موجودة', 404);
    const file = cleanFile(body);
    if (!file) return fail('مفتاح ملف الوكالة غير صالح', 400);
    const poaNumber = text(body.poa_number, 80) || current.poa_number;
    const duplicate = await env.DB.prepare(
      'SELECT id FROM client_poas WHERE client_id = ? AND poa_number = ? AND id <> ?'
    )
      .bind(clientId, poaNumber, seg[4])
      .first();
    if (duplicate) return fail('رقم الوكالة مسجّل لهذا الموكل مسبقًا', 409);
    await env.DB.prepare(
      `UPDATE client_poas SET poa_number = ?, court_reg_no = ?, court_name = ?, issued_at = ?, clients_names = ?,
              file_key = ?, file_name = ?, file_mime = ?, file_size = ?
        WHERE id = ? AND client_id = ?`
    )
      .bind(
        poaNumber,
        text(body.court_reg_no, 120) || null,
        text(body.court_name, 200) || null,
        text(body.issued_at, 10) || null,
        text(body.clients_names, 500) || null,
        file.file_key || current.file_key,
        file.file_key ? file.file_name : current.file_name,
        file.file_key ? file.file_mime : current.file_mime,
        file.file_key ? file.file_size : current.file_size,
        seg[4],
        clientId
      )
      .run();
    const item = await env.DB.prepare('SELECT * FROM client_poas WHERE id = ?').bind(seg[4]).first();
    await removeClientArchiveEntry(env, clientId, 'poa', seg[4]);
    await archiveClientEntry(env, user, {
      clientId,
      kind: 'poa',
      refId: seg[4],
      title: `وكالة رقم ${poaNumber} — ${item?.court_name || 'بدون جهة'}`,
      poaNumber,
      happenedAt: item?.issued_at,
      fileKey: item?.file_key,
      fileName: item?.file_name,
      fileMime: item?.file_mime,
      fileSize: item?.file_size,
    }).catch(() => null);
    return ok({ item });
  }

  if (method === 'DELETE' && seg[4]) {
    await env.DB.prepare('DELETE FROM client_poas WHERE id = ? AND client_id = ?').bind(seg[4], clientId).run();
    await removeClientArchiveEntry(env, clientId, 'poa', seg[4]);
    return ok({ ok: true });
  }

  return fail('طريقة الطلب غير مدعومة', 405);
}
