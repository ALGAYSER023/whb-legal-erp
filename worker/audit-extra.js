/**
 * سجل التدقيق والرقابة — قراءة مركزية لمدير المكتب فقط.
 *
 * المصدر الأساسي audit_trail (قبل/بعد)، وتُضم إليه محاولات الدخول الفاشلة
 * من login_failures لأنها لا تُكتب في audit_trail. عنوان IP يُقرأ من
 * audit_trail عند توفره، وإلا يُستنتج من operation_log القريب زمنيًا.
 */

const ENTITY_TABLES = {
  case: [
    'cases',
    'hearings',
    'case_deadlines',
    'case_drafts',
    'arbitration_cases',
    'arb_cases',
    'arb_parties',
    'arb_sessions',
    'estate_cases',
    'est_cases',
  ],
  client: ['clients', 'client_poas', 'client_agencies'],
  transaction: [
    'finance_transactions',
    'finance_invoices',
    'finance_invoice_items',
    'finance_agreements',
    'finance_charges',
    'finance_agents',
    'currency_rates',
    'client_trust_transactions',
  ],
  document: [
    'case_documents',
    'client_documents',
    'archive_documents',
    'estate_documents',
    'est_documents',
    'est_exhibits',
    'arb_exhibits',
  ],
  user: ['users', 'staff', 'sessions', 'login_failures', 'login_invites', 'access_tokens'],
  backup: ['backup', 'backups', 'cloud_backups', 'sync_imports', 'remote_access'],
};

const ENTITY_LABELS = {
  case: 'قضية',
  client: 'موكل',
  transaction: 'حركة مالية',
  document: 'مستند',
  user: 'مستخدم',
  backup: 'نسخ احتياطي',
  other: 'أخرى',
};

const ACTION_LABELS = {
  create: 'إنشاء',
  update: 'تعديل',
  delete: 'حذف',
  export: 'تصدير',
  login_failed: 'فشل دخول',
};

const ACTION_FILTERS = {
  create: "lower(e.action) IN ('create','insert','add') OR e.action LIKE '%إنشاء%' OR e.action LIKE '%إضافة%'",
  update: "lower(e.action) IN ('update','edit') OR e.action LIKE '%تعديل%'",
  delete: "lower(e.action) IN ('delete','remove') OR e.action LIKE '%حذف%'",
  export: "lower(e.action) IN ('export') OR e.action LIKE '%تصدير%'",
  login_failed: "e.action = 'login_failed'",
};

const ENTITY_BY_TABLE = {};
for (const [entity, tables] of Object.entries(ENTITY_TABLES)) {
  for (const table of tables) ENTITY_BY_TABLE[table] = entity;
}

const text = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

function entityOf(table) {
  return ENTITY_BY_TABLE[String(table || '')] || 'other';
}

function actionOf(action) {
  const value = String(action || '').toLowerCase();
  if (value === 'login_failed') return 'login_failed';
  if (['create', 'insert', 'add'].includes(value) || /إنشاء|إضافة/.test(value)) return 'create';
  if (['update', 'edit'].includes(value) || /تعديل/.test(value)) return 'update';
  if (['delete', 'remove'].includes(value) || /حذف/.test(value)) return 'delete';
  if (value === 'export' || /تصدير/.test(value)) return 'export';
  return 'other';
}

function actionLabel(action, type) {
  return ACTION_LABELS[type] || String(action || '—');
}

function linkFor(entity, table, recordId) {
  const id = encodeURIComponent(String(recordId || ''));
  if (entity === 'client' && table === 'clients' && id) return `/clients/${id}`;
  if (entity === 'client') return '/clients';
  if (entity === 'transaction') return '/finance';
  if (entity === 'document') return '/documents';
  if (entity === 'case') return '/cases';
  if (entity === 'user') return '/settings';
  if (entity === 'backup') return '/settings';
  return null;
}

function parseJson(value) {
  if (value === null || value === undefined || value === '') return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function dateFilter(value) {
  const raw = text(value, 10);
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  return raw;
}

/** المعالج الفعلي — يستقبل ctx الكامل من worker/index.js. */
export async function handleAuditRoutes({ request, env, method, seg, user }) {
  if (seg[1] !== 'audit-trail') return null;
  if (user?.role !== 'admin') {
    return Response.json({ error: 'سجل التدقيق متاح لمدير المكتب فقط' }, { status: 403 });
  }
  if (method !== 'GET') {
    return Response.json({ error: 'طريقة الطلب غير مدعومة' }, { status: 405 });
  }

  const url = new URL(request.url);
  const params = url.searchParams;
  const pageSize = Math.min(100, Math.max(10, Math.floor(num(params.get('page_size')) || 25)));
  let page = Math.max(1, Math.floor(num(params.get('page')) || 1));
  const actor = text(params.get('user'), 100);
  const entity = text(params.get('entity'), 30);
  const action = text(params.get('action'), 30);
  const q = text(params.get('q'), 120);
  const from = dateFilter(params.get('from'));
  const to = dateFilter(params.get('to'));
  if (from && to && from > to) {
    return Response.json({ error: 'تاريخ البداية بعد تاريخ النهاية' }, { status: 400 });
  }

  const where = [];
  const bindings = [];
  if (from) {
    where.push('substr(e.at, 1, 10) >= ?');
    bindings.push(from);
  }
  if (to) {
    where.push('substr(e.at, 1, 10) <= ?');
    bindings.push(to);
  }
  if (actor) {
    where.push('(e.actor_id = ? OR e.actor_name = ?)');
    bindings.push(actor, actor);
  }
  if (entity && ENTITY_TABLES[entity]) {
    const tables = ENTITY_TABLES[entity];
    where.push(`e.table_name IN (${tables.map(() => '?').join(',')})`);
    bindings.push(...tables);
  }
  if (action && ACTION_FILTERS[action]) {
    where.push(`(${ACTION_FILTERS[action]})`);
  }
  if (q) {
    where.push('(e.actor_name LIKE ? OR e.action LIKE ? OR e.record_id LIKE ? OR e.table_name LIKE ?)');
    const like = `%${q}%`;
    bindings.push(like, like, like, like);
  }

  const base = `
    SELECT a.id AS id, a.at AS at, a.table_name AS table_name, a.record_id AS record_id,
           a.action AS action, a.actor_id AS actor_id, a.actor_name AS actor_name,
           a.actor_role AS actor_role, a.before_json AS before_json, a.after_json AS after_json,
           a.ip AS ip, 'audit' AS source
      FROM audit_trail a
    UNION ALL
    SELECT 'login:' || l.id AS id, l.at AS at, 'users' AS table_name, l.username AS record_id,
           'login_failed' AS action, NULL AS actor_id, l.username AS actor_name,
           NULL AS actor_role, NULL AS before_json, NULL AS after_json,
           l.ip AS ip, 'login' AS source
      FROM login_failures l`;
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM (${base}) e ${whereSql}`)
    .bind(...bindings)
    .first();
  const total = num(totalRow?.n);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (page > pages) page = pages;
  const offset = (page - 1) * pageSize;

  const rows = await env.DB.prepare(
    `SELECT e.*,
            COALESCE(NULLIF(e.ip, ''), (
              SELECT o.ip FROM operation_log o
               WHERE o.user_id = e.actor_id
                 AND o.ip IS NOT NULL AND o.ip <> ''
                 AND ABS(julianday(o.at) - julianday(e.at)) * 86400 <= 15
               ORDER BY ABS(julianday(o.at) - julianday(e.at)) ASC
               LIMIT 1
            ), '') AS resolved_ip
       FROM (${base}) e
       ${whereSql}
      ORDER BY datetime(e.at) DESC, e.id DESC
      LIMIT ? OFFSET ?`
  )
    .bind(...bindings, pageSize, offset)
    .all();

  const items = (rows.results || []).map((row) => {
    const type = actionOf(row.action);
    const entityKey = entityOf(row.table_name);
    return {
      id: row.id,
      at: row.at,
      actor_id: row.actor_id || null,
      user_name: row.actor_name || 'غير معروف',
      user_role: row.actor_role || (row.source === 'login' ? 'محاولة دخول' : ''),
      action: row.action,
      action_type: type,
      action_label: actionLabel(row.action, type),
      table_name: row.table_name,
      record_id: row.record_id,
      entity: entityKey,
      entity_label: ENTITY_LABELS[entityKey] || ENTITY_LABELS.other,
      link: linkFor(entityKey, row.table_name, row.record_id),
      before: parseJson(row.before_json),
      after: parseJson(row.after_json),
      ip: row.resolved_ip || row.ip || '—',
      source: row.source,
    };
  });

  const users = [];
  const seen = new Set();
  for (const row of [
    ...(
      await env.DB.prepare(
        `SELECT actor_id AS id, actor_name AS name, actor_role AS role
           FROM audit_trail
          WHERE actor_name IS NOT NULL AND actor_name <> ''
          GROUP BY actor_id, actor_name, actor_role`
      ).all()
    ).results || [],
    ...(
      await env.DB.prepare('SELECT DISTINCT username AS name FROM login_failures ORDER BY username').all()
    ).results || [],
  ]) {
    const name = text(row.name, 120);
    const id = row.id || name;
    if (!name || seen.has(`${id}|${name}`)) continue;
    seen.add(`${id}|${name}`);
    users.push({ id, name, role: row.role || '' });
  }
  users.sort((a, b) => a.name.localeCompare(b.name, 'ar'));

  return Response.json({
    items,
    total,
    page,
    page_size: pageSize,
    pages,
    users: users.slice(0, 300),
    entities: Object.entries(ENTITY_LABELS)
      .filter(([key]) => key !== 'other')
      .map(([value, label]) => ({ value, label })),
    actions: Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label })),
    filters: {
      user: actor || null,
      entity: entity || null,
      action: action || null,
      q: q || null,
      from: text(params.get('from'), 10) || null,
      to: text(params.get('to'), 10) || null,
    },
  });
}
