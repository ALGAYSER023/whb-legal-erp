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

## 7. بناء APK موقّع محليًا وتثبيته فوق النسخة الحالية

لتثبيت تحديث فوق نسخة موجودة على جهاز المكتب استخدم السكربت، لا `./gradlew assembleRelease`
مباشرة:

```bash
npm run android:signed -- --install
```

`scripts/build-android-release.mjs` يغلّف خطوات البناء نفسها في `.github/workflows/build-apk.yml`
لكن يمنع أخطاء التوقيع و`versionCode` قبل حدوثها: كلمات السر لا تظهر في سجلّ الصدفة ولا في
`ps`، و`versionCode` لا يقلّ عن المثبّت، وبصمة الشهادة تُقارن بالـkeystore بعد البناء.

### الإعداد مرة واحدة

خصائص التوقيع في `~/.gradle/gradle.properties` (على Windows: `%USERPROFILE%\\.gradle\\gradle.properties`)
وهو ملف خارج المستودع، فيبقى المفتاح وكلماته بعيدًا عن git:

```properties
WHB_RELEASE_STORE_FILE=/absolute/path/to/android/app/whb-release.p12
WHB_RELEASE_STORE_PASSWORD=كلمة-سر-المخزن
WHB_RELEASE_KEY_ALIAS=whb-upload
WHB_RELEASE_KEY_PASSWORD=كلمة-سر-المفتاح
```

- المسار المطلق أفضل من النسبي: السكربت والـworkflow يقرآن نفس الخصائص، والمسار النسبي
  يُحلّ إلى `android/app`.
- على Windows استخدم `/` أو `\\` مزدوجة داخل المسار.
- كلمة سر واحدة للمخزن والمفتاح في PKCS12؛ اختلافهما مع أن الاسم المستعار صحيح هو أكثر
  سبب لفشل التوقيع.
- لا تحذف `whb-release.p12`: بدونه لا يمكن إنتاج تحديث يقبله Android فوق النسخة المثبّتة
  (راجع [ANDROID-RELEASE-SIGNING.md](ANDROID-RELEASE-SIGNING.md)).

### ما يتحقق منه السكربت

| المرحلة | الفحص | الرسالة عند الفشل |
|---|---|---|
| قبل البناء | JDK 17+، `ANDROID_SDK_ROOT`/`ANDROID_HOME`، منصة `android-36` من `android/variables.gradle`، `apksigner`/`aapt2`، `node_modules` | يذكر الأمر الناقص (`sdkmanager`) |
| قبل البناء | المفتاح موجود وغير فارغ، ويفتحه `keytool` بالاسم المستعار وكلمة السر | يفصل بين كلمة سر المخزن وكلمة سر المفتاح |
| قبل البناء | `versionCode` أعلى من المثبّت (يُقرأ بـ`adb shell dumpsys package`) وأعلى من العدّاد المشترك `android/version-code.txt` | يرفض الرقم الأدنى ويقترح المطلوب |
| البناء | `npm run build` + `cap sync android` + `assembleRelease` مع `ORG_GRADLE_PROJECT_*` | يوقف عند أول خطوة فاشلة |
| بعد البناء | `apksigner verify`، ومطابقة بصمة SHA-256 لبصمة الـkeystore، ومطابقة `applicationId` و`versionCode` بـ`aapt2` | يمنع تسليم APK بمفتاح آخر أو برقم إصدار خاطئ |
| التثبيت (اختياري) | `adb install -r` ثم قراءة `versionCode` المثبّت | يشرح `UPDATE_INCOMPATIBLE` وينبّه إلى عدم حذف التطبيق |

الناتج: `android/app/build/outputs/apk/release/app-release.apk`، ونسخة مسماة في
`release/WHB-Lex-Mobile-<versionName>-release.apk`، وآخر `versionCode` محفوظ في
`android/app/build/whb-version-code.txt`، والعدّاد المشترك مع CI في `android/version-code.txt`
حتى لا ينخفض الرقم بين المسارين.

### الخيارات

| الخيار | الأثر |
|---|---|
| `--version-code <n>` | رقم إصدار صريح؛ يلزم عند عدم توصيل جهاز وعدم وجود بناء محلي سابق |
| `--version-name <s>` | اسم الإصدار بدل نسخة `package.json` |
| `--keystore <path>` | مفتاح بديل (لا تستخدمه إن كانت النسخة منشورة بالمفتاح الأصلي) |
| `--skip-web-build` | يستخدم `dist/` الحالي بلا إعادة بناء ولا `cap sync` |
| `--install` / `--serial <id>` | يثبّت فوق النسخة الحالية، ويحدّد الجهاز عند توصيل أكثر من واحد |
| `--help` | الأوامر والخصائص المطلوبة |

### توحيد versionCode بين GitHub Actions والبناء المحلي

`versionCode` واحد مشترك بين المسارين حتى يُثبَّت أي بناء فوق أي بناء سابق بلا
`INSTALL_FAILED_VERSION_DOWNGRADE`. المرجع `android/version-code.txt` (متتبَّع في git):

| المسار | المعادلة |
|---|---|
| GitHub Actions (`.github/workflows/build-apk.yml`) | `versionCode = محتوى android/version-code.txt + GITHUB_RUN_NUMBER` |
| السكربت المحلي (`npm run android:signed`) | `versionCode = الأعلى بين (المثبّت على الجهاز + 1) و(آخر بناء محلي + 1) و(محتوى android/version-code.txt + 1)` |
| `./gradlew assembleRelease` بلا خصائص | `محتوى android/version-code.txt + 1` (افتراضي `android/app/build.gradle` فقط) |

لماذا يعمل الاتجاهان:

- **محلي ثم CI:** السكربت يرفع `android/version-code.txt` إلى رقم البناء المحلي، فيكون بناء CI
  = العدّاد + رقم التشغيل > النسخة المحلية دائمًا، فيُثبَّت فوقها.
- **CI ثم محلي:** السكربت يقرأ `versionCode` المثبّت على الجهاز (أيًّا كان من بناه) ويستخدمه + 1
  عند `--install`، فلا ينتج رقمًا أدنى.
- **جهاز غير موصول:** السكربت يبدأ من العدّاد المشترك + 1، فلا ينخفض رقمه حتى دون قراءة المثبّت.

العادة الوحيدة المطلوبة: بعد كل بناء محلي ناجح التزم العدّاد:

```bash
git add android/version-code.txt
git commit -m "build(android): رفع versionCode إلى <n>"
```

إن نُسي الالتزام فالعدّاد على `main` أقدم من نسختك المحلية، وقد ينتج CI رقمًا أدنى منها. عندها
التزم العدّاد وأعد تشغيل الـworkflow (Run workflow) بدل تخفيض رقمك المحلي. ولا تُعدّل العدّاد
يدويًا إلى رقم أقل مما هو عليه: هو الحد الأدنى الذي يرفض كل مسار النزول تحته.

### التثبيت فوق النسخة الحالية دون مسح البيانات

`adb install -r` يستبدل كود التطبيق ويُبقي مجلد بياناته كما هو، شرط تحقّق ثلاثة أمور: نفس
`applicationId` (`ly.whb.lexmobile`)، ونفس مفتاح التوقيع، و`versionCode` غير منخفض. السكربت
يفرض الثلاثة، لذلك التثبيت عبره لا يمسّ قاعدة SQLite ولا ملفات القضايا ولا جلسة الدخول.

1. **نسخة أمان داخل التطبيق أولًا** (موصى به): الإعدادات ← النسخة المضغوطة ZIP، واحفظها خارج
   الجهاز. التطبيق يعلن `android:allowBackup="false"`، فلا نسخة تلقائية من نظام Android.
2. **ابنِ وثبّت بأمر واحد** مع الجهاز موصولًا وتصحيح USB مفعّلًا:

   ```bash
   npm run android:signed -- --install
   ```

   أو ثبّت ملفًا مبنيًا مسبقًا بعد التحقق منه:

   ```bash
   adb install -r release/WHB-Lex-Mobile-<versionName>-release.apk
   ```

3. **لا تحذف التطبيق ولا تستخدم `pm clear`** ولا «مسح البيانات» في إعدادات Android: هذه وحدها
   التي تمحو الموكلين والقضايا. إن رفض Android التحديث فالمشكلة في التوقيع أو `versionCode`
   (جدول الأخطاء أدناه)، وليست سببًا لحذف التطبيق.
4. **تحقّق بعد التثبيت:**

   ```bash
   adb shell dumpsys package ly.whb.lexmobile | grep -i versionCode
   ```

   - رقم `versionCode` يساوي الذي بنيته.
   - التطبيق يفتح على شاشة الدخول لا على معالج التهيئة (ظهور التهيئة يعني أن البيانات مُسحت).
   - الدخول بكلمة مرور المكتب ينجح، والموكلون والقضايا والمستندات كما كانت.
   - أغلق التطبيق وأعد فتحه: الجلسة باقية.

### أخطاء شائعة

| الرسالة | السبب | المعالجة |
|---|---|---|
| «خصائص التوقيع الناقصة: …» | خاصية غائبة من `gradle.properties` والبيئة | أضِفها؛ لا تضعها في `android/gradle.properties` لأنه ملف متتبَّع |
| «تعذّر فتح الـkeystore بالاسم المستعار …» | كلمة سر أو alias خاطئ | `keytool -list -v -keystore <file> -alias whb-upload` للتأكد |
| «versionCode … ليس أعلى من المثبّت» | السكربت رفض رقمًا لا يزيد على نسخة الجهاز | احذف `--version-code` ليُحسب من الجهاز + 1، أو مرّر رقمًا أعلى |
| «versionCode … لا يزيد على … العدّاد المشترك» | `android/version-code.txt` يحمل رقمًا أعلى من الرقم المطلوب | احذف `--version-code` أو استخدم العدّاد + 1؛ لا تُخفّض العدّاد |
| بناء CI أنتج رقمًا أدنى من نسخة محلية | `android/version-code.txt` لم يُلتزم بعد البناء المحلي | التزم العدّاد ثم أعد تشغيل الـworkflow بدل تخفيض رقمك |
| `INSTALL_FAILED_VERSION_DOWNGRADE` | `versionCode` في الـAPK أقل من المثبّت (ملف بُني خارج السكربت أو بخصائص قديمة) | أعد البناء بـ`npm run android:signed` بلا `--version-code`؛ لا تحذف التطبيق |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` أو `signatures do not match` | تعارض توقيع: الـAPK بمفتاح غير مفتاح النسخة المثبّتة (غالبًا build debug أو مفتاح أُعيد توليده) | لا تحذف التطبيق (ستفقد البيانات): اضبط `WHB_RELEASE_STORE_FILE` على `whb-release.p12` الأصلي وأعد البناء؛ المفتاح لا يُستبدل لتطبيق منشور |
| «بصمة شهادة الـAPK … لا تطابق الـkeystore» | Gradle قرأ خصائص توقيع أخرى (بيئة أو طرفية قديمة) | أغلق الطرفية وأعد فتحها ثم أعد التشغيل؛ لا تتجاوز الفحص |
| `INSTALL_FAILED_OLDER_SDK` | الجهاز أقدم من Android 7.0 (`minSdkVersion 24`) | لا يمكن تثبيت هذا الإصدار عليه |
| التطبيق يفتح على معالج التهيئة بعد التحديث | بيانات التطبيق مُسحت سابقًا (`pm clear` أو حذف/إعادة تثبيت بمفتاح آخر) | استعد نسخة ZIP من الإعدادات ثم حزمة استعادة المفتاح |

## 8. استكشاف الأخطاء

| العَرَض | السبب المرجّح | المعالجة |
|---|---|---|
| «كلمة مرور الاستعادة غير صحيحة أو الحزمة تالفة» | كلمة مرور خاطئة أو ملف معدّل | أعد المحاولة بالكلمة الأصلية؛ لا تعدّل الملف |
| «المفتاح لا يطابق المستندات» | حزمة من مكتب/مفتاح آخر | استخدم حزمة الجهاز المصدر نفسه |
| `key_recovery_required` بعد الاستعادة | ZIP لا يحمل المفاتيح | استورد حزمة المفتاح ثم أعد الفحص |
| تنبيه «لم تُصدَّر حزمة» رغم وجود ملف قديم | تغيّر مفتاح التشفير | صدّر حزمة جديدة من الجهاز الحالي |
| فشل حفظ المفتاح بعد الاستيراد | الخادم يعمل بـ`WHB_ENCRYPTION_KEY` | شغّله بمخزن مفاتيح نظام أو ملف `0600` دائم |

## 9. قواعد أمنية

- لا تضع كلمة مرور الاستعادة أو المفتاح الخام في سجلات الخادم أو أوامر shell التاريخية.
- لا تشارك `key-recovery.whbrecovery` مع ZIP في المكان نفسه.
- التصدير والاستيراد للمدير فقط ومن نفس أصل الطلب، ويُسجَّلان في `audit_trail`.
- عند الاشتباه بتسريب الحزمة، صدّر حزمة جديدة بكلمة مرور مختلفة واحفظها؛ تدوير المفتاح
  نفسه يحتاج خطة إعادة تشفير منفصلة.
