/**
 * تخزين كائنات محلي يوفر عقد R2 المستخدم في worker/index.js
 * (put/get/head/delete/list + httpMetadata) فوق أي مخزن بايتات.
 *
 * المخزن واجهة بسيطة: get/put/delete/keys. في التطبيق هو IndexedDB،
 * وفي الاختبارات ذاكرة، فلا يعرف منطق المسارات أي شيء عن المكان.
 */
const META_PREFIX = '__whb_meta__/';
const META_ENCODER = new TextEncoder();
const META_DECODER = new TextDecoder();

function safeKey(key) {
  if (typeof key !== 'string' || !key || key.includes('\0')) throw new Error('مفتاح ملف غير صالح');
  const normalized = key.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) throw new Error('مفتاح ملف غير صالح');
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new Error('مفتاح ملف غير صالح');
  }
  return segments.join('/');
}

const metaStoreKey = (key) => `${META_PREFIX}${encodeURIComponent(key)}`;

export async function toBytes(value) {
  if (value == null) return new Uint8Array();
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  if (typeof value.arrayBuffer === 'function') return new Uint8Array(await value.arrayBuffer());
  if (typeof value.getReader === 'function') return new Uint8Array(await new Response(value).arrayBuffer());
  return new TextEncoder().encode(String(value));
}

async function etagOf(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function readMeta(store, key) {
  return store
    .get(metaStoreKey(key))
    .then((bytes) => (bytes ? JSON.parse(META_DECODER.decode(bytes)) : null))
    .catch(() => null);
}

function writeMeta(store, key, meta) {
  return store.put(metaStoreKey(key), META_ENCODER.encode(JSON.stringify(meta)));
}

export function createLocalBucket(store, { crypto = null } = {}) {
  if (!store) throw new Error('مخزن الملفات مطلوب');
  let activeCrypto = crypto;

  return {
    /** تبديل مفتاح التشفير بعد استعادة نسخة احتياطية. */
    setCrypto(next) {
      activeCrypto = next || null;
    },
    async put(key, value, options = {}) {
      const clean = safeKey(key);
      const plain = await toBytes(value);
      const stored = activeCrypto ? await activeCrypto.encrypt(plain) : plain;
      await store.put(clean, stored);
      await writeMeta(store, clean, {
        customMetadata: options.customMetadata || {},
        httpMetadata: options.httpMetadata || {},
        size: plain.length,
        encrypted: Boolean(activeCrypto),
        key_fingerprint: activeCrypto ? activeCrypto.fingerprint : null,
        etag: await etagOf(stored),
        uploadedAt: new Date().toISOString(),
      });
      return { key: clean, size: plain.length };
    },

    async head(key) {
      const clean = safeKey(key);
      const stored = await store.get(clean);
      if (!stored) return null;
      const meta = (await readMeta(store, clean)) || {};
      return {
        key: clean,
        size: Number.isFinite(Number(meta.size)) ? Number(meta.size) : stored.length,
        httpEtag: meta.etag ? `"${meta.etag}"` : `W/"${stored.length}"`,
        customMetadata: meta.customMetadata || {},
        httpMetadata: meta.httpMetadata || {},
        uploaded: new Date(meta.uploadedAt || Date.now()),
      };
    },

    async get(key) {
      const clean = safeKey(key);
      const stored = await store.get(clean);
      if (!stored) return null;
      const meta = (await readMeta(store, clean)) || {};
      const encrypted = typeof meta.encrypted === 'boolean' ? meta.encrypted : Boolean(activeCrypto);
      if (encrypted && !activeCrypto) throw new Error('ملف مشفّر ولا يوجد مفتاح تشفير متاح');
      const bytes = encrypted ? await activeCrypto.decrypt(stored) : stored;
      const httpMetadata = meta.httpMetadata || {};
      const makeBody = () => new Response(bytes).body;
      return {
        key: clean,
        size: Number.isFinite(Number(meta.size)) ? Number(meta.size) : bytes.length,
        httpEtag: meta.etag ? `"${meta.etag}"` : `W/"${bytes.length}"`,
        customMetadata: meta.customMetadata || {},
        httpMetadata,
        body: makeBody(),
        arrayBuffer: async () => new Response(bytes).arrayBuffer(),
        text: async () => new Response(bytes).text(),
        writeHttpMetadata(headers) {
          if (httpMetadata.contentType) headers.set('Content-Type', httpMetadata.contentType);
        },
      };
    },

    async list({ prefix = '', limit = 1000 } = {}) {
      const all = await store.keys();
      const objects = [];
      for (const key of all) {
        if (key.startsWith(META_PREFIX)) continue;
        if (prefix && !key.startsWith(prefix)) continue;
        const head = await this.head(key);
        if (!head) continue;
        objects.push({
          key,
          size: head.size,
          uploaded: head.uploaded,
          customMetadata: head.customMetadata,
        });
      }
      objects.sort((a, b) => a.key.localeCompare(b.key));
      return { objects: objects.slice(0, limit), truncated: objects.length > limit };
    },

    async delete(key) {
      const clean = safeKey(key);
      await store.delete(clean);
      await store.delete(metaStoreKey(clean));
    },
  };
}
