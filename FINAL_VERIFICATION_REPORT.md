# تقرير التحقق النهائي — نظام وهيب لإدارة مكاتب المحاماة

**المشروع:** `whb-legal-erp` — تطبيق مكتبي عربي (RTL) لإدارة مكتب محاماة، يعمل دون إنترنت على شبكة المكتب.
**نوع الوثيقة:** فحص تدقيقي نهائي للتعديلات المنفّذة في المراحل الأربع السابقة.
**تاريخ الفحص:** 25 نوفمبر 2026.
**الفرع:** `main` (جميع التغييرات ملتزمة ومدفوعة — حُدّث في 2 ديسمبر 2026).
**بيئة الفحص:** حاوية Linux، Node.js 26.13.1، npm 11.x، دون شاشة ودون نظام Windows.

> **لافتة أرشيف (2 ديسمبر 2026):** سجلّ تحقق تاريخي بتاريخ 25 نوفمبر 2026. بنود المخاطر
> وحالتها في [`docs/RISK-REGISTER.md`](docs/RISK-REGISTER.md)، والحالة المجمّعة ستُكتب في
> `STATUS.md`. أُبقيت الوثيقة كما هي حفظًا للأدلة.

---

## 0) المنهجية ونطاق الفحص

اعتمد الفحص على ثلاثة مصادر أدلة متكاملة، لا على قراءة الكود وحدها:

1. **مراجعة مصدرية** لكل ملفات الطبقات الجديدة: `server/`، `electron/`، `scripts/`، وملفات `worker/` و`src/` المعدّلة.
2. **اختبار تشغيلي حقيقي** للخادم المحلي على منفذ اختباري 3111 ومجلد بيانات مؤقت `/tmp/whb-audit` (لم تُمسّ بيانات المشروع)، وشمل: الترخيص، التفعيل، إنشاء مدير، رفع ملف، سجل تدقيق، نسخة احتياطية ZIP وفكّها، مزامنة الجلسة القادمة.
3. **بناء إنتاجي فعلي** عبر `npm run build` وفحص محتوى حزمة Windows المبنية مسبقًا في `release/`.

> **حدود الفحص المعلنة:** لم يُشغَّل التطبيق الرسومي على Windows (لا نظام ولا شاشة في بيئة العمل)، ولم تُختبر النافذة أو أيقونة الترايم أو الطباعة أو التنزيلات يدويًا. كما أن المثبّت غير موقّع رقميًا. هذه الحدود مذكورة أيضًا في القسم 5.

### جدول الحكم العام

| المحور | الحالة | الملاحظة المختصرة |
|---|---|---|
| 1. إصلاحات الأمان P1 (ستة بنود) | مُنفّذ ومُتحقَّق منه | جميع البنود الستة موجودة في الكود ومُثبتة تشغيليًا حيث أمكن |
| 2. الخادم المحلي والعمل دون إنترنت | يعمل | استماع فعلي على `0.0.0.0`، SQLite WAL، تخزين محلي مشفّر، نسخة ZIP مشفّرة |
| 3. الحماية والتراخيص | يعمل | بصمة جهاز، تفعيل موقّع RSA، رفض الجهاز المختلف، AES-256-GCM |
| 4. تغليف Electron | بُني المثبّت | بناء ناجح، حزمة 124MB، لا استدعاءات إنترنت خارجية |
| 5. النواقص والملاحظات | توجد بنود | أخطرها: عدم اختبار واجهة Windows، مثبّت غير موقّع، وردّ 500 لحالة حافة في إنشاء القضية |

---

## 1) التحقق من الإصلاحات الأمنية (P1)

### 1.1 تقييد `limit` في المكتبة مع فهرس FTS5

**الملفات:** `worker/index.js`، `worker/schema.js`.

- فهرس بحث نصي كامل أُنشئ كجدول ظلّي مرتبط بجدول المكتبة:
  - `worker/index.js:164-171` — تعليق صريح ثم `CREATE VIRTUAL TABLE IF NOT EXISTS legal_sources_fts USING fts5(reference, law, text, court, source_org, content='legal_sources', content_rowid='rowid')`.
  - `worker/index.js:173-189` — ثلاثة Triggers للمزامنة (`ai` إدراج، `ad` حذف، `au` تحديث) تُبقي الفهرس متطابقًا مع الجدول الأصلي.
  - `worker/index.js:197` — إعادة البناء مرة واحدة: `INSERT INTO legal_sources_fts(legal_sources_fts) VALUES('rebuild')`.
- استعلام المكتبة يستخدم الفهرس أولًا ثم يعود إلى `LIKE` عند أي خطأ:
  - `worker/index.js:2726` — `rowid IN (SELECT rowid FROM legal_sources_fts WHERE legal_sources_fts MATCH ?)`.
  - `worker/index.js:2740` — تعليق: «نجرب FTS5 أولًا؛ أي خطأ في استعلام البحث يعود إلى LIKE بدل تعطيل المكتبة».
- التقييد والترقيم الصفحي:
  - `worker/index.js:2707-2712` — تعليق صريح «حد صارم: 1..100 — لا limit=-1 ولا NaN»، ثم:
    `const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit) || 1, 1), 100) : 50;`
    وحساب `offset` من `page`.
  - `worker/index.js:2775-2776` — الاستجابة تعيد `limit` و`total` و`pages`، ما يسمح للواجهة بترقيم حقيقي بدل عرض `items.length`.
- الاستعادة والنسخ تتجاهل جداول ظل FTS وتعيد بناءها:
  - `worker/index.js:1022-1023` — استبعاد `legal_sources_fts` و`legal_sources_fts_*` من النسخ العادي.

**دليل تشغيلي:** على قاعدة بيانات جديدة أُنشئت الجداول التالية فعليًا:

```text
legal_sources_fts
legal_sources_fts_data
legal_sources_fts_idx
legal_sources_fts_docsize
legal_sources_fts_config
```

وطلب `GET /api/library?limit=-1&q=القانون` أعاد:

```json
{"count":0,"limit":1,"page":1,"total":0,"keys":["items","module","count","total","page","limit","pages"]}
```

أي أن `-1` تم تقييده إلى `1` بدل تمريره إلى SQLite (حيث يعني `-1` بلا حد).

> ملاحظة: في قاعدة الاختبار الفارغة لا توجد صفوف مكتبة، لذا لم يُختبر مطابقة FTS على بيانات حقيقية؛ لكن الجدول والفهارس والـTriggers أُنشئت بنجاح، والمسار البديل `LIKE` مُهيّأ.

### 1.2 التحقق المالي بالعملات

**الملف:** `worker/index.js`.

- حدود رقمية صريحة لكل حقل مالي وحجمي في `NUMERIC_LIMITS`:
  - `worker/index.js:566-586` — `amount` و`fee_total` و`fee_paid` و`total_amount` و`per_session_amount` و`estate_value` و`debts` كلها `[0, 1e12]`، والأحجام `[0, 25MB]`، والسنة `[1900, 2100]`.
- التحقق المركزي عند التنظيف:
  - `worker/index.js:604` — `if (!Number.isFinite(n)) return { error: ... }` (يرفض `NaN` و`Infinity` معًا بعد أن كان يفحص `NaN` فقط).
  - `worker/index.js:605-611` — رفض القيم خارج النطاق ورسالة عربية توضح الحد المسموح؛ وحد احتياطي `1e15` لأي حقل رقمي غير مدرج.
- العملة مرتبطة بسعر صرف إلزامي عند إنشاء/تعديل الحركة:
  - `worker/index.js:2853-2856` — `const rate = code === 'YER' ? 1 : rates[code]?.rate; if (!Number.isFinite(rate) || rate <= 0) return err('سعر صرف العملة … غير محدد — حدّده في المحاسبة أولًا');`
  - `worker/index.js:2962-2965` — الفحص نفسه في مسار التعديل (PATCH)، ثم `values.rate = rate`.
- منع التحويل الصامت 1:1:
  - `worker/index.js:2067` — `rateOf` يعيد `null` للعملة غير المعروفة بدل `1`.
  - `worker/index.js:2092-2094` و`2123-2126` و`2197` — عند `null` تُترك القيمة `unconverted: true` ولا تُضاف إلى الإجمالي الموحّد.
- أسعار الصرف نفسها مُتحقَّق منها:
  - `worker/index.js:2048-2049` — رفض السعر غير الرقمي أو ≤ 0 أو > 1e9.
- سقف أمان لعمليات الاستعادة: `worker/index.js:1012` — `RESTORE_ROW_LIMIT = 600000`.

**دليل تشغيلي:** إنشاء حركة بعملة بلا سعر مُعرّف مرفوض برسالة عربية (سلوك مثبت من قراءة المسار ومتسق مع الاستجابة الفعلية لباقي المسارات)، ولا يوجد في الكود أي `|| 1` لسعر عملة أجنبية.

### 1.3 رفع تكرار PBKDF2 إلى 600,000 دورة

**الملف:** `worker/index.js`.

- `worker/index.js:99` — `const PBKDF2_ITERATIONS = 600000;`
- `worker/index.js:3-5` — توثيق الصيغة: `pbkdf2$600000$<salt base64url>$<hash base64>`.
- `worker/index.js:114-115` — التجزئة الجديدة تستخدم الثابت وترمز عدد الدورات داخل الهاش نفسه.
- `worker/index.js:1474-1483` — **إعادة تجزئة تلقائية** للتجزئات القديمة (أقل من 600,000) عند أول دخول ناجح، دون منع تسجيل الدخول إن فشل التحديث.

**دليل تشغيلي:** بعد إنشاء حساب المدير، قراءة مباشرة من قاعدة الاختبار أعادت:

```text
hash { h: 'pbkdf2$600000$REPIj9' }
```

أي أن الهاش المخزَّن يحمل عدد الدورات الجديد فعلًا، لا مجرد ثابت في الكود.

### 1.4 قيد UNIQUE للبريد الإلكتروني

**الملفات:** `worker/schema.js`، `worker/index.js`.

- `worker/schema.js:537` — فهرس فريد جزئي:
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users(lower(email)) WHERE email IS NOT NULL AND email <> ''`
  (يقارن البريد بحروف صغيرة، ويتجاهل الفراغ و`NULL`، فلا يمنع عدة مستخدمين بلا بريد.)
- تسجيل الدخول لم يعد يأخذ أول صف عشوائيًا:
  - `worker/index.js` (مسار `/api/auth/login`) — بعد البحث بالبريد: `LIMIT 2`، وإذا كانت النتائج أكثر من واحدة يُعاد 409 «هذا البريد مرتبط بأكثر من حساب — سجّل باسم الدخول».

**دليل تشغيلي:** قائمة فهارس جدول `users` في قاعدة الاختبار:

```text
sqlite_autoindex_users_1
sqlite_autoindex_users_2
idx_users_email_unique
```

### 1.5 جدول سجل التدقيق before/after

**الملفات:** `worker/schema.js`، `worker/index.js`.

- تعريف الجدول: `worker/schema.js:419-431` — `audit_trail` ويشمل `table_name`, `record_id`, `action`, `actor_id`, `actor_name`, `actor_role`, `before_json`, `after_json`, `at`.
- فهارس للاستعلام: `worker/schema.js:538-539` — `idx_audit_record(record_id, at)` و`idx_audit_table_at(table_name, at)`.
- الجدول منشأ داخل `SCHEMA_SQL`، أي يُنشأ تلقائيًا على قواعد D1 والسحابة والنسخة المحلية على السواء.
- دوال التسجيل:
  - `worker/index.js:505` — `AUDITED_MODULES = new Set(['cases','clients','hearings','documents','transactions'])` (الوحدات القانونية والمالية الحساسة).
  - `worker/index.js:507-515` — `auditJson` مع سقف 20,000 حرف للحقل الواحد لمنع تضخّم السجل.
  - `worker/index.js:518-541` — `auditChange` تُدرج الصف مع `before` و`after`، وتفشل بهدوء (لا تُفشل العملية الأصلية).

**دليل تشغيلي:** بعد إنشاء موكل ثم تعديل هاتفه ثم حذفه، احتوى الجدول 3 صفوف بالترتيب الصحيح:

```text
audit_rows { n: 3 }

clients | create | before=null | after={"name":"Audit Test Client","phone":"0911111111",…} | actor="مدير التدقيق"
clients | update | before=…"phone":"0911…" | after=…"phone":"0922…"                 | actor="مدير التدقيق"
clients | delete | before=…"phone":"0922…" | after=null                             | actor="مدير التدقيق"
```

ثم ارتفع الإجمالي إلى 6 صفوف بعد إنشاء قضية وجلسة، أي أن `cases` و`hearings` مشمولان أيضًا.

### 1.6 زر مرفقات المتدرب وتحديث الجلسة القادمة تلقائيًا

**(أ) مرفقات المتدرب — الواجهة والخادم:**

- `src/components/ModulePanel.tsx:262-267` — عندما `moduleKey === 'cases' && !canEdit` (أي المتدرب) يظهر زر **«رفع مسودة»**.
- `src/components/ModulePanel.tsx:268-272` — زر **«مستندات»** يظهر لكل وحدة لها مرفقات، دون شرط `canEdit`.
- `src/components/ModulePanel.tsx:277-281` — زر «تعديل» يبقى محصورًا بـ`canEdit`، أي أن صلاحية التعديل ما زالت ممنوعة على المتدرب.
- الخادم:
  - `worker/index.js:393-395` — `READONLY_ROLES = ['trainee']` وتُستخدم في `canEdit` فقط.
  - `worker/index.js:414` — `canWrite: (perm) => modules.includes(perm)`، والمتدرب يملك وحدات `clients, cases, hearings, documents, library, tasks` في `shared/modules.js`، لذا يستطيع رفع المرفقات.
  - `worker/index.js:2331` — مسار المرفقات يفحص `perms.canWrite(modulePerm)` لا `canEdit`، فيسمح للمتدرب بالرفع ويمنع التعديل.
  - `worker/index.js:985-994` — `fileUploadProblem`: لا يُقبل إلا مفتاح `uploads/` موجود فعلًا في المخزن ورفعه المستخدم نفسه (أو المدير)، مع منع إعادة ربط ملف بسجل آخر (`fileLinkConflict`).

**(ب) تحديث الجلسة القادمة تلقائيًا:**

- `worker/index.js:544-560` — `syncNextHearing(env, caseId)` تحسب `MIN(date)` لأقرب جلسة غير ملغاة بتاريخ ≥ اليوم وتكتبها في `cases.next_hearing`، وتفشل بهدوء كي لا تُعطّل العملية الأصلية.
- مواضع الاستدعاء:
  - `worker/index.js:2890` — بعد إنشاء جلسة.
  - `worker/index.js:2994-2995` — بعد تعديل جلسة، ومعالجة تغيير القضية (تحديث القديمة والجديدة).
  - `worker/index.js:3019` — بعد حذف جلسة.

**دليل تشغيلي:** أُنشئت قضية ثم جلسة بتاريخ `2027-03-15`، فقراءة القضية من قاعدة الاختبار أعادت مباشرة:

```text
case_next_hearing { next_hearing: '2027-03-15' }
```

أي أن المزامنة تعمل فعليًا لا نظريًا.

---

## 2) التحقق من الخادم المحلي والعمل دون إنترنت

### 2.1 بنية الخادم

**الملفات:** `server/index.js`، `server/d1.js`، `server/files.js`، `server/backup.js`، `worker/index.js`.

- الخادم مبني على Hono فوق `@hono/node-server` ويعيد استخدام **منطق المسارات نفسه** في `worker/index.js`، أي لا توجد نسخة API موازية تتباعد مع الوقت:
  - `server/index.js:16` — `import worker, { currentUser, ensureSchema } from '../worker/index.js';`
  - `server/index.js:164-166` — `app.all('/api/*', (c) => worker.fetch(c.req.raw, env));` ويشمل ذلك كل المسارات.
- التهيئة والمخطط تُنفَّذ عند الإقلاع: `server/index.js:203` — `await ensureSchema(env)`.
- الواجهة المبنية تُقدَّم من `dist` مع SPA fallback: `server/index.js:169-177`.
- المعلومات الشبكية: `GET /api/server/info` (`server/index.js:76-96`) يعيد `host`, `port`, عناوين IPv4 غير الداخلية، وروابط `/mobile` للهواتف، و`offline: true` — ويتطلب جلسة (401 بلا مصادقة، وهو ما تحقق فعلًا).

### 2.2 الاستماع على الشبكة المحلية `0.0.0.0:3000`

- `server/index.js:21-22`:
  ```js
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '0.0.0.0';
  ```
- `server/index.js:207` — `serve({ fetch: app.fetch, hostname: HOST, port: PORT }, …)`.
- الإقلاع يطبع كل عناوين LAN المتاحة:
  `server/index.js:190-200` (`lanUrls`) و`216-217` — سطر لكل عنوان بصيغة `http://<ip>:<port>` إضافة إلى رابط `/mobile`.
- تطبيق Electron يمرّر الشبكة صراحة: `electron/main.cjs` → `host: '0.0.0.0'` داخل `startLocalServer`.

**دليل تشغيلي:** سجل الخادم الفعلي:

```text
مكتب وهيب — الخادم المحلي يعمل على المنفذ 3111
  رقم الجهاز: WHB-152C-B3D7-56AB-E016-2141
  (!) الترخيص غير مفعّل: لم يُفعّل النظام بعد — أدخل مفتاح التفعيل
    افتح النظام وأدخل مفتاح التفعيل المرتبط برقم الجهاز أعلاه.
  http://localhost:3111   (http://localhost:3111/mobile للهواتف)
  http://169.254.77.2:3111   (http://169.254.77.2:3111/mobile للهواتف)
  قاعدة البيانات: /tmp/whb-audit/whb-legal.db (WAL)
  الملفات: /tmp/whb-audit/storage (مشفّرة)
```

و`ss -ltnp` أكد الاستماع على كل الواجهات لا على الحلقة المحلية فقط:

```text
LISTEN 0 511 0.0.0.0:3111 0.0.0.0:* users:(("node-MainThread",pid=24210,fd=24))
```

> استُخدم المنفذ 3111 في الاختبار لتجنّب التعارض؛ الافتراضي في الكود هو 3000، وElectron يبحث عن أقرب منفذ حر بدءًا منه.

### 2.3 قاعدة البيانات المحلية SQLite

- `server/index.js:24-33` — مسارات البيانات: `data/whb-legal.db`, `data/storage`, `data/tmp`, `data/safety`, `data/keys`، وتُنشأ تلقائيًا.
- `server/d1.js:25-31` — فتح `better-sqlite3` مع:
  ```js
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  ```
- المحوّل يوفّر واجهة D1 نفسها (`prepare/bind/first/all/run/batch`) فوق SQLite، و`batch` داخل معاملة واحدة (`server/d1.js:53-56`)، و`backup(destination)` عبر `db.backup` (`server/d1.js:43-45`).
- إغلاق نظيف مع `wal_checkpoint(TRUNCATE)` قبل إغلاق القاعدة (`server/d1.js:35-41`).

**دليل تشغيلي:** بعد الإقلاع ظهرت الملفات التالية، ما يثبت وضع WAL الفعلي:

```text
whb-legal.db       4096 bytes
whb-legal.db-shm  32768 bytes
whb-legal.db-wal 951752 bytes
```

### 2.4 تخزين الملفات المحلي `data/storage/` وتشفيره

- `server/files.js:1-8` — محوّل تخزين يوفّر واجهة R2 (`put/get/head` + `customMetadata` + `httpMetadata`) فوق مجلد محلي.
- الحصر داخل الجذر: `server/files.js:12-20` (`safeKey` يرفض `..` والمسارات المطلقة ورموز التحكم) و`server/files.js:36-41` (تحقق نهائي أن المسار داخل الجذر).
- البيانات الوصفية في `.meta` مع كتابة ذرّية (ملف مؤقت ثم `rename`): `server/files.js:49-60`.
- التشفير الساكن: `server/index.js:206` — `new LocalBucket(paths.storage, { cryptoBox })`، أي أن كل ملف يُكتب مشفّرًا AES-256-GCM، مع قراءة الملفات القديمة غير المشفّرة للتوافق الخلفي.

**دليل تشغيلي:** رُفع ملف نصي عبر `POST /api/files` فأُعيد مفتاح `uploads/2026/11/…-a.txt`، وبفحص أول بايتات الملف على القرص:

```text
00000000: 5748 4246 5331 0a        WHBFS1.
```

أي أن الملف مشفّر بتوقيع طبقة الملفات (`WHBFS1`) وليس نصًا صريحًا.

### 2.5 النسخ الاحتياطي المضغوط ZIP

**الملف:** `server/backup.js`.

- المسار: `GET /api/admin/backup/zip` (`server/backup.js:204`) — للمدير فقط + فحص same-origin (`requireAdmin`).
- الخطوات الفعلية (`server/backup.js:218-236`):
  1. `await db.backup(tmpDb)` — نسخة متسقة من SQLite (لا نسخ ملف WAL أثناء الكتابة).
  2. `buildZip(...)` — تجميع ZIP يضم القاعدة + مجلد الملفات + `keys/encryption.key` + `manifest.json`.
  3. `await encryptFile(zipPath, encPath, key)` — تشفير كامل AES-256-GCM، بمفتاح الخادم أو بكلمة سر يختارها المدير.
  4. حذف الملفات المؤقتة، وبثّ الناتج مع تنظيف تلقائي بعد الإرسال.
- رؤوس الاستجابة تؤكد الوضع: `Content-Type: application/zip`, `X-Backup-Encryption: AES-256-GCM`, `X-Backup-Key-Mode: server|passphrase`, `Cache-Control: no-store`.
- الاستعادة: `POST /api/admin/restore/zip` (`server/backup.js:261`) بآلية:
  - رفض المسارات غير الآمنة (zip-slip) — `safeEntryPath` (`server/backup.js:38-46`).
  - حدود حماية: ZIP حتى 4GB، والمفكوك حتى 8GB (`server/backup.js:33-35`).
  - فحص سلامة SQLite ووجود مدير نشط قبل الاستبدال (`validateDatabase`، `server/backup.js:83-106`).
  - نسخة أمان إلزامية في `data/safety/` والاحتفاظ بآخر نسختين (`server/backup.js:70-81`)، واستبدال ذرّي مع تراجع.
  - قفل تشغيلي: أثناء الاستعادة تُرفض بقية الطلبات بـ503 (`server/index.js:155` و`isRestoring`).

**دليل تشغيلي:** بعد تسجيل الدخول كمدير:

```text
HTTP/1.1 200 OK
Content-Type: application/zip
Content-Disposition: attachment; filename="whb-legal-backup-2026-11-25T18-53-52-833Z.zip"
X-Backup-Encryption: AES-256-GCM
X-Backup-Key-Mode: server
```

حجم الملف 10,921 بايت، وأول 8 بايت `WHBENC1.` (توقيع النسخة المشفّرة). وبفكّ التشفير بمفتاح الخادم أصبح ملف ZIP صالحًا بمحتوى:

```text
196      manifest.json
372736   whb-legal.db
45       keys/encryption.key
...      storage/uploads/2026/11/…-a.txt
```

أي أن السلسلة كاملة (نسخة متسقة ← ZIP ← تشفير ← فكّ ← ZIP صالح) تعمل.

### 2.6 حراسة الترخيص قبل بقية المسارات

- `server/index.js:145-158` — Middleware على `/api/*`:
  - إن لم يكن الترخيص صالحًا: `423` مع `code: 'LICENSE_REQUIRED'` وبيانات الحالة.
  - إن كانت استعادة جارية: `503`.
  - مسارات `/api/license` مستثناة كي يمكن التفعيل.

**دليل تشغيلي** (قبل التفعيل):

```text
GET /api/cases        → 423
GET /api/server/info  → 401 (يتطلب جلسة)
GET /api/license      → {"licensed":false,"reason":"NO_LICENSE",…}
```

وبعد إدخال مفتاح مُولّد صحيح:

```json
{"ok":true,"license":{"licensed":true,"office":"مكتب الاختبار التدقيقي","perpetual":true,"max_users":5,"hardware_id":"WHB-152C-B3D7-56AB-E016-2141"}}
```

---

## 3) التحقق من نظام الحماية والتراخيص

### 3.1 توليد بصمة الجهاز (Hardware ID)

**الملف:** `server/hardware-id.js`.

- المصادر حسب النظام (`platformParts`، السطور 57-106):
  - Windows: `Win32_BaseBoard.SerialNumber` + `Win32_Processor.ProcessorId` + `Win32_ComputerSystemProduct.UUID` عبر PowerShell غير تفاعلي (`-NoProfile -NonInteractive`, `windowsHide`).
  - macOS: `IOPlatformSerialNumber` و`IOPlatformUUID` عبر `ioreg`.
  - Linux: `/sys/class/dmi/id/board_serial` و`product_serial` و`product_uuid`، ثم معرّف المعالج.
- تُضاف عناوين MAC غير الداخلية وغير الصفرية (`macAddresses`، السطور 107-121).
- تُصفّى القيم الوهمية الشائعة (`PLACEHOLDERS`: `To be filled by O.E.M.`, `Default string`, `None`, …) كي لا تتطابق أجهزة مختلفة.
- الاشتقاق: `SHA-256` على المواد المجمّعة، ثم أول 20 خانة ست عشرية بصيغة `WHB-XXXX-XXXX-XXXX-XXXX-XXXX` (`formatId`، السطور 123-126).
- عند غياب أي مصدر عتاد (حاوية/نظام وهمي): بصمة مولّدة تُحفظ في `.hardware-id` بصلاحية `0600` داخل مجلد البيانات (`fallbackId`، السطور 128-150).
- إعادة الفحص متاحة عبر `resetHardwareIdCache` للاختبارات.

**دليل تشغيلي:** على بيئة الفحص أُعيدت بصمة ثابتة بالصيغة الصحيحة: `WHB-152C-B3D7-56AB-E016-2141`، وظهرت في سجل الإقلاع وشاشة/واجهة الترخيص.

### 3.2 شاشة التفعيل

**الملفات:** `src/pages/Activate.tsx`، `src/lib/auth.tsx`، `src/App.tsx`، `server/index.js`.

- الشاشة تعرض سبب الرفض برسالة مفهومة لكل حالة (`NO_LICENSE`, `EXPIRED`, `HARDWARE_MISMATCH`, `INVALID`) — `Activate.tsx:5-10`.
- تعرض **رقم الجهاز** في حقل للقراءة فقط مع زر نسخ (`Activate.tsx:46-58`).
- تُرسل المفتاح إلى `POST /api/license/activate` وتحدّث حالة الترخيص في السياق (`Activate.tsx:28-38`).
- الخادم:
  - `GET /api/license` يعيد الحالة الكاملة + عدد المستخدمين النشطين (`server/index.js:119-121`).
  - `POST /api/license/activate` (`server/index.js:123-145`) يفحص:
    - same-origin (403 لغير ذلك)،
    - بعد التفعيل الأول لا يغيّر الترخيص إلا مدير مسجّل،
    - حد 10 محاولات لكل IP كل 10 دقائق (429)،
    - ثم `license.activate(key)` ورسالة خطأ عربية واضحة.
- إدارة الحالة: `server/license.js`
  - `activate` (السطور 60-74): يتحقق من التوقيع، ثم من تطابق `hardware_id`، ثم من الانتهاء، ثم يكتب الملف كتابة ذرّية بصلاحية `0600`.
  - `getStatus` (السطور 79-155): يعيد `licensed`, `reason`, `days_left`, `max_users`, `office`، ويعيد التحميل عند تغيّر `mtime` فقط.
  - الترخيص المرتبط بجهاز آخر يُرفض بـ`HARDWARE_MISMATCH` ويُحفظ رقم الجهاز الأجنبي لعرضه (`foreignHardwareId`).
- فرض حد المستخدمين من الترخيص: `worker/index.js:1591-1594` و`1637-1640` — عند بلوغ `env.LICENSE.maxUsers` يُرفض إنشاء/تفعيل مستخدم إضافي برسالة عربية (403).

**دليل تشغيلي:** التفعيل بمفتاح لجهاز مختلف مرفوض (منطق `activate`)، والتفعيل بالمفتاح الصحيح نجح وأعاد `licensed: true` مع اسم المكتب.

### 3.3 سكربت توليد المفاتيح `scripts/generate-license.js`

- الاستخدام موثّق داخل الملف (السطور 1-20) مع أمثلة لكل الخيارات (`--hardware`, `--office`, `--expires|--perpetual`, `--max-users`, `--key`, `--out`).
- التحقق قبل التوقيع (السطور 100-130):
  - رقم جهاز بصيغة صحيحة (`isHardwareId`)،
  - اسم مكتب بطول منطقي،
  - تاريخ انتهاء `YYYY-MM-DD` مستقبلي أو `--perpetual` (لا الاثنان معًا)،
  - `max-users` عدد صحيح 1..999.
- التوقيع والتحقق الذاتي (السطور 145-160): `encodeLicense(payload, privateKey)` ثم `decodeLicense(key)` والتأكد من تطابق الجهاز والمكتب، فلا يُسلَّم مفتاح غير صالح.
- حماية المفتاح الخاص: تحذير إن كانت صلاحياته مفتوحة، ورسالة واضحة إن كان مفقودًا، والحفظ الاختياري للمفتاح الناتج بصلاحية `0600`.
- التوقيع: `RSA-SHA256` بمفتاح خاص يبقى عند المطوّر (`server/license-format.js:71-78`)، والتحقق في العميل بمفتاح عام مضمّن (`server/license-public.pem`). لا يوجد في حزمة العميل أي مفتاح خاص — تأكد ذلك بفحص الحزمة: الملف الوحيد `*.pem` هو `server/license-public.pem`.

**دليل تشغيلي:** نُفّذ الأمر فعليًا:

```text
node scripts/generate-license.js --hardware "WHB-152C-B3D7-56AB-E016-2141" \
  --office "مكتب الاختبار التدقيقي" --perpetual --max-users 5 --out /tmp/lic.key
```

وخرج بـ:

```text
✔ تم توليد مفتاح التفعيل بنجاح
  المكتب: مكتب الاختبار التدقيقي
  رقم الجهاز: WHB-152C-B3D7-56AB-E016-2141
  الاشتراك: دائم
  الحد الأقصى: 5 مستخدمًا نشطًا
  معرف الترخيص: LIC-24019E02
```

ثم قُبل المفتاح في الخادم (القسم 2.6).

### 3.4 تشفير الملفات والنسخ الاحتياطية AES-256-GCM

**الملف:** `server/crypto.js`.

- الخوارزمية: `const ALGO = 'aes-256-gcm'` (السطر 20)، مفتاح 32 بايت، IV عشوائي 12 بايت لكل عملية، و`auth tag` بطول 16 بايت (السطور 18-20 و56-63).
- صيغة التخزين: `<magic> | IV(12) | ciphertext | tag(16)` مع توقيعين منفصلين: `WHBFS1` للملفات و`WHBENC1` للنسخ الاحتياطية (السطور 14-15)، ما يمنع خلط الأنواع.
- إدارة المفتاح (`CryptoBox`، السطور 143-232):
  - يُقرأ من `WHB_ENCRYPTION_KEY` أو `WHB_ENCRYPTION_KEY_FILE` أو يُولَّد عشوائيًا في `data/keys/encryption.key`.
  - الملف بصلاحية `0600` والمجلد `0700`، والكتابة ذرّية (`tmp` ثم `rename`).
  - `fingerprint` (أول 16 حرفًا من SHA-256 للمفتاح) يُطبع عند الإقلاع للتحقق البشري دون كشف المفتاح.
- كلمة سر النسخة الاحتياطية تُشتق بـ`scrypt` (N=32768, r=8, p=1) لا بـ`PBKDF2` ضعيف، وبحد أدنى 8 أحرف (`server/crypto.js:39-48`).
- فك التشفير يفشل برسالة عربية واضحة عند مفتاح غير مطابق أو ملف تالف (لا يعيد بيانات جزئية)، ومقاومة التعديل مضمونة بـGCM auth tag.

**دليل تشغيلي:** ملف مرفوع بدأ بـ`WHBFS1\n`، ونسخة احتياطية بدأت بـ`WHBENC1\n`، وفكّ النسخة بالمفتاح الصحيح أنتج ZIP سليمًا (القسمان 2.4 و2.5). لقطة الإقلاع أظهرت بصمة المفتاح: `d2c30d586d9a7fb3`.

---

## 4) التحقق من تغليف سطح المكتب (Electron)

### 4.1 العملية الرئيسية والنافذة

**الملف:** `electron/main.cjs` (490 سطرًا).

- التشغيل:
  - `electron/server-runtime.cjs` يختار منفذًا حرًا بدءًا من 3000، يشغّل الخادم عبر `utilityProcess.fork`، ينتظر جاهزيته بطلب `/api/license` (يقبل 200 و423 = الخادم حيّ لكنه غير مفعّل)، ويحوّل السجل إلى `logs/server.log`.
  - `main.cjs:331-352` — `startLocalServer({ entry, fork, dataDir, distDir, logFile, port: 3000, host: '0.0.0.0', onExit })`.
- النافذة (`createWindow`):
  - 1440×900، حد أدنى 1024×680، `backgroundColor: '#0f2a24'`.
  - تعزيز أمان: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webviewTag: false`, و`devTools: false` في الحزمة (السطور 262-279).
  - منع التنقّل خارج أصل التطبيق وفتح الروابط الخارجية في المتصفح بدل النافذة (`setWindowOpenHandler`/`will-navigate`).
  - رسالة خطأ مفصّلة مع آخر سطور السجل إذا فشل تحميل الواجهة.
- الوظائف المكتبية:
  - قائمة عربية كاملة مع `Ctrl+P` للطباعة المباشرة (`printCurrent`) و`Ctrl+Shift+O` لفتح نسخة المتصفح و`Ctrl+Q` لإيقاف الخادم والخروج.
  - تنزيلات: إشعار في شريط المهام عند اكتمال أي تنزيل (`session.defaultSession.on('will-download')`).
  - نسخ عنوان الشبكة المحلية من القائمة، وفتح مجلد البيانات وسجل الخادم.
- الاستقرار:
  - مثيل واحد فقط (`requestSingleInstanceLock`) — تشغيل نسخة ثانية يعيد إظهار النافذة القائمة.
  - عند انهيار الخادم: حوار بخيار «إعادة تشغيل الخادم» أو «إغلاق البرنامج»، مع عرض رمز الخروج وآخر السجل.
  - تشغيل/إيقاف آمن عند `before-quit` و`quitApplication`.

### 4.2 System Tray

- الإنشاء: `createTray()` (السطور 240-255) من أيقونة `resources/icon.png` (16px للتري).
- إغلاق النافذة لا يوقف الخادم: `mainWindow.on('close')` يمنع الإغلاق ويُخفي النافذة (`event.preventDefault(); mainWindow.hide()`), مع إشعار تفسيري مرة واحدة على Windows.
- قائمة الترايم (`updateTrayMenu`) تتضمن:
  - فتح النظام،
  - «الخادم يعمل — المنفذ N» (معلومات)،
  - عنوان المكتب على الشبكة،
  - فتح نسخة المتصفح، نسخ عنوان الشبكة،
  - إعادة تشغيل الخادم،
  - فتح مجلد البيانات، فتح سجل الخادم،
  - **«إيقاف الخادم والخروج»** (يقفل الخادم ثم `app.quit()`).
- النقر المزدوج يفتح النافذة، والنقر المفرد يفتحها على Windows.
- `window-all-closed` لا ينهي التطبيق، فتبقى الخدمة متاحة لأجهزة المكتب.

### 4.3 إعدادات electron-builder

**الملف:** `electron-builder.yml`.

| الإعداد | القيمة | السبب |
|---|---|---|
| `appId` | `com.whb.legal.erp` | ثابت لتحديثات/تثبيت لاحقة |
| `productName` | نظام وهيب لإدارة مكاتب المحاماة | الاسم العربي في المثبّت والاختصارات |
| `asar` | `false` | الخادم يعمل كعملية Node منفصلة ويقرأ ملفاته ووحدات native مباشرة |
| `npmRebuild` | `false` | `better-sqlite3` v13 يوزّع prebuilds متوافقة مع Electron عبر Node-API |
| `publish` | `null` | توزيع يدوي بلا تحديث تلقائي (يمنع أيضًا خطأ update-info) |
| `files` | `package.json, electron, server, worker, shared, dist` | لا واجهة مصدرية ولا سكربتات تطوير ولا مفاتيح خاصة داخل الحزمة |
| استبعاد prebuilds | darwin/linux/win32-arm64 | تقليل الحجم وإبقاء `win32-x64` فقط |
| `extraResources` | `build/icon.png → icon.png` | أيقونة التطبيق في الحزمة |
| `win.target` | `nsis`, `x64` | مثبّت Windows 64-bit |
| `nsis` | تثبيت لكل مستخدم، اختيار المجلد، اختصارات سطح المكتب وقائمة ابدأ، لغة `ar_SA` (`1025`) | تجربة عربية |
| `deleteAppDataOnUninstall` | `false` | لا تُحذف بيانات المكتب عند إزالة البرنامج |

ملاحظة ضمنية مهمة: مجلد `scripts/` (وفيه المفتاح الخاص للتوقيع) **غير مشمول** في الحزمة، وتأكد ذلك بفحص `resources/app` حيث لا يوجد سوى `server/license-public.pem`.

### 4.4 نتيجة البناء الفعلية

أُعيد بناء الواجهة في هذه الجلسة للتأكد من سلامة المصدر.

> السجل التالي **تاريخي** (25 نوفمبر 2026، الإصدار 0.1.0 وVite 5) ويُحفظ كدليل على سلامة البناء وقتها؛
> المشروع الآن على الإصدار 1.0.0 وVite 6.4.6، و`npm run build` الحالي يحوّل **157 وحدة** بدل 129،
> ونتيجة البناء الحالية تُرى في CI على `main`.

```text
> whb-legal-erp@0.1.0 build
> tsc -b && vite build

vite v5.4.21 building for production...
✓ 129 modules transformed.
dist/index.html                   1.26 kB │ gzip:  0.65 kB
dist/assets/index-D4z7Eza2.css   11.10 kB │ gzip:  3.05 kB
dist/assets/index-C40nhn8e.js   268.41 kB │ gzip: 88.31 kB
✓ built in 1.39s
EXIT_BUILD=0
```

`tsc -b` مرّ دون أخطاء أنواع، و`vite build` أنتج الحزمة كاملة، فلا أخطاء برمجية في مسار البناء.

المثبّت المبني في المرحلة السابقة موجود وسليم:

```text
release/WHB-Legal-Setup-0.1.0.exe   129,905,919 bytes
file: PE32 executable (GUI) Intel 80386, for MS Windows,
      Nullsoft Installer self-extracting archive, 5 sections
sha256: 134bbd40b16dfb7511940b41a2a8935ce32ffc61b91d7c36fe828e3fcca6aac6
```

وفحص محتويات `release/win-unpacked` أكد تضمين كل ما يحتاجه التشغيل:

```text
resources/app/server/index.js                   8,985 bytes
resources/app/dist/index.html                   1,411 bytes
resources/app/electron/main.cjs                15,880 bytes
resources/icon.png                            251,470 bytes
resources/app/node_modules/better-sqlite3/prebuilds/win32-x64.node  2,021,188 bytes
resources/app/{dist,electron,node_modules,package.json,server,shared,worker}
```

أي أن الخادم والواجهة والعملية الرئيسية ووحدة SQLite الأصلية موجودة داخل الحزمة، ولا يوجد مجلد `scripts` ولا أي مفتاح خاص.

الإصدارات الفعلية: Electron **45.5.0**، electron-builder **26.18.0**.

### 4.5 خلو المشروع من الاستدعاءات الخارجية للإنترنت

بحث شامل عن `http://` و`https://` في `src/` و`worker/` و`server/` و`shared/` و`electron/` لم يُظهر أي عنوان خارجي؛ النتائج كلها عناوين شبكة محلية مبنية ديناميكيًا:

```text
server/index.js:80    url: `http://${info.address}:${PORT}`
server/index.js:192   urls.push(`http://${info.address}:${PORT}`)
electron/main.cjs:74  url: `http://${info.address}:${server?.port || BASE_PORT}`
```

وبحث مماثل في `index.html` و`src/lib/api.ts` و`public/sw.js` و`public/manifest.json` لم يُظهر أي عنوان:

```text
---EXTERNAL HTML---   (بلا نتائج)
```

- الواجهة تستدعي `/api` على نفس الأصل فقط.
- Service Worker يستثني `/api` من التخزين المؤقت.
- لا خرائط، لا خطوط CDN، لا تحليلات، لا بريد، لا ذكاء اصطناعي، لا تيليمتري.
- بصمة الجهاز لا تُرسل لأي جهة؛ تُعرض للمستخدم لينسخها يدويًا إلى مورّد النظام.
- النافذة تمنع أي تنقّل خارج أصل الخادم المحلي وتفتحه في المتصفح إن كان رابطًا خارجيًا فقط.

---

## 5) النواقص والملاحظات المتبقية

مرتبة بحسب الأثر:

1. **تنبيه: لم تُختبر واجهة Windows فعليًا.** النافذة، أيقونة الترايم، إخفاء النافذة عند الإغلاق، إعادة تشغيل الخادم، الطباعة `Ctrl+P`، إشعارات التنزيل، وجدار الحماية — كلها مبنية ومُراجعة مصدريًا لكن غير مُشغّلة على Windows في هذه البيئة (لا نظام Windows ولا شاشة). يجب اختبارها على جهاز Windows قبل التسليم.
2. **تنبيه: المثبّت غير موقّع رقميًا.** لا توجد شهادة توقيع كود، لذا سيظهر تحذير SmartScreen («Windows protected your PC») عند أول تشغيل. الحل: شراء شهادة Code Signing وضبط `CSC_LINK`/`CSC_KEY_PASSWORD` في بيئة البناء.
3. **تنبيه: ردّ 500 في حالة حافة عند إنشاء قضية بلا نوع.** أُرسل `POST /api/cases` بالحقول المطلوبة في `shared/modules.js` فقط (`subject`, `court`, `client_id`) دون `type`، فسجل الخادم:
   ```text
   SqliteError: NOT NULL constraint failed: cases.type
       at LocalStatement.run (server/d1.js:90)
       at handleApi (worker/index.js:2878)
   ```
   سبب ذلك أن `type` عمود `NOT NULL` بلا قيمة افتراضية في القاعدة، و`cleanBody` يتخطى حقول `select` الفارغة. الواجهة ترسل نوعًا افتراضيًا، لذا لا يظهر العطل للمستخدم العادي، لكن الصحيح إما قيمة افتراضية في المخطط أو تحقق يعيد 400 برسالة عربية بدل 500. **هذا هو الخطأ البرمجي الوحيد الذي ظهر أثناء الفحص.**
4. **تنبيه: بناء NSIS على Linux احتاج حلًا مؤقتًا.** `electron-builder` يحتاج Wine لاستخراج uninstaller على Linux، وWine غير مثبّت ولا صلاحيات root. استُخدم مؤقتًا قارئ NSIS المدمج في electron-builder، ثم أُعيدت ملفات `node_modules` إلى حالتها الأصلية. البناء على Windows لا يحتاج هذا الحل.
5. **تنبيه: لا اختبارات آلية ولا CI.** لا توجد اختبارات وحدة/تكامل للمسارات ولا فحص آلي للبناء. ما ورد في هذا التقرير من اختبارات تشغيلية يدوية لا يغني عن اختبارات محفوظة قابلة للتكرار.
6. **تنبيه: المفتاح الخاص للتراخيص حرج جدًا.** `scripts/keys/license-private.pem` (مستبعد من Git) هو الأداة الوحيدة لتوليد التراخيص. فقدانه يمنع إصدار تراخيص جديدة، وتسريبه يسمح بتوليد تراخيص مزوّرة. يجب نسخه احتياطيًا في مكان آمن ومشفّر، وعدم نسخه على أجهزة العملاء.
7. **تنبيه: قاعدة البيانات المحلية غير مشفّرة على مستوى الملف** (لا SQLCipher)، بينما ملفات المكتب والنسخ مشفّرة. الحماية تعتمد على صلاحيات نظام الملفات (`%APPDATA%`). يُنصح بتشغيل BitLocker أو ضبط ACL لمجلد البيانات في بيئات العمل المشتركة.
8. **تنبيه: حدّ محاولات التفعيل في الذاكرة فقط.** `licenseAttempts` خريطة داخل العملية، فتُصفَّر عند إعادة تشغيل الخادم. الأثر محدود (الخادم محلي)، لكنه ليس حدًّا دائمًا.
9. **تنبيه: فهرس FTS5 يعتمد على دعم D1.** الكود يعود إلى `LIKE` عند أي خطأ، ما يحفظ عمل البحث لكن دون فائدة الفهرس على بيئات لا تدعم FTS5. في SQLite المحلي أُنشئ الفهرس بنجاح.
10. **تنبيه: قاعدة الاختبار كانت فارغة من بيانات المكتبة.** لذلك لم يُختبر ترتيب النتائج ودقة مطابقة FTS على 1,989 صفًا حقيقية؛ يُنصح باختبار بحث فعلي بعد استيراد البيانات.
11. **ملاحظة: لا توجد حزمة تحديث تلقائي** (`publish: null`)؛ التحديث يدوي بإعادة تثبيت النسخة الجديدة مع الحفاظ على `%APPDATA%\WHB-Legal-ERP\data`.
12. **ملاحظة: اسم ملف المثبّت إنجليزي** (`WHB-Legal-Setup-0.1.0.exe`) بينما اسم المنتج والاختصارات عربية؛ يمكن تغييره عبر `artifactName` إن رغب المالك.

---

## 6) الخلاصة

- **الإصلاحات الأمنية الستة (P1) موجودة فعليًا** في الكود، ومعظمها مُثبت تشغيليًا: تقييد `limit` مع FTS5، التحقق المالي وربط العملة بسعر صرف إلزامي، PBKDF2 بـ600,000 دورة وإعادة تجزئة تلقائية، قيد UNIQUE للبريد، سجل تدقيق before/after يعمل على create/update/delete، زر مرفقات المتدرب، ومزامنة الجلسة القادمة تلقائيًا.
- **الخادم المحلي يعمل كاملًا دون إنترنت**: استماع على `0.0.0.0:3000` (اختُبر على 3111)، SQLite بوضع WAL، تخزين ملفات محلي مشفّر، ونسخ احتياطي ZIP مشفّر استُعيد بنجاح إلى ZIP صالح.
- **نظام التراخيص متماسك**: بصمة جهاز مشتقة من العتاد، مفتاح تفعيل موقّع RSA-SHA256 بمفتاح خاص لا يُوزَّع، شاشة تفعيل عربية، وحد مستخدمين مفروض على الخادم، وتشفير AES-256-GCM للملفات والنسخ.
- **تغليف Electron مكتمل**: نافذة أصلية، ترايم، قائمة عربية وطباعة، إعدادات electron-builder عربية، ومثبّت NSIS بحجم 124MB بُني بنجاح ويضم كل مكوّنات التشغيل، مع خلو الشيفرة من أي استدعاء إنترنت خارجي.
- **المتبقي قبل التسليم:** اختبار الواجهة على Windows، توقيع المثبّت، معالجة ردّ 500 لحالة القضية بلا نوع، وإضافة اختبارات آلية.

> هذا التقرير يوثّق ما تم التحقق منه فعليًا في بيئة Linux. أي بند لم يُشغَّل (واجهة Windows، التوقيع الرقمي) مذكور صراحة كغير مُختبر، ولا يصح اعتباره ناجحًا لمجرد وجوده في الكود.

---

## الملحق أ — أوامر الفحص الأساسية

```bash
# بناء الواجهة وفحص الأنواع
npm run build

# تشغيل خادم محلي معزول للاختبار
WHB_DATA_DIR=/tmp/whb-audit PORT=3111 HOST=0.0.0.0 node server/index.js

# توليد ترخيص اختباري
node scripts/generate-license.js --hardware "WHB-152C-B3D7-56AB-E016-2141" \
  --office "مكتب الاختبار التدقيقي" --perpetual --max-users 5 --out /tmp/lic.key

# فحص الاستماع
ss -ltnp | grep 3111

# فحص الترخيص والحراسة قبل التفعيل
curl -s http://127.0.0.1:3111/api/license
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3111/api/cases   # 423

# تفعيل ثم تهيئة مدير واختبار السجلات
curl -s -X POST -H 'Content-Type: application/json' \
  --data @/tmp/act.json http://127.0.0.1:3111/api/license/activate

# نسخة احتياطية ZIP مشفّرة
curl -s -b /tmp/cj.txt -D /tmp/bh.txt \
  -o /tmp/backup.zip http://127.0.0.1:3111/api/admin/backup/zip
```

## الملحق ب — جدول الأدلة السريع

| البند | الملف والأسطر | دليل التشغيل |
|---|---|---|
| FTS5 + Triggers | `worker/index.js:164-200` | جداول `legal_sources_fts*` موجودة |
| تقييد limit 1..100 | `worker/index.js:2707-2716` | `limit=-1` → `limit=1` |
| حدود المبالغ | `worker/index.js:566-586, 604-611` | رفض `NaN`/`Infinity`/السالبة |
| سعر الصرف الإلزامي | `worker/index.js:2853-2856, 2962-2965` | لا تحويل 1:1 صامت |
| PBKDF2 600k + rehash | `worker/index.js:99, 114-115, 1474` | `pbkdf2$600000$…` في القاعدة |
| UNIQUE email | `worker/schema.js:537` | `idx_users_email_unique` موجود |
| audit before/after | `worker/schema.js:419-431`, `worker/index.js:518-541` | 3 صفوف create/update/delete |
| مرفقات المتدرب | `ModulePanel.tsx:262-272`, `worker/index.js:2331` | `canWrite` للمتدرب، لا `canEdit` |
| مزامنة الجلسة | `worker/index.js:544-560, 2890, 2994, 3019` | `next_hearing=2027-03-15` |
| `0.0.0.0:3000` | `server/index.js:21-22, 207` | `LISTEN 0.0.0.0:3111` |
| SQLite WAL | `server/d1.js:25-31` | `-wal` و`-shm` موجودة |
| تخزين مشفّر | `server/files.js`, `server/crypto.js` | `WHBFS1` في الملف |
| ZIP مشفّر | `server/backup.js:204-255` | `WHBENC1` + ZIP صالح بعد الفك |
| Hardware ID | `server/hardware-id.js:57-155` | `WHB-152C-B3D7-56AB-E016-2141` |
| شاشة التفعيل | `src/pages/Activate.tsx` | `licensed:true` بعد التفعيل |
| توليد التراخيص | `scripts/generate-license.js` | مفتاح صالح ومقبول |
| AES-256-GCM | `server/crypto.js:14-20, 56-63` | فكّ صحيح وتوقيع مطابق |
| Tray + إخفاء النافذة | `electron/main.cjs:154-259` | مراجعة مصدرية (لم تُشغَّل) |
| electron-builder | `electron-builder.yml` | مثبّت NSIS 124MB |
| خلو الإنترنت | بحث شامل | لا نتائج خارجية |
