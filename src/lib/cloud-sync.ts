/**
 * مزامنة الجوال مع الوسيط السحابي — تعمل في الخلفية عند توفر الإنترنت.
 *
 * البيانات تُحفظ أولًا في محرّك الجهاز (SQLite داخل التطبيق)، ثم يرفع المحرّك
 * التغييرات مشفّرة إلى وسيط المكتب. عند عودة الشبكة أو فتح التطبيق يُزامن
 * تلقائيًا، فلا حاجة للاتصال بشبكة المكتب.
 */
import { Preferences } from '@capacitor/preferences';
import { secureGet, secureSet } from './secure-storage';
import { loadLocalEngine, localEngineEnabled } from './local-engine/boot';
import { createCloudSyncEngine } from '../../shared/cloud-sync-engine.js';

const HUB_KEY = 'whb.cloud.hub';
const OFFICE_KEY = 'whb.cloud.office';
const DEVICE_KEY = 'whb.cloud.device';
const TOKEN_KEY = 'whb.cloud.token';
const PASS_KEY = 'whb.cloud.passphrase';
const ENABLED_KEY = 'whb.cloud.enabled';

export const CLOUD_SYNC_EVENT = 'whb:cloud-sync';

export type CloudSyncConfig = {
  enabled: boolean;
  hubUrl: string;
  officeId: string;
  token: string;
  passphrase: string;
};

export type CloudSyncState = {
  configured: boolean;
  phase: string;
  at: string;
  error: string;
  pushed: number;
  applied: number;
  files: number;
  pending: number;
};

let state: CloudSyncState = {
  configured: false,
  phase: 'idle',
  at: '',
  error: '',
  pushed: 0,
  applied: 0,
  files: 0,
  pending: 0,
};

let engine: any = null;
let timer: any = null;
let starting = false;

const emit = () => {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CLOUD_SYNC_EVENT, { detail: { ...state } }));
  }
};

async function readPref(key: string): Promise<string> {
  try {
    return (await Preferences.get({ key })).value || '';
  } catch {
    try {
      return localStorage.getItem(key) || '';
    } catch {
      return '';
    }
  }
}

async function writePref(key: string, value: string): Promise<void> {
  try {
    if (value) await Preferences.set({ key, value });
    else await Preferences.remove({ key });
  } catch {
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    } catch {
      /* تخزين محجوب */
    }
  }
}

async function deviceId(): Promise<string> {
  let id = await readPref(DEVICE_KEY);
  if (!id) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    id = `phone-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
    await writePref(DEVICE_KEY, id);
  }
  return id;
}

export async function readCloudSyncConfig(): Promise<CloudSyncConfig> {
  const [hubUrl, officeId, token, passphrase, enabled] = await Promise.all([
    readPref(HUB_KEY),
    readPref(OFFICE_KEY),
    secureGet(TOKEN_KEY).then((value) => value || ''),
    secureGet(PASS_KEY).then((value) => value || ''),
    readPref(ENABLED_KEY),
  ]);
  return {
    enabled: enabled === '1',
    hubUrl,
    officeId,
    token,
    passphrase,
  };
}

export async function saveCloudSyncConfig(patch: Partial<CloudSyncConfig>): Promise<CloudSyncConfig> {
  if ('hubUrl' in patch) await writePref(HUB_KEY, String(patch.hubUrl || '').trim().replace(/\/+$/, ''));
  if ('officeId' in patch) await writePref(OFFICE_KEY, String(patch.officeId || '').trim().toLowerCase());
  if ('token' in patch && String(patch.token || '').trim()) await secureSet(TOKEN_KEY, String(patch.token).trim());
  if ('passphrase' in patch && String(patch.passphrase || '')) await secureSet(PASS_KEY, String(patch.passphrase));
  if ('enabled' in patch) await writePref(ENABLED_KEY, patch.enabled ? '1' : '0');
  const next = await readCloudSyncConfig();
  if (next.enabled) await startCloudSync(true);
  else stopCloudSync();
  emit();
  return next;
}

export function cloudSyncState(): CloudSyncState {
  return { ...state };
}

export function stopCloudSync() {
  if (timer) clearInterval(timer);
  timer = null;
  engine = null;
  state = { ...state, phase: 'idle' };
  emit();
}

export async function syncCloudNow(): Promise<any> {
  if (!engine) {
    await startCloudSync(true);
    if (!engine) return { ok: false, error: 'المزامنة غير مهيأة على هذا الجهاز' };
  }
  const result = await engine.syncNow();
  state = {
    ...state,
    phase: result.ok ? 'idle' : 'error',
    at: new Date().toISOString(),
    error: result.ok ? '' : String(result.error || ''),
    pushed: Number(result.pushed) || 0,
    applied: Number(result.applied) || 0,
    files: Number(result.files) || 0,
    pending: await engine.pending().catch(() => 0),
  };
  emit();
  return result;
}

/** يبدأ المزامنة إن كانت مهيأة — آمن للاستدعاء أكثر من مرة */
export async function startCloudSync(force = false): Promise<void> {
  if (starting) return;
  if (!localEngineEnabled()) return;
  const config = await readCloudSyncConfig();
  state = { ...state, configured: Boolean(config.enabled) };
  if (!config.enabled || !config.hubUrl || !config.officeId || !config.token || config.passphrase.length < 10) {
    emit();
    return;
  }
  if (engine && !force) return;
  starting = true;
  try {
    const local = await loadLocalEngine();
    engine = createCloudSyncEngine({
      db: local.DB,
      files: local.FILES,
      config: {
        ...config,
        deviceId: await deviceId(),
      },
      onStatus: ((event: any) => {
        if (event?.phase) state = { ...state, phase: event.phase, error: event.error || state.error };
      }) as any,
    });
    await engine.ensureSchema();
    state = { ...state, configured: true, phase: 'idle', error: '' };
    const run = () => void syncCloudNow().catch(() => undefined);
    run();
    if (timer) clearInterval(timer);
    timer = setInterval(run, 45000);
    if (typeof window !== 'undefined') {
      window.addEventListener('online', run);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') run();
      });
    }
  } catch (error: any) {
    state = { ...state, phase: 'error', error: String(error?.message || error).slice(0, 300) };
  } finally {
    starting = false;
    emit();
  }
}
