/**
 * مزامنة اللابتوب مع الوسيط السحابي — تعمل في الخلفية دون تعطيل الواجهة.
 *
 * الإعداد في data/keys/cloud-sync.json (صلاحية 0600، خارج النسخ الاحتياطية).
 * كل تغيير في قاعدة المكتب يُسجَّل في طابور ويُرفع مشفّرًا، وما يصل من الجوال
 * يُطبَّق فورًا على قاعدة المكتب. لا يمر أي نص صريح عبر الوسيط.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createCloudSyncEngine } from '../shared/cloud-sync-engine.js';
import { getHardwareId } from './hardware-id.js';

const CONFIG_FILE = 'cloud-sync.json';
const INTERVAL_MS = 60 * 1000;

let state = {
  engine: null,
  config: null,
  timer: null,
  status: { phase: 'idle', at: '', error: '', pushed: 0, applied: 0, files: 0, pending: 0 },
};

function configPath(keysDir) {
  return path.join(keysDir, CONFIG_FILE);
}

export function readCloudSyncConfig(keysDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(keysDir), 'utf8'));
    return {
      enabled: Boolean(raw.enabled),
      hubUrl: String(raw.hubUrl || '').trim(),
      officeId: String(raw.officeId || '').trim().toLowerCase(),
      token: String(raw.token || '').trim(),
      passphrase: String(raw.passphrase || ''),
    };
  } catch {
    return { enabled: false, hubUrl: '', officeId: '', token: '', passphrase: '' };
  }
}

function writeConfig(keysDir, config) {
  const file = configPath(keysDir);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** حالة آمنة للواجهة: كلمة السر ورمز الوسيط لا يُعادان */
export function cloudSyncStatus() {
  return {
    ...state.status,
    configured: Boolean(state.config?.enabled),
    hub_url: state.config?.hubUrl || '',
    office_id: state.config?.officeId || '',
    token_set: Boolean(state.config?.token),
    passphrase_set: Boolean(state.config?.passphrase),
  };
}

function stopTimer() {
  if (state.timer) clearInterval(state.timer);
  state.timer = null;
}

export function stopCloudSync() {
  stopTimer();
  state.engine = null;
}

async function tick() {
  const engine = state.engine;
  if (!engine) return;
  const result = await engine.syncNow();
  state.status = {
    phase: result.ok ? 'idle' : result.reason === 'not-configured' ? 'idle' : 'error',
    at: new Date().toISOString(),
    error: result.ok ? '' : String(result.error || ''),
    pushed: Number(result.pushed) || 0,
    applied: Number(result.applied) || 0,
    files: Number(result.files) || 0,
    pending: await engine.pending().catch(() => 0),
  };
}

export async function startCloudSync({ db, bucket, keysDir }) {
  stopTimer();
  const config = readCloudSyncConfig(keysDir);
  state.config = config;
  if (!config.enabled || !config.hubUrl || !config.officeId || !config.token || !config.passphrase) {
    state.engine = null;
    state.status = { phase: 'idle', at: '', error: '', pushed: 0, applied: 0, files: 0, pending: 0 };
    return cloudSyncStatus();
  }
  const engine = createCloudSyncEngine({
    db,
    files: bucket,
    config: {
      ...config,
      deviceId: `laptop-${getHardwareId({ dataDir: path.dirname(keysDir) }).id}`,
    },
    onStatus: (event) => {
      if (event.phase === 'error' || event.phase === 'skip') {
        state.status = { ...state.status, phase: event.phase, error: event.error || '' };
      }
    },
  });
  state.engine = engine;
  try {
    await engine.ensureSchema();
    state.status = { ...state.status, phase: 'idle', error: '' };
  } catch (error) {
    state.status = { ...state.status, phase: 'error', error: String(error?.message || error).slice(0, 300) };
  }
  void tick();
  state.timer = setInterval(() => void tick(), INTERVAL_MS);
  state.timer.unref?.();
  return cloudSyncStatus();
}

/** حفظ الإعدادات ثم إعادة تشغيل المزامنة فورًا */
export async function saveCloudSyncConfig({ db, bucket, keysDir, patch }) {
  const current = readCloudSyncConfig(keysDir);
  const next = {
    enabled: 'enabled' in patch ? Boolean(patch.enabled) : current.enabled,
    hubUrl: 'hub_url' in patch ? String(patch.hub_url || '').trim().replace(/\/+$/, '') : current.hubUrl,
    officeId: 'office_id' in patch ? String(patch.office_id || '').trim().toLowerCase() : current.officeId,
    token: 'token' in patch && String(patch.token || '').trim() ? String(patch.token).trim() : current.token,
    passphrase:
      'passphrase' in patch && String(patch.passphrase || '')
        ? String(patch.passphrase)
        : current.passphrase,
  };
  if (next.enabled) {
    if (!/^https:\/\/|^http:\/\/localhost/i.test(next.hubUrl)) {
      throw new Error('عنوان الوسيط يجب أن يبدأ بـ https://');
    }
    if (!next.officeId) throw new Error('معرّف المكتب مطلوب');
    if (!next.token) throw new Error('رمز المزامنة مطلوب');
    if (next.passphrase.length < 10) throw new Error('كلمة سر المزامنة يجب أن تكون 10 أحرف على الأقل');
  }
  writeConfig(keysDir, next);
  return startCloudSync({ db, bucket, keysDir });
}

export function registerCloudSyncRoutes(app, { db, bucket, keysDir, requireAdmin }) {
  app.get('/api/admin/cloud-sync', async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    return c.json(cloudSyncStatus());
  });

  app.patch('/api/admin/cloud-sync', async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => ({}));
    try {
      const status = await saveCloudSyncConfig({ db, bucket, keysDir, patch: body || {} });
      return c.json({ ok: true, ...status });
    } catch (error) {
      return c.json({ error: String(error?.message || error) }, 400);
    }
  });

  app.post('/api/admin/cloud-sync/now', async (c) => {
    const denied = await requireAdmin(c);
    if (denied) return denied;
    if (!state.engine) return c.json({ error: 'المزامنة غير مهيأة — احفظ الإعدادات أولًا' }, 409);
    await tick();
    return c.json({ ok: true, ...cloudSyncStatus() });
  });
}
