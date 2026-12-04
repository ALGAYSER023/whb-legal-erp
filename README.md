# وَهْب ليكس | WHB Lex

منظومة إدارة مكاتب المحاماة والترافع الميداني (عربية RTL). تعمل محليًا على جهاز المكتب وشبكته دون إنترنت: خادم Node + SQLite، واجهة React، تطبيق سطح مكتب (Electron/Windows)، وتطبيق أندرويد للمحامي الميداني.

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

> ملف `.npmrc` يضبط `ignore-scripts=true` عمدًا، و`overrides` ترفع `tar` إلى `8.0.5` لإغلاق `GHSA-7c32-79xj-j3jp` و`GHSA-25mm-r35j-6hgm`. ولأن `tar@8` لم يعد يدعم استخراج البث الذي يستخدمه node-gyp، تمنح `overrides` شجرة `node-gyp` وحدها `tar@7.5.24` لتعمل `@electron/rebuild`. لا يحتاج المشروع أي سكربت تثبيت: `better-sqlite3` يشحن prebuilds Node-API، و`esbuild` يأتي كحزمة منصة، و`electron-builder` ينزّل Electron بنفسه. التفاصيل في تعليقات الملف نفسه.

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
node --test tests/*.test.mjs tests/*.test.js   # كل الاختبارات
npm run build                                  # TypeScript + Vite
npm run docs:check                             # بناء + حارس الحزمة + فحص التوثيق
npm run test:print                             # محضر 30 وارثًا → PDF A4 وفحص القصّ
npm audit --audit-level=high
```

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
| `keys/encryption.key`, `keys/system.secret` | مفتاح تشفير الملفات (مغلَّف ببصمة الجهاز) وسر النظام — حساسة، لا تُشارَك |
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

الناتج ZIP مشفّر بالكامل AES-256-GCM يحتوي `whb-legal.db` (نسخة متسقة عبر `db.backup` لا WAL)، و`storage/`، و`keys/`, و`manifest.json`. النسخة تحوي مفاتيح التشفير، فتعامل معها كسرّ. احفظها خارج الجهاز.

## الاستعادة

```bash
curl -X POST -H "Authorization: Bearer <token>" -H "Content-Type: application/zip" \
  --data-binary @backup.zip \
  "http://localhost:3000/api/admin/restore/zip?confirm=replace-local-data"
```

- تتطلب مديرًا وطلبًا من نفس الأصل، وتُرفض إن كانت استعادة أخرى جارية.
- إن كانت النسخة بكلمة سر، أرسل `X-Backup-Passphrase` نفسها.
- قبل الاستبدال: فحص سلامة SQLite ووجود مدير نشط، ثم **نسخة أمان إلزامية** في `data/safety/` (يُحتفظ بآخر نسختين)، ثم استبدال ذري مع تراجع تلقائي عند الفشل.
- بعد الاستعادة يُعاد تغليف مفتاح التشفير ببصمة الجهاز الحالي، وتُعاد تهيئة الجلسات (قد تحتاج تسجيل الدخول من جديد).

## وثائق ذات صلة

- [STATUS.md](STATUS.md) — الحالة الراهنة والمخاطر المفتوحة المرتّبة بالشدّة.
- [docs/RISK-REGISTER.md](docs/RISK-REGISTER.md) — سجلّ المخاطر الموحّد بأدلة كل بند.
- [docs/ANDROID-RELEASE-SIGNING.md](docs/ANDROID-RELEASE-SIGNING.md) — توقيع إصدار أندرويد والأسرار المطلوبة.
- [docs/PDF-REPORTS.md](docs/PDF-REPORTS.md) — توليد تقارير PDF من `STATUS.md`: الخط والمكتبات وأمر التوليد.
- [AUDIT_REPORT.md](docs/archive/AUDIT_REPORT.md) — تقرير فحص فني شامل للبنية والثغرات (مؤرشف؛ الحالة الحالية في [STATUS.md](STATUS.md)).
