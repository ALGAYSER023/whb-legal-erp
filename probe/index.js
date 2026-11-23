/**
 * كاشف المخطط — قراءة فقط (Read-Only Schema Probe)
 * -------------------------------------------------
 * يُنشر مؤقتًا على بيئة production ليقرأ أسماء الجداول والأعمدة من D1 الحقيقية.
 * لا ينفّذ أي INSERT / UPDATE / DELETE / DDL مطلقًا — استعلامات SELECT وPRAGMA فقط.
 * كل المسارات الأخرى تُعيد صفحة صيانة، ثم يُستبدل هذا الملف بالنسخة الحقيقية.
 */

/* مفتاح الكاشف سِرّ يُمرَّر عبر متغيّر البيئة PROBE_KEY ولا يُخزَّن في الشيفرة.
   عند غيابه يُعطَّل الكاشف بالكامل (fail-closed) فلا يُكشف المخطط أبدًا. */
function probeKey(env) {
  return env && typeof env.PROBE_KEY === 'string' ? env.PROBE_KEY : '';
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data, null, 1), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
    },
  });

const MAINTENANCE = `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>مكتب المحامي وهيب عبده علي الجمالي — تحديث النظام</title>
<style>
  :root{color-scheme:light}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
       font-family:"Segoe UI",Tahoma,system-ui,sans-serif;background:#0f2a24;color:#f6f1e7;padding:24px}
  .card{max-width:560px;background:#14332c;border:1px solid #2c5b4d;border-radius:18px;padding:32px;
        box-shadow:0 24px 60px rgba(0,0,0,.35)}
  h1{margin:0 0 12px;font-size:1.5rem;color:#e8c87a}
  p{margin:0 0 12px;line-height:1.9}
  .dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#e8c87a;margin-inline-end:8px;
       animation:p 1.4s ease-in-out infinite}
  @keyframes p{0%,100%{opacity:.25}50%{opacity:1}}
  small{color:#9fc0b4}
</style></head><body>
<div class="card">
  <h1><span class="dot"></span>النظام قيد التحديث</h1>
  <p>يجري الآن ترقية نظام إدارة المكتب. البيانات محفوظة بالكامل ولم يُمَسّ منها شيء.</p>
  <p>يرجى إعادة فتح الصفحة بعد دقائق قليلة.</p>
  <small>مكتب المحامي وهيب عبده علي الجمالي</small>
</div></body></html>`;

/* ---------------------------------------------------------------- */
/* تجميع بصمة دوال التجزئة دون كشف أي قيمة سرية                     */
/* ---------------------------------------------------------------- */
function fingerprintColumn(column, values) {
  const out = { column, samples: 0, shapes: [] };
  for (const v of values) {
    if (v === null || v === undefined) continue;
    out.samples++;
    if (typeof v !== 'string') {
      out.shapes.push({ kind: typeof v, len: String(v).length });
      continue;
    }
    shapes: {
      const len = v.length;
      let scheme = null;
      if (/^\$2[aby]\$/.test(v)) scheme = 'bcrypt';
      else if (/^argon2/i.test(v)) scheme = 'argon2';
      else if (/^scrypt/i.test(v)) scheme = 'scrypt';
      else if (/^pbkdf2/i.test(v)) scheme = 'pbkdf2-named';
      else if (/^sha256\$|^sha1\$/i.test(v)) scheme = 'sha-named';

      // تقسيم آمن: نحتفظ فقط بأطوال المقاطع والقيم الرقمية (عدد التكرارات) دون أي قيمة أخرى
      const parts = v.split(/[$$:]/);
      const segments = parts.map((p) => {
        if (/^\d+$/.test(p)) return { len: p.length, numeric: Number(p) };
        if (/^[a-z0-9_-]{2,24}$/i.test(p) && /[a-z]/i.test(p) && !/^[0-9a-f]+$/i.test(p))
          return { len: p.length, label: p.toLowerCase() };
        return { len: p.length };
      });

      const alphabet = /^[0-9a-f]+$/i.test(v)
        ? 'hex'
        : /^[A-Za-z0-9+/=_-]+$/.test(v)
        ? 'base64ish'
        : 'other';

      out.shapes.push({ len, scheme, alphabet, segments, parts: parts.length });
    }
  }
  return out;
}

async function dumpSchema(env) {
  if (!env.DB) return { error: 'DB binding missing' };
  const result = {
    at: new Date().toISOString(),
    mode: 'read-only',
    d1: null,
    master: [],
    tables: {},
    fingerprints: {},
    distinct: {},
    errors: [],
  };

  try {
    result.userVersion = (await env.DB.prepare('PRAGMA user_version').first()) || null;
  } catch (e) {
    result.errors.push('user_version: ' + (e.message || e));
  }

  const master = await env.DB.prepare(
    "SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name"
  ).all();
  result.master = master.results || [];

  const tables = result.master.filter((r) => r.type === 'table' && !/^sqlite_/.test(r.name));

  for (const t of tables) {
    const entry = { columns: [], count: null, indexes: [] };
    try {
      const info = await env.DB.prepare(`PRAGMA table_info("${t.name}")`).all();
      entry.columns = info.results || [];
    } catch (e) {
      result.errors.push(`table_info ${t.name}: ${e.message || e}`);
    }
    try {
      const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM "${t.name}"`).first();
      entry.count = c ? c.n : null;
    } catch (e) {
      result.errors.push(`count ${t.name}: ${e.message || e}`);
    }
    try {
      const idx = await env.DB.prepare(`PRAGMA index_list("${t.name}")`).all();
      entry.indexes = (idx.results || []).map((i) => ({ name: i.name, unique: i.unique, origin: i.origin }));
    } catch (e) {
      /* ignore */
    }
    result.tables[t.name] = entry;
  }

  /* بصمة أعمدة التجزئة/الأسرار + القيم المنخفضة التكرار لضبط القوائم */
  const SECRET_RE = /(pass|pwd|hash|salt|secret|token)/i;
  const ENUM_RE = /(role|status|type|kind|direction|stage|priority|category|state|gender|currency|active|can_)/i;

  for (const t of Object.keys(result.tables)) {
    const cols = (result.tables[t].columns || []).map((c) => c.name);
    const secretCols = cols.filter((c) => SECRET_RE.test(c));
    const enumCols = cols.filter((c) => ENUM_RE.test(c) && !SECRET_RE.test(c));

    if (secretCols.length) {
      try {
        const rows = await env.DB.prepare(
          `SELECT ${secretCols.map((c) => `"${c}"`).join(', ')} FROM "${t}" LIMIT 12`
        ).all();
        result.fingerprints[t] = secretCols.map((c) =>
          fingerprintColumn(c, (rows.results || []).map((r) => r[c]))
        );
      } catch (e) {
        result.errors.push(`fingerprint ${t}: ${e.message || e}`);
      }
    }

    for (const c of enumCols) {
      try {
        const rows = await env.DB.prepare(
          `SELECT "${c}" AS v, COUNT(*) AS n FROM "${t}" WHERE "${c}" IS NOT NULL GROUP BY 1 ORDER BY n DESC LIMIT 24`
        ).all();
        result.distinct[`${t}.${c}`] = rows.results || [];
      } catch (e) {
        /* ignore */
      }
    }
  }

  /* تفاصيل إضافية لازمة للمطابقة (أسماء إعدادات، صلاحيات، عيّنات) */
  const pick = async (sql) => {
    try {
      return (await env.DB.prepare(sql).all()).results || [];
    } catch (e) {
      result.errors.push(sql.slice(0, 70) + ': ' + (e.message || e));
      return null;
    }
  };

  result.users = await pick(
    'SELECT id, name, username, role, active, email, permissions, created_at FROM users ORDER BY created_at'
  );
  result.migrations = await pick('SELECT * FROM schema_migrations ORDER BY applied_at');

  const SETTING_SECRET = /(token|secret|pass|credential|refresh|api_?key|private)/i;
  const settings = await pick(
    'SELECT setting_key, setting_value, updated_by, updated_at FROM office_settings ORDER BY setting_key'
  );
  result.settings = (settings || []).map((r) => {
    const raw = String(r.setting_value ?? '');
    const redacted = SETTING_SECRET.test(r.setting_key);
    return {
      key: r.setting_key,
      redacted,
      len: raw.length,
      value: redacted ? null : raw.slice(0, 200),
      updated_at: r.updated_at,
    };
  });

  result.sample_clients = await pick('SELECT * FROM clients LIMIT 2');
  result.sample_estates = await pick('SELECT * FROM estate_cases LIMIT 1');
  result.sample_heirs = await pick('SELECT * FROM estate_heirs ORDER BY sort_order LIMIT 6');
  result.sample_library = await pick(
    "SELECT id, kind, reference, law, substr(text,1,180) AS text_head, year, weight, source_key, source_type, degree FROM legal_sources LIMIT 4"
  );

  return result;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    const key = probeKey(env);
    const isProbe =
      Boolean(key) &&
      (path === '/api/__schema' || path === '/__schema') &&
      (url.searchParams.get('k') === key || request.headers.get('x-probe-key') === key);

    if (isProbe) {
      try {
        const data = await dumpSchema(env);
        return json(data);
      } catch (e) {
        return json({ error: String((e && e.message) || e) }, 500);
      }
    }

    if (path === '/api/health') return json({ ok: true, probe: true, at: new Date().toISOString() });

    if (path.startsWith('/api/')) return json({ error: 'النظام قيد التحديث', maintenance: true }, 503);

    return new Response(MAINTENANCE, {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '120',
        'X-Robots-Tag': 'noindex',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};
