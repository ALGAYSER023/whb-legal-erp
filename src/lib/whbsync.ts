/**
 * حزم مزامنة الجلسات المشفّرة (.whbsync) — تعمل في المتصفح دون إنترنت.
 *
 * الصيغة نصية قابلة للحفظ/Nقل على أي وسيط:
 *   WHBSYNC1.<salt base64url>.<iv base64url>.<ciphertext+tag base64url>
 *
 * - المفتاح: PBKDF2-SHA256 (310,000 دورة) من كلمة السر + salt عشوائي 16 بايت.
 * - التشفير: AES-256-GCM مع IV عشوائي 12 بايت، وAAD ثابت لربط الصيغة.
 * - أي تعديل على الحزمة أو كلمة سر خاطئة يفشل فك التشفير (رسالة واضحة، بلا بيانات).
 */

export type SyncImage = {
  name: string;
  mime: string;
  data: string; // base64 لجسم JPEG فقط
};

export type SyncPackage = {
  v: 1;
  kind: 'whb-hearing-session';
  id: string;
  exported_at: string;
  hearing: {
    id?: string;
    case_number: string;
    case_id?: string;
    subject?: string;
    court?: string;
    date?: string;
    time?: string;
    status?: string;
    decision: string;
    next_date: string | null;
  };
  images: SyncImage[];
  note?: string;
};

const HEADER = 'WHBSYNC1';
const AAD = 'whb-legal-sync-v1';
const ITERATIONS = 310000;

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const s = text.replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const raw = atob(s + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function newPackageId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** يشفّر الحزمة ويعيد نصًا جاهزًا للحفظ بامتداد .whbsync */
export async function packSession(pkg: SyncPackage, passphrase: string): Promise<string> {
  if (!passphrase || passphrase.length < 8) throw new Error('كلمة سر الحزمة يجب أن تكون 8 أحرف على الأقل');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const plain = new TextEncoder().encode(JSON.stringify(pkg));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(AAD) },
      key,
      plain
    )
  );
  return [HEADER, toBase64Url(salt), toBase64Url(iv), toBase64Url(cipher)].join('.');
}

/** يفك تشفير حزمة .whbsync ويتحقق من بنيتها */
export async function unpackSession(text: string, passphrase: string): Promise<SyncPackage> {
  const parts = String(text || '').trim().split('.');
  if (parts.length !== 4 || parts[0] !== HEADER) {
    throw new Error('الملف ليس حزمة جلسة .whbsync صالحة');
  }
  if (!passphrase) throw new Error('أدخل كلمة سر الحزمة');
  const salt = fromBase64Url(parts[1]);
  const iv = fromBase64Url(parts[2]);
  const cipher = fromBase64Url(parts[3]);
  let plain: ArrayBuffer;
  try {
    const key = await deriveKey(passphrase, salt);
    plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(AAD) },
      key,
      cipher
    );
  } catch {
    throw new Error('تعذر فك التشفير — كلمة السر غير صحيحة أو الحزمة تالفة');
  }
  let pkg: any;
  try {
    pkg = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    throw new Error('محتوى الحزمة غير صالح');
  }
  if (!pkg || pkg.kind !== 'whb-hearing-session' || !pkg.hearing || typeof pkg.hearing.decision !== 'string') {
    throw new Error('الحزمة لا تحتوي بيانات جلسة صالحة');
  }
  return pkg as SyncPackage;
}

/**
 * يضغط صورة من كاميرا الجوال إلى JPEG بمقاس معقول (حد أقصى 1600 بكسل)
 * كي تبقى الحزمة صغيرة وقابلة للنقل، ويعيد base64 بلا بادئة data:.
 */
export async function fileToJpegBase64(file: File, maxSide = 1600, quality = 0.82): Promise<SyncImage> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('المتصفح لا يدعم تجهيز الصور');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    return {
      name: (file.name || 'page').replace(/\.[^.]+$/, '').slice(0, 60) + '.jpg',
      mime: 'image/jpeg',
      data: dataUrl.split(',')[1] || '',
    };
  } finally {
    bitmap.close?.();
  }
}

export const PACKAGE_EXTENSION = '.whbsync';
