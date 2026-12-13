/**
 * وسيط المزامنة السحابي (Cloud Sync Hub) — Cloudflare Worker + D1.
 *
 * يستقبل مغلّفات مشفّرة (AES-256-GCM) من أجهزة المكتب ويعيدها للأجهزة
 * الأخرى. لا يرى الوسيط أي بيانات صريحة: لا مفتاح تشفير ولا محتوى.
 *
 * النشر:
 *   npx wrangler d1 create whb-sync
 *   npx wrangler secret put HUB_ADMIN_SECRET   (سر إنشاء المكاتب مرة واحدة)
 *   npx wrangler deploy
 *
 * إنشاء مكتب والحصول على رمزه (مرة واحدة لكل مكتب):
 *   curl -X POST https://<hub>/v1/offices \
 *     -H "x-admin-secret: <HUB_ADMIN_SECRET>" \
 *     -H "content-type: application/json" \
 *     -d '{"name":"مكتب المحاماة"}'
 */

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const MAX_BODY = 26 * 1024 * 1024;
const MAX_PULL = 40;

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });

function cors(env, request) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '*')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const allowOrigin = allowed.includes('*') ? '*' : allowed.includes(origin) ? origin : '';
  if (!allowOrigin) return {};
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bearer(request) {
  const header = request.headers.get('Authorization') || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

async function ensureSchema(env) {
  await env.DB.batch([
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS offices (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS envelopes (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, office_id TEXT NOT NULL, device TEXT NOT NULL,
        data TEXT NOT NULL, created_at TEXT NOT NULL
      )`
    ),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_envelopes_office ON envelopes(office_id, seq)'),
  ]);
}

async function officeFor(request, env) {
  const token = bearer(request);
  if (!token || token.length < 20) return null;
  const hash = await sha256(token);
  return env.DB.prepare('SELECT id, name FROM offices WHERE token_hash = ?').bind(hash).first();
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const headers = cors(env, request);
    const url = new URL(request.url);
    const reply = (data, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (url.pathname === '/v1/health') return reply({ ok: true, service: 'whb-sync-hub', version: 1 });

    try {
      await ensureSchema(env);

      /* إنشاء مكتب جديد — يحتاج سر الإدارة، ويعيد الرمز مرة واحدة فقط */
      if (url.pathname === '/v1/offices' && request.method === 'POST') {
        const adminSecret = String(env.HUB_ADMIN_SECRET || '');
        if (!adminSecret || request.headers.get('x-admin-secret') !== adminSecret) {
          return reply({ error: 'غير مصرح' }, 401);
        }
        const body = await request.json().catch(() => ({}));
        const name = String(body.name || '').trim().slice(0, 200);
        if (!name) return reply({ error: 'اسم المكتب مطلوب' }, 400);
        const id = crypto.randomUUID();
        const token = randomToken();
        await env.DB.prepare('INSERT INTO offices (id, name, token_hash, created_at) VALUES (?,?,?,?)')
          .bind(id, name, await sha256(token), new Date().toISOString())
          .run();
        return reply({ ok: true, office_id: id, token, name }, 201);
      }

      const office = await officeFor(request, env);
      if (!office) return reply({ error: 'رمز مزامنة غير صالح' }, 401);

      if (url.pathname === '/v1/push' && request.method === 'POST') {
        const length = Number(request.headers.get('content-length') || 0);
        if (length > MAX_BODY) return reply({ error: 'الحزمة أكبر من الحد المسموح' }, 413);
        const body = await request.json().catch(() => null);
        const device = String(body?.device || '').trim().slice(0, 80);
        const envelope = String(body?.envelope || '');
        if (!device || !envelope) return reply({ error: 'الجهاز أو الحزمة مفقودة' }, 400);
        if (envelope.length > MAX_BODY) return reply({ error: 'الحزمة أكبر من الحد المسموح' }, 413);
        const inserted = await env.DB.prepare(
          'INSERT INTO envelopes (office_id, device, data, created_at) VALUES (?,?,?,?)'
        )
          .bind(office.id, device, envelope, new Date().toISOString())
          .run();
        return reply({ ok: true, seq: Number(inserted?.meta?.last_row_id) || 0 });
      }

      if (url.pathname === '/v1/pull' && request.method === 'GET') {
        const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
        const device = String(url.searchParams.get('device') || '').slice(0, 80);
        const rows = await env.DB.prepare(
          `SELECT seq, device, data, created_at FROM envelopes
            WHERE office_id = ? AND seq > ? AND device <> ?
            ORDER BY seq ASC LIMIT ?`
        )
          .bind(office.id, since, device, MAX_PULL)
          .all();
        const latest = await env.DB.prepare('SELECT COALESCE(MAX(seq), 0) AS n FROM envelopes WHERE office_id = ?')
          .bind(office.id)
          .first();
        return reply({
          ok: true,
          envelopes: (rows.results || []).map((row) => ({
            seq: Number(row.seq),
            device: row.device,
            envelope: row.data,
            created_at: row.created_at,
          })),
          latest: Number(latest?.n) || 0,
        });
      }

      return reply({ error: 'مسار غير معروف' }, 404);
    } catch (error) {
      return reply({ error: String(error?.message || error).slice(0, 300) }, 500);
    }
  },
};
