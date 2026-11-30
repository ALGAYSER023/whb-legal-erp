/**
 * البنية السحابية — النسخ المحفوظة، الإشعارات، ورموز استعادة كلمة المرور.
 *
 * - النسخ: قراءة قائمة نسخ الأمان من R2 ومعاينتها (بلا أي تعديل) وحذفها.
 *   الاستعادة الفعلية من نسخة محفوظة تبقى في worker/index.js لأنها تعيد
 *   استخدام مسار التحقق والتطبيق والتراجع الموجود هناك.
 * - الإشعارات: مركز إشعارات المكتب (جدول notifications المشترك).
 * - رموز الاستعادة: يصدرها المدير مرة واحدة، ويستهلكها المسار العام
 *   /api/auth/reset-password في worker/index.js.
 */

const ok = (data, status = 200) => Response.json(data, { status });
const fail = (message, status = 400) => Response.json({ error: message }, { status });

const SAFETY_PREFIX = 'backups/safety';
const JOURNAL_KEY = 'backups/restore-journal.json';
const MAX_PREVIEW_BYTES = 250 * 1024 * 1024;
const MAX_PREVIEW_ROWS = 200000;
const SAFETY_KEY_RE = /^backups\/safety\/[A-Za-z0-9._-]+$/;

function text(value, max = 1000) {
  return String(value ?? '').trim().slice(0, max);
}

async function* readLines(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) >= 0) {
        yield buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield buffer;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      /* القارئ محرَّر أصلًا */
    }
  }
}

/** عدّ صفوف كل جدول في نسخة NDJSON دون تعديل أي شيء */
async function backupStats(env, object) {
  const currentTables = new Set(
    (
      await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
    ).results?.map((r) => String(r.name)) || []
  );
  const counts = new Map();
  const warnings = [];
  let header = null;
  let rows = 0;
  let activeAdmin = false;
  let truncated = false;

  for await (const raw of readLines(object.body)) {
    if (!raw.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'النسخة تالفة: سطر JSON غير صالح', warnings };
    }
    if (!header) {
      if (!entry || !Array.isArray(entry.tables)) return { ok: false, error: 'صيغة النسخة غير معروفة', warnings };
      header = entry;
      continue;
    }
    if (entry?.done) continue;
    const table = String(entry?.table || '');
    const batch = Array.isArray(entry?.rows) ? entry.rows : [];
    counts.set(table, (counts.get(table) || 0) + batch.length);
    rows += batch.length;
    if (table === 'users') {
      for (const row of batch) {
        if (String(row?.role).toLowerCase() === 'admin' && Number(row?.active) === 1) activeAdmin = true;
      }
    }
    if (rows > MAX_PREVIEW_ROWS) {
      truncated = true;
      warnings.push(`المعاينة توقفت عند ${MAX_PREVIEW_ROWS.toLocaleString('ar')} صف — النسخة أكبر من ذلك.`);
      break;
    }
  }

  const tables = [];
  let missing = 0;
  for (const [name, count] of counts) {
    if (!currentTables.has(name)) {
      missing += 1;
      warnings.push(`جدول «${name}» غير موجود في قاعدة البيانات الحالية — لن يُستعاد.`);
    }
    let current = 0;
    if (currentTables.has(name) && /^[A-Za-z0-9_]+$/.test(name)) {
      current = Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).first())?.n || 0);
    }
    tables.push({ name, rows: count, current, delta: count - current, missing: !currentTables.has(name) });
  }
  tables.sort((a, b) => b.rows - a.rows);

  if (!header) warnings.push('النسخة فارغة أو تفتقد رأس الجداول.');
  if (!activeAdmin) warnings.push('لا يوجد مدير نشط في النسخة — ستُرفض الاستعادة.');
  if (missing) warnings.push(`${missing} جدول من النسخة غير موجود في المخطط الحالي.`);

  return {
    ok: Boolean(header) && activeAdmin && !missing && !truncated,
    format: header?.format || null,
    version: header?.version || null,
    created_at: header?.created_at || null,
    active_admin: activeAdmin,
    truncated,
    tables,
    totals: {
      rows,
      tables: counts.size,
      current_rows: tables.reduce((sum, t) => sum + t.current, 0),
    },
    warnings,
  };
}

async function listBackups(env) {
  const listed = await env.FILES.list({ prefix: `${SAFETY_PREFIX}/`, limit: 100 });
  const items = (listed.objects || [])
    .map((o) => ({
      key: String(o.key),
      name: String(o.key).split('/').pop(),
      size: Number(o.size) || 0,
      uploaded: o.uploaded instanceof Date ? o.uploaded.toISOString() : String(o.uploaded || o.customMetadata?.createdAt || ''),
    }))
    .sort((a, b) => String(b.uploaded).localeCompare(String(a.uploaded)));

  let journal = null;
  try {
    const stored = await env.FILES.get(JOURNAL_KEY);
    if (stored) journal = await stored.json();
  } catch {
    journal = null;
  }
  return { items, journal };
}

export async function handleCloudRoutes(ctx) {
  const { request, env, url, path, method, seg, user, sameOrigin } = ctx;

  /* ------------------------------ الإشعارات ---------------------------- */
  const isAdmin = user?.role === 'admin';

  if (path === '/api/notifications' && method === 'GET') {
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 30, 1), 100);
    const [rows, unread] = await Promise.all([
      env.DB.prepare(
        'SELECT * FROM notifications WHERE user_id IS NULL OR user_id = ? ORDER BY at DESC LIMIT ?'
      )
        .bind(user.id, limit)
        .all(),
      env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE unread = 1 AND (user_id IS NULL OR user_id = ?)')
        .bind(user.id)
        .first(),
    ]);
    return ok({ items: rows.results || [], unread: Number(unread?.n || 0) });
  }

  if (path === '/api/notifications' && method === 'POST') {
    if (!isAdmin) return fail('للمدير فقط', 403);
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    const body = await request.json().catch(() => ({}));
    const message = text(body.text, 1000);
    if (!message) return fail('نص الإشعار مطلوب', 400);
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO notifications (id, text, kind, at, unread) VALUES (?,?,?,?,1)')
      .bind(id, message, text(body.kind, 40) || 'نظام', new Date().toISOString())
      .run();
    return ok({ item: { id, text: message } }, 201);
  }

  if (path === '/api/notifications/read-all' && method === 'POST') {
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    await env.DB.prepare('UPDATE notifications SET unread = 0 WHERE unread = 1 AND (user_id IS NULL OR user_id = ?)')
      .bind(user.id)
      .run();
    return ok({ ok: true });
  }

  if (seg[1] === 'notifications' && seg[2] && seg[3] === 'read' && method === 'POST') {
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    await env.DB.prepare('UPDATE notifications SET unread = 0 WHERE id = ? AND (user_id IS NULL OR user_id = ?)')
      .bind(seg[2], user.id)
      .run();
    return ok({ ok: true });
  }

  if (seg[1] === 'notifications' && seg[2] && method === 'DELETE') {
    if (!isAdmin) return fail('للمدير فقط', 403);
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    await env.DB.prepare('DELETE FROM notifications WHERE id = ?').bind(seg[2]).run();
    return ok({ ok: true });
  }

  /* --------------------------- النسخ المحفوظة --------------------------- */
  if (path !== '/api/cloud/backups') return null;
  if (!isAdmin) return fail('للمدير فقط', 403);
  if (!env.FILES) return fail('مخزن الملفات غير مربوط (FILES)', 500);

  if (method === 'GET') {
    if (typeof env.FILES.list !== 'function') return fail('مخزن الملفات لا يدعم العرض — حدّث الخادم', 501);
    const { items, journal } = await listBackups(env);
    return ok({
      items,
      journal,
      limits: { total_bytes: 250 * 1024 * 1024, keep: 2 },
      count: items.length,
    });
  }

  if (method === 'DELETE') {
    if (!sameOrigin(request)) return fail('طلب غير مسموح', 403);
    const key = text(url.searchParams.get('key'), 300);
    if (!SAFETY_KEY_RE.test(key)) return fail('مفتاح نسخة غير مسموح', 403);
    await env.FILES.delete(key);
    return ok({ ok: true });
  }

  return fail('طريقة غير مدعومة', 405);
}

/** معاينة نسخة محفوظة — GET /api/cloud/backups/preview?key=... (للمدير فقط) */
export async function handleBackupPreview(ctx) {
  const { request, env, url, path, method, user } = ctx;
  if (path !== '/api/cloud/backups/preview' || method !== 'GET') return null;
  if (user?.role !== 'admin') return fail('للمدير فقط', 403);
  if (!env.FILES) return fail('مخزن الملفات غير مربوط (FILES)', 500);

  const key = text(url.searchParams.get('key'), 300);
  if (!SAFETY_KEY_RE.test(key)) return fail('مفتاح نسخة غير مسموح', 403);
  const head = await env.FILES.head(key).catch(() => null);
  if (!head) return fail('النسخة غير موجودة', 404);
  if (Number(head.size) > MAX_PREVIEW_BYTES) return fail('حجم النسخة يتجاوز الحد المسموح', 413);

  const object = await env.FILES.get(key);
  if (!object) return fail('النسخة غير موجودة', 404);

  try {
    const stats = await backupStats(env, object);
    return ok({
      key,
      size: Number(head.size) || 0,
      uploaded: head.uploaded instanceof Date ? head.uploaded.toISOString() : String(head.uploaded || ''),
      ...stats,
    });
  } catch (e) {
    return fail(`تعذّرت قراءة النسخة: ${String(e?.message || e).slice(0, 200)}`, 422);
  }
}
