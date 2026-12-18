# وَهْب ليكس | WHB Lex

مكتبك القانوني المتكامل.. من قاعة المحكمة إلى الأرشيف الذكي: منصة شاملة للمحامين، المحكّمين، الأمناء الشرعيين، وقسمة التركات.. مع مكتبة قانونية ذكية ترافقك أينما كنت (عربية RTL). تعمل محليًا على جهاز المكتب وشبكته دون إنترنت: واجهة **React 18 + TypeScript + Vite**، وخادم محلي **Node 22 + Hono + @hono/node-server** (وليس Express) يوفر واجهة D1 نفسها فوق **SQLite (better-sqlite3)**، ونفس منطق المسارات يعمل كـ**Cloudflare Worker** على D1. مع تطبيق سطح مكتب (Electron/Windows) وتطبيق أندرويد للمحامي الميداني.

> **نقطة البداية للحالة الراهنة:** [`STATUS.md`](STATUS.md) — ما يعمل، والمخاطر المفتوحة مرتبةً بالشدّة، والقرارات وما ينتظر تحققًا.
> **للتفاصيل والدليل على كل بند:** [`docs/RISK-REGISTER.md`](docs/RISK-REGISTER.md).
> التقارير في `docs/archive/` سجلّات فحص تاريخية، لا تُقرأ كحالة راهنة.

## المتطلبات

- Node.js 22 — النسخة المثبتة في `.nvmrc` والمستخدمة في CI؛ شغّل `nvm use` قبل التركيب.
- Windows لبناء مثبّت سطح المكتب، وAndroid SDK + JDK 21 لبناء الـAPK (أو استخدم GitHub Actions).

## التركيب

```bash
npm ci
```

> ملف `.npmrc` يضبط `ignore-scripts=true` عمدًا: `tar@8.0.5` (مُثبَّت عبر `overrides` لإغلاق `GHSA-7c32-79xj-j3jp` و`GHSA-25mm-r35j-6hgm`) لم يعد يدعم استخراج البث الذي يستخدمه node-gyp. لا يحتاج المشروع أي سكربت تثبيت: `better-sqlite3` يشحن prebuilds Node-API، و`esbuild` يأتي كحزمة منصة، و`electron-builder` ينزّل Electron بنفسه. التفاصيل في تعليقات الملف نفسه.

## التشغيل

**الخادم المحلي (الوضع الفعلي للمكتب):**

```bash
npm run build     # يبني الواجهة إلى dist/
npm run server    # http://localhost:3000 (PORT وHOST وWHB_DATA_DIR قابلة للتغيير)
```

**التطوير:** خادم الـAPI على 8787 (هدف الـproxy في `vite.config.ts`) وواجهة Vite على 5173:

```bash
PORT=8787 npm run server
npm run dev        # http://localhost:5173
```

**سطح المكتب:** `npm run electron` للتشغيل التطويري، و`npm run dist:win` لبناء مثبّت NSIS في `release/`.

> `npm ci` لا ينزّل ثنائي Electron لأن `ignore-scripts=true`، لكن لا يلزم أمر يدوي: حزمة `electron`
> تنزّله تلقائيًا عند أول تشغيل (`npm run electron` يطبع `Downloading Electron binary...`)،
> و`electron-builder` ينزّل نسخته المستقلة عند `npm run dist:win` (تحقّقنا: `label=electron progress=100%`).
> بناء مثبّت Windows على لينكس يتوقّف في خطوة `wine` النهائية، لذا استخدم Windows أو الـworkflow.

**أندرويد:** `npm run android:apk` (debug)، و`npm run android:release` يتطلب أسرار التوقيع — راجع [docs/ANDROID-RELEASE-SIGNING.md](docs/ANDROID-RELEASE-SIGNING.md). البناءات الجاهزة تُنتَج في GitHub Actions (`.github/workflows/`) وتُنزَّل من قسم Artifacts.

## الفحوص

```bash
npm run verify                                 # البناء + كل الاختبارات + الطباعة + التوثيق + الحزمة
node --test tests/*.test.mjs tests/*.test.js   # الاختبارات وحدها
npm run build                                  # TypeScript + Vite
npm run docs:check                             # بناء + حارس الحزمة + فحص التوثيق
npm run test:print                             # محضر 30 وارثًا → PDF A4 وفحص القصّ
npm audit --audit-level=high
```

`npm run verify` هو مصدر الحقيقة الواحد: يشغّله CI (`.github/workflows/ci.yml`) ويشغّله
خطاف `pre-push` المحلي قبل كل دفع. الربط يحدث تلقائيًا بعد `npm install` عبر `prepare`
(أو يدويًا بـ`npm run hooks:install`)، والتجاوز الاضطراري مرة واحدة:
`WHB_SKIP_VERIFY=1 git push`.

قبل `verify`، يتحقق الخطاف من نطاق `workflow` في رمّز الدفع إن كان الدفع يمسّ
`.github/workflows`، ويرفض فورًا برسالة واضحة بدل إهدار دقائق ثم رفض GitHub
(`WHB_SKIP_SCOPE=1` للتجاوز). السكربت: `scripts/check-push-scope.mjs`.

`npm run test:print` يصدّر محضرًا فعليًا بـ30 وارثًا وأسماء طويلة عبر Chromium،
ويرفض أي عنصر يتجاوز ورقته أو أي صف أطراف يلامس التذييل. يحتاج مرة واحدة:
`npx playwright install chromium` (أو مسار متصفح جاهز في `MINUTES_CHROMIUM_PATH`).

`npm run docs:check` يبني الواجهة أولًا ويفشل إن ظهرت علامات مولّد طباعة المحضر
(`shared/minutes-print.js`) داخل `dist`؛ المولّد للسيرفر فقط. لفحص `dist` الحالي
بلا إعادة بناء: `node scripts/check-bundle.mjs --no-build`.

## مجلد البيانات

افتراضيًا `data/` بجوار المشروع عند تشغيل الخادم، و`%APPDATA%\WHB-Legal-ERP\data` في نسخة سطح المكتب المثبَّتة (أو `WHB_DATA_DIR`). يحتوي:

| المسار | المحتوى |
|---|---|
| `whb-legal.db` | قاعدة SQLite بوضع WAL (القضايا، الموكلون، المستخدمون، الجلسات…) |
| `storage/` | ملفات القضايا مشفّرة AES-256-GCM ساكنًا |
| `keys/` | مسار هجرة قديم فقط؛ مفتاح التشفير وسر النظام يعيشان في مخزن مفاتيح نظام التشغيل (DPAPI/Keychain/libsecret) خارج `data/` — لا تنسخ هذا المجلد ولا تشاركه |
| `keys/key-recovery.json` | علامة غير سرية لآخر تصدير/استيراد لحزمة استعادة المفتاح (البصمة والتوقيت) تُستخدم لتنبيه المدير |
| `safety/` | نسخ أمان تلقائية تُنشأ قبل كل استعادة |
| `license.key` | ملف الترخيص (انظر أدناه) |
| `tmp/`, `ocr-cache/` | مؤقتات وكاش القراءة الضوئية (يمكن حذفها) |

## الترخيص

- **مكانه:** `data/license.key` بصلاحية `0600`، ويمكن تغييره بـ`WHB_LICENSE_FILE`.
- **الحالة ورقم الجهاز:** `GET /api/license` يعيد `hardware_id` وحالة الترخيص (نشط / فترة سماح 7 أيام / قراءة فقط). رقم الجهاز يظهر أيضًا في شاشة التفعيل وفي سجل تشغيل الخادم.
- **التفعيل:** `POST /api/license/activate` بالجسم `{ "key": "..." }` أو من شاشة التفعيل في الواجهة. بعد التفعيل لا يُغيَّر الترخيص إلا بمدير مسجّل.
- **إصدار مفتاح:** أداة المطوّر `scripts/generate-license.js` توقّع المفتاح بالمفتاح الخاص `scripts/keys/license-private.pem` — **غير موجود في المستودع ولا يُوزَّع مع نسخة العميل**:

```bash
node scripts/generate-license.js --hardware "WHB-...." --office "اسم المكتب" --expires 2027-12-31 --max-users 6
```

## النسخ الاحتياطي

من الواجهة (الإعدادات) أو مباشرة كمدير:

```bash
curl -H "Authorization: Bearer <token>" -o backup.zip http://localhost:3000/api/admin/backup/zip
# اختياري: حماية بكلمة سر (8 أحرف على الأقل)
curl -H "Authorization: Bearer <token>" -H "X-Backup-Passphrase: <passphrase>" -o backup.zip \
  http://localhost:3000/api/admin/backup/zip
```

الناتج ZIP مشفّر بالكامل AES-256-GCM يحتوي `whb-legal.db` (نسخة متسقة عبر `db.backup` لا WAL)، و`storage/`، و`manifest.json`. **لا يحوي أي مفاتيح** (`includes_keys: false`): مفتاح التشفير في مخزن مفاتيح نظام التشغيل، والنسخة وحدها لا تفتح الملفات على جهاز جديد.

## الاستعادة

```bash
curl -X POST -H "Authorization: Bearer <token>" -H "Content-Type: application/zip" \
  --data-binary @backup.zip \
  "http://localhost:3000/api/admin/restore/zip?confirm=replace-local-data"
```

- تتطلب مديرًا وطلبًا من نفس الأصل، وتُرفض إن كانت استعادة أخرى جارية.
- إن كانت النسخة بكلمة سر، أرسل `X-Backup-Passphrase` نفسها.
- قبل الاستبدال: فحص سلامة SQLite ووجود مدير نشط، ثم **نسخة أمان إلزامية** في `data/safety/` (يُحتفظ بآخر نسختين)، ثم استبدال ذري مع تراجع تلقائي عند الفشل.
- بعد الاستعادة تُعاد تهيئة الجلسات (قد تحتاج تسجيل الدخول من جديد).
- إن كانت الملفات مشفّرة بمفتاح غير موجود على الجهاز، تعيد الاستعادة `key_recovery_required: true` وتطلب استيراد حزمة استعادة المفتاح قبل اعتبار الملفات قابلة للفتح.

### حزمة استعادة مفتاح التشفير

ZIP لا يحمل المفاتيح عمدًا. على المدير تصدير حزمة منفصلة محمية بكلمة مرور استعادة رئيسية (12 حرفًا على الأقل) وحفظها خارج السيرفر:

```bash
# حالة التنبيه: هل توجد حزمة مطابقة للمفتاح الحالي؟
curl -H "Authorization: Bearer <token>" http://localhost:3000/api/admin/key-recovery/status

# تصدير الحزمة (PBKDF2-SHA256 بـ600,000 تكرار + AES-256-GCM)
curl -X POST -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"password":"<master-recovery-password>","confirm":true}' \
  -o key-recovery.whbrecovery \
  http://localhost:3000/api/admin/key-recovery/export
```

على الجهاز الجديد بعد استعادة ZIP:

```bash
# استيراد الحزمة؛ لا يُغيَّر المفتاح إلا بعد نجاح فك تشفير عينة مستندات
# (jq يحوّل ملف الحزمة إلى قيمة JSON نصية داخل الطلب)
jq -Rs --arg password '<master-recovery-password>' \
  '{password:$password,bundle:.}' key-recovery.whbrecovery > key-recovery-import.json
curl -X POST -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  --data-binary @key-recovery-import.json \
  http://localhost:3000/api/admin/key-recovery/import
rm key-recovery-import.json

# إعادة فحص عينة المستندات في أي وقت
curl -X POST -H "Authorization: Bearer <token>" http://localhost:3000/api/admin/key-recovery/verify
```

- التصدير/الاستيراد للمدير فقط، ومن نفس أصل الطلب، ويُسجَّلان في `audit_trail` دون أي سر.
- الحزمة لا تكشف المفتاح الخام؛ مفتاحها مشتق من كلمة المرور بـPBKDF2-SHA256 وsalt عشوائي.
- إن لم تُصدَّر حزمة مطابقة للمفتاح الحالي، تظهر في لوحة النسخ الاحتياطي في الإعدادات تنبيه واضح للمدير.
- بعد الاستيراد يُعاد ربط مفتاح الحقول الحسّاسة في SQLite ويُحفظ المفتاح في مخزن نظام التشغيل (أو ملف `0600` عند غياب المخزن).

## وثائق ذات صلة

- [STATUS.md](STATUS.md) — الحالة الراهنة والمخاطر المفتوحة المرتّبة بالشدّة.
- [docs/RISK-REGISTER.md](docs/RISK-REGISTER.md) — سجلّ المخاطر الموحّد بأدلة كل بند.
- [docs/ANDROID-RELEASE-SIGNING.md](docs/ANDROID-RELEASE-SIGNING.md) — توقيع إصدار أندرويد والأسرار المطلوبة.
- [docs/OPERATIONS.md](docs/OPERATIONS.md) — دليل التشغيل والصيانة: البنية الفعلية، البيانات، النسخ، واستعادة المفتاح على جهاز جديد.
- [docs/PDF-REPORTS.md](docs/PDF-REPORTS.md) — توليد تقارير PDF من `STATUS.md`: الخط والمكتبات وأمر التوليد.
- [AUDIT_REPORT.md](docs/archive/AUDIT_REPORT.md) — تقرير فحص فني شامل للبنية والثغرات (مؤرشف؛ الحالة الحالية في [STATUS.md](STATUS.md)).
