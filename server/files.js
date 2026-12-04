/**
 * محوّل تخزين محلي يوفر واجهة R2 المستخدمة في worker/index.js
 * (put/get/head + customMetadata + httpMetadata) فوق مجلد data/storage.
 * كل مفتاح محصور داخل جذر التخزين — لا مسارات مطلقة ولا `..`.
 *
 * تشفير ساكن: عند تمرير CryptoBox تُشفّر الملفات AES-256-GCM قبل الكتابة
 * وتُفكّ عند القراءة. الملفات القديمة غير المشفّرة تُقرأ كما هي (توافق خلفي).
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { FILE_MAGIC } from './crypto.js';

function safeKey(key) {
  if (typeof key !== 'string' || !key || key.includes('\0')) throw new Error('مفتاح ملف غير صالح');
  const normalized = key.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) throw new Error('مفتاح ملف غير صالح');
  const segments = normalized.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) throw new Error('مفتاح ملف غير صالح');
  return segments.join('/');
}

export class LocalBucket {
  constructor(root, { cryptoBox = null } = {}) {
    this.root = path.resolve(root);
    this.cryptoBox = cryptoBox;
    this.metaRoot = path.join(this.root, '.meta');
    fs.mkdirSync(this.root, { recursive: true });
    fs.mkdirSync(this.metaRoot, { recursive: true });
  }

  resolve(key) {
    const clean = safeKey(key);
    const target = path.resolve(this.root, clean);
    if (target !== this.root && !target.startsWith(this.root + path.sep)) throw new Error('مسار ملف غير صالح');
    return target;
  }

  metaPath(key) {
    const hash = crypto.createHash('sha256').update(safeKey(key)).digest('hex');
    return path.join(this.metaRoot, `${hash}.json`);
  }

  async readMeta(key) {
    try {
      return JSON.parse(await fsp.readFile(this.metaPath(key), 'utf8'));
    } catch {
      return { customMetadata: {}, httpMetadata: {} };
    }
  }

  async writeMeta(key, meta) {
    const target = this.metaPath(key);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${crypto.randomUUID()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(meta));
    await fsp.rename(tmp, target);
  }

  async put(key, value, options = {}) {
    const target = this.resolve(key);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.${crypto.randomUUID()}.tmp`;
    let plain;
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) plain = Buffer.from(value);
    else if (typeof value === 'string') plain = Buffer.from(value);
    else if (value && typeof value.arrayBuffer === 'function') plain = Buffer.from(await value.arrayBuffer());
    else if (value && typeof value.getReader === 'function') plain = Buffer.from(await new Response(value).arrayBuffer());
    else plain = Buffer.from(String(value));
    const stored = this.cryptoBox ? this.cryptoBox.encrypt(plain) : plain;
    await fsp.writeFile(tmp, stored);
    await fsp.rename(tmp, target);
    await this.writeMeta(key, {
      customMetadata: options.customMetadata || {},
      httpMetadata: options.httpMetadata || {},
      size: plain.length,
      encrypted: Boolean(this.cryptoBox),
      key_fingerprint: this.cryptoBox ? this.cryptoBox.fingerprint : null,
      etag: crypto.createHash('sha256').update(stored).digest('hex').slice(0, 32),
      uploadedAt: new Date().toISOString(),
    });
    return { key, size: plain.length };
  }

  async head(key) {
    try {
      const target = this.resolve(key);
      const stat = await fsp.stat(target);
      if (!stat.isFile()) return null;
      const meta = await this.readMeta(key);
      return {
        key,
        size: Number.isFinite(Number(meta.size)) ? Number(meta.size) : stat.size,
        httpEtag: meta.etag ? `"${meta.etag}"` : `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`,
        customMetadata: meta.customMetadata || {},
        httpMetadata: meta.httpMetadata || {},
        uploaded: stat.mtime,
      };
    } catch {
      return null;
    }
  }

  async isEncryptedAtRest(target) {
    try {
      const handle = await fsp.open(target, 'r');
      try {
        const buf = Buffer.alloc(FILE_MAGIC.length);
        const { bytesRead } = await handle.read(buf, 0, FILE_MAGIC.length, 0);
        return bytesRead === FILE_MAGIC.length && buf.equals(FILE_MAGIC);
      } finally {
        await handle.close();
      }
    } catch {
      return false;
    }
  }

  async get(key) {
    const target = this.resolve(key);
    const stat = await fsp.stat(target).catch(() => null);
    if (!stat || !stat.isFile()) return null;
    const meta = await this.readMeta(key);
    const etag = meta.etag ? `"${meta.etag}"` : `W/"${stat.size}-${Math.round(stat.mtimeMs)}"`;
    const httpMetadata = meta.httpMetadata || {};
    const encrypted =
      typeof meta.encrypted === 'boolean' ? meta.encrypted : await this.isEncryptedAtRest(target);
    if (encrypted && !this.cryptoBox) throw new Error('ملف مشفّر ولا يوجد مفتاح تشفير متاح');
    const body = encrypted
      ? fs.createReadStream(target).pipe(this.cryptoBox.decryptStream())
      : fs.createReadStream(target);
    const webBody = Readable.toWeb(body);
    return {
      key,
      size: Number.isFinite(Number(meta.size)) ? Number(meta.size) : stat.size,
      httpEtag: etag,
      customMetadata: meta.customMetadata || {},
      httpMetadata,
      body: webBody,
      /* مطابقة R2ObjectBody: مسارات الطباعة تقرأ البايتات مباشرة */
      arrayBuffer: async () => new Response(webBody).arrayBuffer(),
      text: async () => new Response(webBody).text(),
      writeHttpMetadata(headers) {
        if (httpMetadata.contentType) headers.set('Content-Type', httpMetadata.contentType);
      },
    };
  }

  /** مطابقة R2 list للاستخدام المحلي (النسخ المحفوظة والإشعارات) */
  async list({ prefix = '', limit = 1000 } = {}) {
    const objects = [];
    const walk = async (dir) => {
      const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (entry.name === '.meta') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
          continue;
        }
        const key = path.relative(this.root, full).split(path.sep).join('/');
        if (prefix && !key.startsWith(prefix)) continue;
        const stat = await fsp.stat(full).catch(() => null);
        const meta = await this.readMeta(key);
        objects.push({
          key,
          size: Number.isFinite(Number(meta.size)) ? Number(meta.size) : stat?.size || 0,
          uploaded: stat?.mtime || new Date(),
          customMetadata: meta.customMetadata || {},
        });
        if (objects.length >= limit * 4) return;
      }
    };
    await walk(this.root);
    objects.sort((a, b) => a.key.localeCompare(b.key));
    return { objects: objects.slice(0, limit), truncated: objects.length > limit };
  }

  /** حذف كائن (يُستخدم في تنظيف النسخ والاستعادة) — لا يفشل إن كان غير موجود */
  async delete(key) {
    const target = this.resolve(key);
    await fsp.rm(target, { force: true });
    await fsp.rm(this.metaPath(key), { force: true });
  }
}
