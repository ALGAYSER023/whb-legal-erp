'use strict';
/**
 * Google Drive في نسخة اللابتوب (Electron).
 *
 * - عميل OAuth من نوع **Desktop app**: رمز الترخيص يعود إلى خادم loopback
 *   مؤقت على 127.0.0.1 برقم منفذ عشوائي، مع PKCE (لا client secret في المستودع).
 * - الرمز (refresh token) يُحفظ مشفّرًا بخزانة اعتماد نظام التشغيل عبر
 *   Electron safeStorage: DPAPI على Windows، Keychain على macOS، libsecret على Linux.
 * - الصلاحية drive.file وحدها: التطبيق يرى الملفات التي أنشأها فقط.
 * - الرفع resumable في طلب واحد، والملف يُرفع كما هو (ZIP مشفّر من الخادم).
 *
 * الوحدة لا تستورد electron: يُمرَّر safeStorage و openExternal من main.cjs،
 * لذلك يمكن اختبارها في Node.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const USERINFO_ENDPOINT = 'https://www.googleapis.com/oauth2/v3/userinfo';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SCOPE = `${DRIVE_SCOPE} email`;
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_NAME = 'WHB Lex';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const CALLBACK_PATH = '/oauth2/callback';
const MAX_TRANSFER_BYTES = 256 * 1024 * 1024;
const CALLBACK_PAGE =
  '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>WHB Lex</title>' +
  '<body style="font-family:system-ui;padding:40px;text-align:center">' +
  '<h2>تم ربط حساب Google Drive</h2>' +
  '<p>يمكنك إغلاق هذه الصفحة والعودة إلى تطبيق وَهْب ليكس.</p></body></html>';

function base64url(buffer) {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** زوج PKCE: verifier عشوائي و challenge = SHA-256 بصيغة base64url. */
function createPkce() {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function buildAuthUrl({ clientId, redirectUri, state, challenge }) {
  const url = new URL(AUTH_ENDPOINT);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', SCOPE);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

/** خادم loopback مؤقت يستقبل رمز الترخيص مرة واحدة. */
function loopbackServer({ timeoutMs = 180000 } = {}) {
  let resolveWait;
  let rejectWait;
  const result = new Promise((resolve, reject) => {
    resolveWait = resolve;
    rejectWait = reject;
  });
  const finish = (error, value) => {
    clearTimeout(timer);
    try {
      server.close();
    } catch {
      /* مغلق مسبقًا */
    }
    if (error) rejectWait(error);
    else resolveWait(value);
  };
  const server = http.createServer((request, response) => {
    let url;
    try {
      url = new URL(request.url, 'http://127.0.0.1');
    } catch {
      response.writeHead(400);
      response.end();
      return;
    }
    if (url.pathname !== CALLBACK_PATH) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(CALLBACK_PAGE);
    finish(null, Object.fromEntries(url.searchParams));
  });
  const timer = setTimeout(
    () => finish(new Error('انتهت مهلة ربط Google — أعد المحاولة')),
    timeoutMs
  );
  if (typeof timer.unref === 'function') timer.unref();

  return new Promise((resolve, reject) => {
    server.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`تعذر فتح منفذ loopback: ${error.message}`));
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`,
        wait: result,
        close: () => finish(null, null),
      });
    });
  });
}

async function tokenRequest(fetchImpl, params) {
  const response = await fetchImpl(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(
      `رفض Google تبادل الرمز: ${data.error_description || data.error || `رمز ${response.status}`}`
    );
  }
  return data;
}

/** يفتح المتصفح، ينتظر رمز الترخيص على loopback، ثم يبادله برموز الوصول. */
async function authorize({
  clientId,
  clientSecret = '',
  openExternal,
  fetchImpl = globalThis.fetch,
  timeoutMs,
}) {
  if (!clientId) throw new Error('لم يُضبط معرّف عميل Google (Desktop) لهذه النسخة');
  const { verifier, challenge } = createPkce();
  const state = base64url(crypto.randomBytes(16));
  const loop = await loopbackServer({ timeoutMs });
  try {
    await openExternal(
      buildAuthUrl({ clientId, redirectUri: loop.redirectUri, state, challenge })
    );
    const query = await loop.wait;
    if (!query) throw new Error('انتهى ربط Google قبل وصول الرد');
    if (query.error) throw new Error(`رفض Google الطلب: ${query.error}`);
    if (query.state !== state) throw new Error('رد Google غير مطابق للطلب (state) — أعد المحاولة');
    if (!query.code) throw new Error('لم يصل رمز الترخيص من Google');
    return await tokenRequest(fetchImpl, {
      code: query.code,
      client_id: clientId,
      redirect_uri: loop.redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
    });
  } finally {
    loop.close();
  }
}

function refreshTokens({ clientId, clientSecret = '', refreshToken, fetchImpl = globalThis.fetch }) {
  return tokenRequest(fetchImpl, {
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    ...(clientSecret ? { client_secret: clientSecret } : {}),
  });
}

async function accountEmail(accessToken, fetchImpl) {
  try {
    const response = await fetchImpl(USERINFO_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) return '';
    const data = await response.json();
    return typeof data.email === 'string' ? data.email : '';
  } catch {
    return '';
  }
}

/** خزانة الرمز: لا كتابة إلا بتشفير نظام التشغيل. */
function createTokenVault({ file, safeStorage }) {
  const ensure = () => {
    const available =
      safeStorage &&
      typeof safeStorage.isEncryptionAvailable === 'function' &&
      safeStorage.isEncryptionAvailable();
    if (!available) {
      throw new Error('خزانة اعتماد النظام غير متاحة — لا يمكن حفظ رمز Drive بأمان على هذا الجهاز');
    }
  };
  return {
    available() {
      try {
        ensure();
        return true;
      } catch {
        return false;
      }
    },
    read() {
      if (!file || !fs.existsSync(file)) return null;
      ensure();
      try {
        return JSON.parse(safeStorage.decryptString(fs.readFileSync(file)));
      } catch {
        return null;
      }
    },
    write(tokens) {
      ensure();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, safeStorage.encryptString(JSON.stringify(tokens)), { mode: 0o600 });
    },
    clear() {
      try {
        if (file) fs.unlinkSync(file);
      } catch {
        /* لا ملف */
      }
    },
  };
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Buffer.isBuffer(value)) return new Uint8Array(value);
  return new Uint8Array();
}

function checkSize(length) {
  if (length > MAX_TRANSFER_BYTES) {
    throw new Error('حجم النسخة أكبر من 256 م.ب — قسّمها أو استخدم تنزيل ZIP');
  }
}

async function driveError(response) {
  const data = await response.json().catch(() => ({}));
  const error = new Error(`Drive: ${data?.error?.message || `رمز ${response.status}`}`);
  error.status = response.status;
  return error;
}

async function driveFetch(fetchImpl, url, { token, method = 'GET', body, headers = {} } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...headers },
    ...(body === undefined ? {} : { body }),
  });
  if (!response.ok) throw await driveError(response);
  return response;
}

function stampName() {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 16).replace(':', '-');
  return `whb-legal-backup-${date}-${time}.zip`;
}

/**
 * عميل Drive للعملية الرئيسية.
 * tokenFile: مسار ملف الرمز المشفّر. clientId/clientSecret: إعداد النسخة.
 */
function createDrive({
  tokenFile,
  clientId = '',
  clientSecret = '',
  safeStorage,
  openExternal,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
}) {
  const vault = createTokenVault({ file: tokenFile, safeStorage });

  async function accessToken({ force = false } = {}) {
    const stored = vault.read();
    if (!stored?.refreshToken) throw new Error('اربط حساب Google Drive أولًا');
    if (!force && stored.accessToken && Number(stored.expiresAt) > now() + 60_000) {
      return stored.accessToken;
    }
    const fresh = await refreshTokens({
      clientId,
      clientSecret,
      refreshToken: stored.refreshToken,
      fetchImpl,
    });
    const next = {
      ...stored,
      accessToken: fresh.access_token,
      expiresAt: now() + (Number(fresh.expires_in) || 3600) * 1000,
      ...(fresh.refresh_token ? { refreshToken: fresh.refresh_token } : {}),
    };
    vault.write(next);
    return next.accessToken;
  }

  async function withToken(action) {
    const token = await accessToken();
    try {
      return await action(token);
    } catch (error) {
      if (error?.status !== 401) throw error;
      return action(await accessToken({ force: true }));
    }
  }

  async function ensureFolder(token) {
    const query = `mimeType = '${FOLDER_MIME}' and name = '${FOLDER_NAME}' and trashed = false`;
    const url = `${API}/files?q=${encodeURIComponent(query)}&fields=files(id)&pageSize=1&spaces=drive`;
    const found = await (await driveFetch(fetchImpl, url, { token })).json().catch(() => ({}));
    if (found?.files?.[0]?.id) return found.files[0].id;
    const created = await (
      await driveFetch(fetchImpl, `${API}/files?fields=id`, {
        token,
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME }),
      })
    )
      .json()
      .catch(() => ({}));
    return created?.id || '';
  }

  async function uploadWith(token, { name, mimeType, bytes }) {
    const folderId = await ensureFolder(token);
    const metadata = { name };
    if (folderId) metadata.parents = [folderId];
    const init = await driveFetch(
      fetchImpl,
      `${UPLOAD_API}/files?uploadType=resumable&fields=id,name,size,createdTime`,
      {
        token,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(bytes.length),
        },
        body: JSON.stringify(metadata),
      }
    );
    const sessionUrl = init.headers.get('location');
    if (!sessionUrl) throw new Error('لم يمنح Drive رابط رفع — أعد المحاولة');
    const done = await driveFetch(fetchImpl, sessionUrl, {
      token,
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      body: bytes,
    });
    const uploaded = await done.json().catch(() => ({}));
    /* لا نعتبر الرفع ناجحًا إلا إذا أكّد Drive حجم الملف المحلي نفسه. */
    let remoteSize = Number(uploaded.size);
    const uploadedId = String(uploaded.id || '');
    /* بعض ردود Drive لا تحمل size — يُقرأ من بيانات الملف الوصفية قبل الحكم بالفشل. */
    if ((!Number.isFinite(remoteSize) || remoteSize <= 0) && uploadedId) {
      const meta = await (
        await driveFetch(fetchImpl, `${API}/files/${encodeURIComponent(uploadedId)}?fields=id,size`, { token })
      )
        .json()
        .catch(() => ({}));
      remoteSize = Number(meta?.size);
    }
    if (!Number.isFinite(remoteSize) || remoteSize <= 0) {
      throw new Error(
        `لم يُرجع Drive حجم النسخة — تعذر التأكد أن الملف كامل (المحلي ${bytes.length} بايت). ` +
          'أعد المحاولة ولا تعتمد هذه النسخة.'
      );
    }
    if (remoteSize !== bytes.length) {
      throw new Error(
        `النسخة ناقصة على Drive — الحجم على Drive ${remoteSize} بايت والمحلي ${bytes.length} بايت. ` +
          'أعد الرفع ولا تحفظ هذه النسخة كنسخة سليمة.'
      );
    }
    return {
      id: uploadedId,
      name: String(uploaded.name || name),
      size: remoteSize,
      createdTime: String(uploaded.createdTime || new Date().toISOString()),
    };
  }

  return {
    hasClient: Boolean(clientId),

    async status() {
      const available = Boolean(clientId) && vault.available();
      if (!available) {
        return {
          signedIn: false,
          available: false,
          reason: clientId
            ? 'خزانة اعتماد النظام غير متاحة على هذا الجهاز'
            : 'لم يُضبط معرّف عميل Google لهذه النسخة',
        };
      }
      const stored = vault.read();
      return {
        signedIn: Boolean(stored?.refreshToken),
        available: true,
        email: stored?.email || '',
      };
    },

    async connect() {
      const tokens = await authorize({ clientId, clientSecret, openExternal, fetchImpl });
      if (!tokens.refresh_token) {
        throw new Error('لم يمنح Google رمز تحديث — أزل صلاحية التطبيق من حسابك ثم أعد الربط');
      }
      const email = await accountEmail(tokens.access_token, fetchImpl);
      vault.write({
        refreshToken: tokens.refresh_token,
        accessToken: tokens.access_token,
        expiresAt: now() + (Number(tokens.expires_in) || 3600) * 1000,
        email,
      });
      return { signedIn: true, email };
    },

    async signOut() {
      vault.clear();
      return { ok: true };
    },

    async upload(input = {}) {
      const bytes = toBytes(input.data);
      if (!bytes.length) throw new Error('لا توجد بيانات للرفع');
      checkSize(bytes.length);
      const name = String(input.name || '').trim() || stampName();
      const mimeType = String(input.mimeType || 'application/zip');
      return withToken((token) => uploadWith(token, { name, mimeType, bytes }));
    },

    async list() {
      const query = "trashed = false and (name contains '.zip' or name contains '.whbbackup' or name contains '.whbenc')";
      const url =
        `${API}/files?q=${encodeURIComponent(query)}` +
        '&fields=files(id,name,size,createdTime,mimeType)&orderBy=createdTime desc&pageSize=50&spaces=drive';
      return withToken(async (token) => {
        const data = await (await driveFetch(fetchImpl, url, { token })).json().catch(() => ({}));
        const files = Array.isArray(data?.files) ? data.files : [];
        return {
          files: files.map((item) => ({
            id: String(item.id || ''),
            name: String(item.name || ''),
            size: Number(item.size) || 0,
            createdTime: String(item.createdTime || ''),
          })),
        };
      });
    },

    async download(input = {}) {
      const id = String(input.id || '').trim();
      if (!id) throw new Error('معرّف الملف مطلوب');
      return withToken(async (token) => {
        const meta = await (
          await driveFetch(fetchImpl, `${API}/files/${encodeURIComponent(id)}?fields=name,mimeType,size`, {
            token,
          })
        )
          .json()
          .catch(() => ({}));
        checkSize(Number(meta?.size) || 0);
        const media = await driveFetch(fetchImpl, `${API}/files/${encodeURIComponent(id)}?alt=media`, {
          token,
        });
        const buffer = Buffer.from(await media.arrayBuffer());
        checkSize(buffer.length);
        return {
          fileName: String(meta?.name || 'whb-backup.zip'),
          mimeType: String(meta?.mimeType || 'application/zip'),
          data: new Uint8Array(buffer),
        };
      });
    },
  };
}

module.exports = {
  createDrive,
  createTokenVault,
  createPkce,
  buildAuthUrl,
  loopbackServer,
  authorize,
  refreshTokens,
  MAX_TRANSFER_BYTES,
  DRIVE_SCOPE,
};
