/**
 * بوابة الوصول الآمن عن بُعد — نفق HTTPS مؤقت للجوال.
 *
 * يدعم طريقتين على جهاز المكتب:
 *  1) Cloudflare Quick Tunnel عبر `cloudflared` → رابط https://….trycloudflare.com
 *     عشوائي ومؤقت، مشفّر end-to-end، ويُغلق بإيقاف النفق.
 *  2) Tailscale عبر `tailscale` → عنوان الـtailnet (MagicDNS/HTTPS عند تفعيل
 *     `tailscale serve`) للوصول من أجهزة المكتب المشروع فقط.
 *
 * كل المسارات هنا للمدير فقط، وتتحقق من نفس الأصل (CSRF)، وتُسجَّل في audit_trail.
 * لا يُشغَّل أي نفق تلقائيًا: التشغيل فعل صريح من شاشة الإعدادات.
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { currentUser } from '../worker/index.js';

const ALLOWED_MODES = new Set(['cloudflared', 'tailscale']);
const TUNNEL_URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

let active = null; // { mode, url, pid, startedAt, note, serveStarted }
let starting = false;

function uuid() {
  return crypto.randomUUID();
}

function sameOrigin(c) {
  const origin = c.req.header('Origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(c.req.url).host;
  } catch {
    return false;
  }
}

async function requireAdmin(c, env) {
  const user = await currentUser(c.req.raw, env).catch(() => null);
  if (!user) return { response: c.json({ error: 'غير مصرح' }, 401) };
  if (user.role !== 'admin') return { response: c.json({ error: 'للمدير فقط' }, 403) };
  if (!sameOrigin(c)) return { response: c.json({ error: 'طلب غير مسموح' }, 403) };
  return { user };
}

function binaryInfo(name) {
  const probe = spawnSync(name, ['--version'], { timeout: 4000, encoding: 'utf8' });
  if (probe.error || probe.status !== 0) return { installed: false, version: null, error: null };
  const version = String(probe.stdout || probe.stderr || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)[0];
  return { installed: true, version: version ? version.slice(0, 120) : 'مثبّت', error: null };
}

function tailscaleInfo() {
  const ipProbe = spawnSync('tailscale', ['ip', '-4'], { timeout: 5000, encoding: 'utf8' });
  const ips = ipProbe.status === 0 ? String(ipProbe.stdout || '').split('\n').map((s) => s.trim()).filter(Boolean) : [];
  let dnsName = null;
  let online = false;
  try {
    const status = spawnSync('tailscale', ['status', '--json'], { timeout: 6000, encoding: 'utf8' });
    if (status.status === 0) {
      const parsed = JSON.parse(status.stdout || '{}');
      dnsName = (parsed?.Self?.DNSName || '').replace(/\.$/, '') || null;
      online = Boolean(parsed?.Self?.Online);
    }
  } catch {
    /* الحالة اختيارية */
  }
  return { installed: binaryInfo('tailscale').installed, ip: ips[0] || null, dns_name: dnsName, online };
}

function tailscaleServeStatus() {
  try {
    const res = spawnSync('tailscale', ['serve', 'status', '--json'], { timeout: 6000, encoding: 'utf8' });
    if (res.status !== 0) return null;
    return JSON.parse(res.stdout || '{}');
  } catch {
    return null;
  }
}

/** يبدأ cloudflared quick tunnel وينتظر ظهور الرابط الخارجي */
function startCloudflared(port) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGTERM');
      } catch {
        /* ignore */
      }
      reject(new Error('انتهت مهلة انتظار رابط النفق — تحقق من اتصال الإنترنت على جهاز المكتب أو جرّب Tailscale'));
    }, 30000);

    const onData = (chunk) => {
      output += String(chunk);
      if (output.length > 20000) output = output.slice(-20000);
      const match = output.match(TUNNEL_URL_RE);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, url: match[0] });
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`تعذّر تشغيل cloudflared: ${e.code === 'ENOENT' ? 'الأداة غير مثبتة على جهاز المكتب' : e.message}`));
    });
    child.on('exit', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const tail = output.split('\n').slice(-3).join(' ').slice(0, 300);
      reject(new Error(`توقف cloudflared قبل ظهور الرابط (رمز ${code}). ${tail}`));
    });
  });
}

function stopChild() {
  if (!active) return;
  if (active.mode === 'cloudflared' && active.pid) {
    try {
      process.kill(active.pid, 'SIGTERM');
    } catch {
      /* العملية متوقفة أصلًا */
    }
  }
  if (active.mode === 'tailscale' && active.serveStarted) {
    try {
      spawnSync('tailscale', ['serve', '--https=443', 'off'], { timeout: 8000 });
    } catch {
      /* تعذّر الإيقاف — يبقى التنبيه للمدير */
    }
  }
  active = null;
}

async function statusPayload(qr = true) {
  const info = {
    available: {
      cloudflared: binaryInfo('cloudflared'),
      tailscale: tailscaleInfo(),
    },
    running: active
      ? {
          mode: active.mode,
          url: active.url,
          mobile_url: `${active.url}/mobile`,
          started_at: active.startedAt,
          pid: active.pid,
          note: active.note,
        }
      : null,
    starting,
    qr: null,
    server_time: new Date().toISOString(),
  };
  if (qr && active?.url) {
    try {
      info.qr = await QRCode.toDataURL(`${active.url}/mobile`, {
        width: 320,
        margin: 1,
        color: { dark: '#0f3b33', light: '#ffffff' },
      });
    } catch {
      info.qr = null;
    }
  }
  return info;
}

async function logAudit(db, user, action, payload) {
  try {
    await db
      .prepare(
        'INSERT INTO audit_trail (id, table_name, record_id, action, actor_id, actor_name, actor_role, before_json, after_json, at) VALUES (?,?,?,?,?,?,?,?,?,?)'
      )
      .bind(
        uuid(),
        'remote_access',
        payload.mode || 'tunnel',
        action,
        user?.id || null,
        user?.name || null,
        user?.role || null,
        null,
        JSON.stringify(payload).slice(0, 4000),
        new Date().toISOString()
      )
      .run();
  } catch (e) {
    console.error('remote access audit failed', e && e.message ? e.message : e);
  }
}

export function registerRemoteAccessRoutes(app, { db, env, port, serverInfo = null }) {
  app.get('/api/admin/remote-access', async (c) => {
    const { user, response } = await requireAdmin(c, env);
    if (response) return response;
    return c.json({ ...(await statusPayload()), server: serverInfo || { port } });
  });

  app.post('/api/admin/remote-access/start', async (c) => {
    const { user, response } = await requireAdmin(c, env);
    if (response) return response;
    if (active) return c.json({ error: 'يوجد نفق يعمل بالفعل — أوقفه قبل تشغيل نفق جديد', running: active }, 409);
    if (starting) return c.json({ error: 'جارٍ تشغيل النفق…' }, 409);

    const body = await c.req.json().catch(() => ({}));
    const mode = String(body.mode || 'cloudflared');
    if (!ALLOWED_MODES.has(mode)) return c.json({ error: 'وضع نفق غير معروف' }, 400);

    starting = true;
    try {
      if (mode === 'cloudflared') {
        const info = binaryInfo('cloudflared');
        if (!info.installed) {
          return c.json(
            {
              error:
                'cloudflared غير مثبّت على جهاز المكتب. ثبّته من مطوّر Cloudflare ثم أعد المحاولة.',
              install: {
                windows: 'winget install --id Cloudflare.cloudflared',
                macos: 'brew install cloudflared',
                linux: 'curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o /usr/local/bin/cloudflared && chmod +x /usr/local/bin/cloudflared',
              },
            },
            409
          );
        }
        const { child, url } = await startCloudflared(port);
        active = {
          mode,
          url,
          pid: child.pid || null,
          startedAt: new Date().toISOString(),
          note: 'نفق سريع مؤقت من Cloudflare — الرابط يتغيّر كل مرة ويُغلق عند الإيقاف.',
          child,
        };
        child.on('exit', () => {
          if (active && active.pid === child.pid) active = null;
        });
      } else {
        const ts = tailscaleInfo();
        if (!ts.installed) {
          return c.json(
            {
              error: 'Tailscale غير مثبّت على جهاز المكتب. ثبّته وسجّل الدخول ثم أعد المحاولة.',
              install: { windows: 'winget install --id Tailscale.Tailscale', macos: 'brew install tailscale', linux: 'curl -fsSL https://tailscale.com/install.sh | sh' },
            },
            409
          );
        }
        if (!ts.ip) {
          return c.json({ error: 'Tailscale مثبّت لكن الجهاز غير متصل بالشبكة — نفّذ tailscale up أولًا' }, 409);
        }
        let url = `http://${ts.ip}:${port}`;
        let serveStarted = false;
        let note = 'عنوان Tailscale مباشر — مشفّر داخل شبكة Tailscale الخاصة بالمكتب (WireGuard)، وليس HTTPS عامًا.';
        if (ts.dns_name) {
          const serve = spawnSync('tailscale', ['serve', '--bg', '--https=443', `http://127.0.0.1:${port}`], {
            timeout: 15000,
            encoding: 'utf8',
          });
          if (serve.status === 0) {
            serveStarted = true;
            url = `https://${ts.dns_name}`;
            note = 'HTTPS عبر Tailscale Serve — الوصول مقصور على أعضاء الـtailnet المسجّلين.';
          } else {
            note += ' تعذّر تفعيل HTTPS عبر Tailscale Serve — راجع سجل Tailscale على جهاز المكتب.';
          }
        }
        active = {
          mode,
          url,
          pid: null,
          startedAt: new Date().toISOString(),
          note,
          serveStarted,
        };
      }

      await logAudit(db, user, 'start', { mode, url: active?.url || null });
      return c.json({ ok: true, ...(await statusPayload()) });
    } catch (e) {
      return c.json({ error: e.message || 'تعذّر تشغيل النفق' }, 500);
    } finally {
      starting = false;
    }
  });

  app.post('/api/admin/remote-access/stop', async (c) => {
    const { user, response } = await requireAdmin(c, env);
    if (response) return response;
    const previous = active ? { mode: active.mode, url: active.url } : null;
    stopChild();
    await logAudit(db, user, 'stop', previous || { mode: 'tunnel' });
    return c.json({ ok: true, ...(await statusPayload()) });
  });
}

export function stopRemoteAccess() {
  stopChild();
}
