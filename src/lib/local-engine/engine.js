/**
 * محرّك البيانات المحلي: يشغّل مسارات الخادم نفسها (worker/index.js)
 * فوق SQLite وتخزين ملفات على الجهاز، بلا شبكة وبلا تغيير في الاستعلامات.
 *
 * هذا الملف هو نقطة الوصل الوحيدة مع worker/ — ومنطق المسارات لا يعرف
 * أنه يعمل على الجهاز أم على Cloudflare.
 */
import worker, { ensureSchema } from '../../../worker/index.js';
import { createD1Adapter } from './d1.js';
import { createLocalBucket } from './bucket.js';

/**
 * @param {object} options
 * @param {any} options.driver مشغّل SQLite
 * @param {any} options.store مخزن البايتات
 * @param {any} [options.fileCrypto] تشفير الملفات
 * @param {any} [options.license] حد الترخيص
 * @param {any} [options.assets] أصول اختيارية
 * @param {boolean} [options.setupSchema]
 */
export async function createLocalEngine({
  driver,
  store,
  fileCrypto = null,
  license = null,
  assets = null,
  setupSchema = true,
} = {}) {
  if (!driver) throw new Error('محرّك البيانات يحتاج مشغّل SQLite');
  if (!store) throw new Error('محرّك البيانات يحتاج مخزن ملفات');

  const DB = createD1Adapter(driver);
  const FILES = createLocalBucket(store, { crypto: fileCrypto });
  const env = {
    DB,
    FILES,
    ASSETS: assets || { fetch: async () => new Response('Not Found', { status: 404 }) },
    LICENSE: license || { maxUsers: null, office: '' },
  };

  if (setupSchema) await ensureSchema(env);

  return {
    env,
    DB,
    FILES,
    driver,
    store,
    /** كل مسارات /api كما هي، على الجهاز */
    fetch: (request) => worker.fetch(request, env),
    /** بايتات قاعدة SQLite الحالية للنسخ الاحتياطي. */
    exportDatabase: () => driver.export(),
    /** استبدال قاعدة البيانات بعد التحقق من بصمتها. */
    async importDatabase(bytes) {
      if (typeof driver.replace !== 'function') throw new Error('مشغّل SQLite لا يدعم استعادة القاعدة');
      await driver.replace(bytes);
    },
    /** تبديل مفتاح تشفير المرفقات (بعد استعادة المفاتيح). */
    setFileCrypto(nextCrypto) {
      if (typeof FILES.setCrypto === 'function') FILES.setCrypto(nextCrypto);
    },
    async close() {
      await driver.close?.();
    },
  };
}
