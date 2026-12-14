/**
 * قراءة بصمات QR من المحضر الموقّع (PDF ممسوح أو صورة).
 * PDF يُرسم بـmupdf داخل الخادم، والصورة تُفكّ بـsharp، ثم تُقرأ بـjsQR.
 * كل شيء محلي ولا يخرج الملف من الخادم.
 */
import jsQR from 'jsqr';
import { ENGINE_MESSAGES, loadDesktopEngine } from './server-engine.js';

let mupdfModule;
let sharpModule;
const loadMupdf = () =>
  (mupdfModule ??= loadDesktopEngine(() => import('mupdf'), ENGINE_MESSAGES.qr));
const loadSharp = () =>
  (sharpModule ??= loadDesktopEngine(() => import('sharp').then((m) => m.default), ENGINE_MESSAGES.qr));

/** رسالة عربية واحدة حين لا يجد العامل محرك القراءة (منصة Workers) */
export const QR_SCANNER_UNAVAILABLE = ENGINE_MESSAGES.qr;

async function decodeImage(bytes) {
  const sharp = await loadSharp();
  for (const angle of [0, 90, 180, 270]) {
    let pipeline = sharp(Buffer.from(bytes)).rotate(angle).toColourspace('srgb').ensureAlpha();
    const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
    const result = jsQR(new Uint8ClampedArray(data), info.width, info.height, {
      inversionAttempts: 'attemptBoth',
    });
    if (result?.data) return result.data;
  }
  return '';
}

/**
 * @returns {Promise<{codes: string[], pageCount: number}>}
 */
export async function scanMinuteQrCodes(bytes, mime = '', fileName = '') {
  const buffer = Buffer.from(bytes);
  const isPdf = /pdf/i.test(String(mime)) || /\.pdf$/i.test(String(fileName));
  if (!isPdf) {
    const code = await decodeImage(buffer);
    return { codes: code ? [code] : [], pageCount: 1, text: '' };
  }
  const mupdf = await loadMupdf();
  const doc = mupdf.Document.openDocument(buffer, 'application/pdf');
  const pageCount = doc.countPages();
  const codes = [];
  const textParts = [];
  try {
    for (let index = 0; index < Math.min(pageCount, 60); index += 1) {
      const page = doc.loadPage(index);
      try {
        /* نص الصفحة إن كان PDF رقميًا — للتحقق من الأسماء المطبوعة */
        try {
          const structured = page.toStructuredText('preserve-whitespace');
          textParts.push(structured.asText());
          structured.destroy?.();
        } catch {
          /* صفحة ممسوحة بلا طبقة نص */
        }
        const pix = page.toPixmap(mupdf.Matrix.scale(200 / 72, 200 / 72), mupdf.ColorSpace.DeviceRGB, false, false);
        const png = Buffer.from(pix.asPNG());
        pix.destroy?.();
        const code = await decodeImage(png);
        if (code) codes.push(code);
      } finally {
        page.destroy?.();
      }
    }
  } finally {
    doc.destroy?.();
  }
  return { codes, pageCount, text: textParts.join('\n') };
}
