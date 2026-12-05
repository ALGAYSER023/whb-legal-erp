/**
 * بدائل وحدات السيرفر الثقيلة عند حزم محرّك الجهاز للمتصفح.
 *
 * المحرّك يستورد worker/index.js كما هو، وفيه مسارات أرشفة/OCR تستخدم
 * sharp/mupdf/archiver الأصلية. تُستبدل عند البناء فقط؛ أي محاولة استخدام
 * لها داخل التطبيق تفشل برسالة عربية واضحة بدل تعطيل الحزمة كلها.
 */
const unavailable = (name) => {
  throw new Error(`${name} غير متاح داخل محرّك الجهاز — يُستخدم في نسخة الخادم فقط`);
};

export default function sharp() {
  return unavailable('sharp');
}

export class ZipArchive {
  constructor() {
    unavailable('archiver');
  }
}

export const Document = {
  openDocument() {
    unavailable('mupdf');
  },
};

export const Matrix = {};
export const ColorSpace = {};

export async function createWorker() {
  return unavailable('tesseract.js');
}
