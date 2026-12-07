# دليل التشغيل والصيانة — وَهْب ليكس | WHB Lex

هذا دليل تشغيل مختصر ودقيق للمعمارية الفعلية في المستودع. لا يصف Express؛ الخادم المحلي
مبني على **Hono** فوق **@hono/node-server**، ومنطق المسارات نفسه يُعاد استخدامه في
**Cloudflare Worker** على D1.

## 1. المعمارية الفعلية

| الطبقة | التقنية | الملفات المسؤولة |
|---|---|---|
| الواجهة | React 18 + TypeScript + Vite، RTL | `src/`, `vite.config.ts` |
| الخادم المحلي | Node 22 + Hono + `@hono/node-server` | `server/index.js` |
| قاعدة البيانات المحلية | SQLite عبر `better-sqlite3` بمحوّل يشبه D1 | `server/d1.js` |
| قاعدة السحابة/العامل | Cloudflare Worker + D1 | `worker/index.js`, `worker/schema.js` |
| تخزين الملفات | مجلد محلي مشفّر AES-256-GCM؛ R2 في العامل | `server/files.js`, `worker/index.js` |
| سطح المكتب | Electron (Windows) | `electron/`, `electron-builder` |
| أندرويد | Capacitor + WebView | `android/`, `src/lib/local-engine/` |
| النسخ والاستعادة | ZIP مشفّر + حزمة استعادة مفتاح منفصلة | `server/backup.js`, `server/key-recovery.js` |
| التشفير | AES-256-GCM، PBKDF2-SHA256 / scrypt | `server/crypto.js`, `server/field-cipher.js` |

## 2. المتطلبات والتشغيل المحلي

- Node.js 22 (`.nvmrc`).
- `npm ci` — لا تشغّل سكربتات التثبيت؛ `better-sqlite3` يأتي prebuild و`electron` ينزّل ثنائيه عند أول تشغيل.

```bash
npm ci
npm run build          # TypeScript + Vite إلى dist/
npm run server         # http://localhost:3000
```

للتطوير:

```bash
PORT=8787 npm run server
npm run dev            # Vite على 5173 مع proxy إلى 8787
```

المتغيرات: `PORT`, `HOST`, `WHB_DATA_DIR`, `WHB_DIST_DIR`, ومسارات المفتاح الاختيارية
`WHB_ENCRYPTION_KEY` / `WHB_ENCRYPTION_KEY_FILE`. لا تضع كلمات مرور أو مفاتيح داخل المستودع.

## 3. مجلد البيانات

الافتراضي `data/` بجوار المشروع، أو `%APPDATA%\WHB-Legal-ERP\data` في نسخة Windows المثبّتة.

| المسار | المحتوى |
|---|---|
| `whb-legal.db` | SQLite بوضع WAL: القضايا، الموكلون، المستخدمون، الجلسات، سجل التدقيق |
| `storage/` | ملفات القضايا، مشفّرة ساكنًا AES-256-GCM |
| `keys/key-recovery.json` | علامة غير سرية لآخر تصدير/استيراد حزمة المفتاح (بصمة + وقت) |
| `keys/` (قديم) | مسار هجرة فقط؛ المفتاح الحقيقي في مخزن مفاتيح نظام التشغيل |
| `safety/` | نسخ أمان تلقائية قبل الاستعادة (يُحتفظ بآخر نسختين) |
| `license.key` | الترخيص، بصلاحية `0600` |
| `tmp/`, `ocr-cache/` | مؤقتات وكاش OCR، يمكن حذفهما |

مفتاح التشفير الرئيسي يُخزَّن مغلَّفًا في **DPAPI** على Windows، أو **Keychain** على macOS،
أو **libsecret** على Linux. لا تكتبه في `data/` ولا في أي نسخة احتياطية.

## 4. النسخ الاحتياطي ZIP

من الإعدادات → قاعدة البيانات، أو:

```bash
curl -H "Authorization: Bearer <token>" \
  -H "X-Backup-Passphrase: <backup-passphrase>" \
  -o backup.zip http://localhost:3000/api/admin/backup/zip
```

- ZIP يحوي `whb-legal.db` + `storage/` + `manifest.json`، ومشفّر بالكامل AES-256-GCM.
- `manifest.json` يعلن `includes_keys: false`. **لا توجد مفاتيح داخل ZIP.**
- كلمة سر النسخة اختيارية، لكن استخدمها واحفظها خارج الجهاز.
- لا تحفظ النسخة في مجلد `data/` نفسه.

## 5. حزمة استعادة مفتاح التشفير

### التصدير (من جهاز المكتب الأصلي)

من الإعدادات → النسخة المضغوطة ZIP → «حزمة استعادة مفتاح التشفير»، أو:

```bash
curl -X POST \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"password":"<master-recovery-password>","confirm":true}' \
  -o key-recovery.whbrecovery \
  http://localhost:3000/api/admin/key-recovery/export
```

- كلمة المرور الرئيسية 12 حرفًا على الأقل، ولا تُخزَّن في السيرفر.
- المفتاح مشفّر بمفتاح مشتق عبر **PBKDF2-SHA256** (600,000 تكرار) وsalt عشوائي، ثم
  **AES-256-GCM** مع AAD ثابت.
- الحزمة تحمل البصمة والتوقيت وبيانات KDF فقط؛ لا تحمل المفتاح الخام.
- احفظ الحزمة في وسيط مستقل (خزنة/USB/سحابة مكتبية) وكلمة المرور في مكان منفصل.
- حالة التنبيه: `GET /api/admin/key-recovery/status`. إذا لم تُصدَّر حزمة مطابقة للمفتاح
  الحالي، تظهر لوحة النسخ الاحتياطي تنبيهًا أحمر للمدير.

### الاستعادة على جهاز جديد

1. ثبّت النظام على الجهاز الجديد وفعّل الترخيص.
2. استعد ZIP من الإعدادات. تُنشأ نسخة أمان تلقائية، وتستبدل القاعدة والملفات.
3. إذا أعادت الاستعادة `key_recovery_required: true`، سجّل الدخول كمدير ثم افتح
   «حزمة استعادة مفتاح التشفير» في الإعدادات.
4. اختر ملف `.whbrecovery`، أدخل كلمة المرور، واضغط «استيراد المفتاح وفحص العينة».
5. لا يُغيَّر المفتاح إلا إذا نجح فك تشفير عينة من الملفات المشفّرة. عند الفشل يبقى
   المفتاح الحالي كما هو وتظهر رسالة واضحة.
6. بعد النجاح، أعد تشغيل الخادم وتحقق من فتح مستند قديم وطباعة تقرير.

```bash
# إعادة فحص عينة المستندات لاحقًا
curl -X POST -H "Authorization: Bearer <token>" \
  http://localhost:3000/api/admin/key-recovery/verify
```

### ماذا تعني نتائج الفحص؟

| النتيجة | المعنى |
|---|---|
| `ok: true`, `encrypted_checked > 0` | المفتاح الحالي يفتح ملفات مشفّرة فعليًا |
| `ok: true`, `encrypted_checked: 0` | العينات غير مشفّرة (ملفات قديمة)؛ لا تثبت مطابقة المفتاح |
| `ok: false` | المفتاح لا يطابق الملفات؛ لا يُستورد أو يُستبدل المفتاح الحالي |
| `checked: 0` | لا توجد مستندات بعد للفحص |

## 6. الفحوص

```bash
npm run verify                # البناء + كل الاختبارات + الطباعة + التوثيق + الحزمة
node --test tests/*.test.mjs tests/*.test.js   # الاختبارات وحدها
npm run build
npm run docs:check
npm audit --audit-level=high
```

`npm run verify` هو نفس الأمر الذي يشغّله CI في `.github/workflows/ci.yml` ويشغّله خطاف
`pre-push` قبل كل دفع، فيكفي تشغيله محليًا ليطابق الفحص المنشور. الخطاف يُربط تلقائيًا
بعد `npm install` (سكربت `prepare`)، أو بـ`npm run hooks:install`، والتجاوز الاضطراري
مرة واحدة: `WHB_SKIP_VERIFY=1 git push`.

`npm run typecheck` معطّل في هذا المستودع بسبب إعدادات `tsc` (`TS5055`/`TS5096`)؛
`npm run build` هو فحص TypeScript العملي المعتمد.

## 7. استكشاف الأخطاء

| العَرَض | السبب المرجّح | المعالجة |
|---|---|---|
| «كلمة مرور الاستعادة غير صحيحة أو الحزمة تالفة» | كلمة مرور خاطئة أو ملف معدّل | أعد المحاولة بالكلمة الأصلية؛ لا تعدّل الملف |
| «المفتاح لا يطابق المستندات» | حزمة من مكتب/مفتاح آخر | استخدم حزمة الجهاز المصدر نفسه |
| `key_recovery_required` بعد الاستعادة | ZIP لا يحمل المفاتيح | استورد حزمة المفتاح ثم أعد الفحص |
| تنبيه «لم تُصدَّر حزمة» رغم وجود ملف قديم | تغيّر مفتاح التشفير | صدّر حزمة جديدة من الجهاز الحالي |
| فشل حفظ المفتاح بعد الاستيراد | الخادم يعمل بـ`WHB_ENCRYPTION_KEY` | شغّله بمخزن مفاتيح نظام أو ملف `0600` دائم |

## 8. قواعد أمنية

- لا تضع كلمة مرور الاستعادة أو المفتاح الخام في سجلات الخادم أو أوامر shell التاريخية.
- لا تشارك `key-recovery.whbrecovery` مع ZIP في المكان نفسه.
- التصدير والاستيراد للمدير فقط ومن نفس أصل الطلب، ويُسجَّلان في `audit_trail`.
- عند الاشتباه بتسريب الحزمة، صدّر حزمة جديدة بكلمة مرور مختلفة واحفظها؛ تدوير المفتاح
  نفسه يحتاج خطة إعادة تشفير منفصلة.
