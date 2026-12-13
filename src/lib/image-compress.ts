/**
 * ضغط ذكي لصور المستندات قبل الحفظ/الرفع.
 *
 * - PDF لا يُمسّ (نصه وجودته للطباعة).
 * - الصور تُصغَّر إلى 2400 بكسل كأقصى ضلع وتُعاد JPEG بجودة 0.85.
 * - الصور الصغيرة أصلًا تُترك كما هي.
 * - الخلفية بيضاء حتى لا تتحول الشفافية إلى أسود.
 */

const SUPPORTED = /^image\/(jpeg|jpg|png|webp|bmp)$/i;

export type Compressed = { file: File; savedBytes: number };

async function decode(file: File): Promise<{ bitmap: ImageBitmap | HTMLImageElement; width: number; height: number; close: () => void } | null> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as any);
      return { bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch {
      /* بعض المتصفحات لا تدعم الخيار — نجرّب بدونه */
    }
    try {
      const bitmap = await createImageBitmap(file);
      return { bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
    } catch {
      return null;
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = url;
    });
    return {
      bitmap: image,
      width: image.naturalWidth,
      height: image.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

export async function compressImage(
  file: File,
  { maxSide = 2400, quality = 0.85, minBytes = 350 * 1024 }: { maxSide?: number; quality?: number; minBytes?: number } = {}
): Promise<File> {
  if (!SUPPORTED.test(file.type || '')) return file;
  const decoded = await decode(file);
  if (!decoded) return file;
  try {
    const longest = Math.max(decoded.width, decoded.height);
    if (file.size <= minBytes && longest <= maxSide) return file;
    const scale = Math.min(1, maxSide / Math.max(1, longest));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.bitmap as any, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) return file;
    /* لا نكبّر حجم الملف: الصورة المعاد ترميزها قد تكون أكبر من الأصلية */
    if (blob.size >= file.size * 0.92) return file;
    const name = `${file.name.replace(/\.[^.]+$/, '') || 'صورة'}.jpg`;
    return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified || Date.now() });
  } finally {
    decoded.close();
  }
}

export function isCompressibleImage(file: File): boolean {
  return SUPPORTED.test(file.type || '');
}
