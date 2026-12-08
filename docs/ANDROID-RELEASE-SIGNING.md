# توقيع إصدار Android — وّهْب ليكس | WHB Lex

هذا الدليل يشرح كيف يُنشأ مفتاح إصدار Android (keystore) وكيف يُحفظ ويُربط بأسرار المستودع،
حتى يُنتج البناء في GitHub Actions ملف **APK موقّعًا** جاهزًا للتوزيع أو للرفع على Google Play.

> القاعدة الذهبية: ملف الـkeystore وكلمتا السر **لا يُودَعان في git أبدًا**. فقدان المفتاح يعني
> أنك لن تستطيع إصدار تحديث لنفس التطبيق (`ly.whb.lexmobile`) بعد اليوم، لأن Android يرفض
> تحديثًا موقّعًا بمفتاح مختلف.

> **الحالة الآن (4 ديسمبر 2026):** تم توليد مفتاح الإصدار `android/app/whb-release.p12`
> (RSA 4096، PKCS12، صلاحية 10000 يوم، الاسم المستعار `whb-upload`)، وحُفظت نسخته
> base64 وكلمتاه وبصمة شهادته في **أسرار المستودع الخمسة** المذكورة في القسم 4. لذلك
> أصبح push إلى `main` ينتج **APK release موقّعًا** تلقائيًا، لا نسخة debug. الملف المحلي
> مستبعد من git؛ احتفظ بنسخة منه في خزنة كلمات السر — الأسرار وحدها هي ما يعيد بناءه في CI.

---

## 0) الطريق السريع: من الصفر إلى APK موقّع

> **أوامر هذا القسم هي المرجع الوحيد.** الأقسام 2 و4 و5 تشرح القرارات والاحتياطات فقط
> وتحيل إلى الخطوات هنا بدل تكرار الأوامر، حتى لا تتباعد نسخها لاحقًا.

الـworkflow يتحقق من ثلاثة أشياء فقط: أن `ANDROID_KEYSTORE_BASE64` يُنتج ملفًا غير فارغ، وأن
`keytool -list -alias` يفتحه بكلمة سر المخزن، وأن بصمة `apksigner` للـAPK تساوي
`ANDROID_CERT_SHA256` بعد تجاهل النقطتين وحالة الأحرف. الخطوات التالية مبنية على هذه الشروط حرفيًا.
(التفاصيل الكاملة في الأقسام 1–9 أدناه.)

### 1. توليد الـkeystore (مرة واحدة، على جهازك)

```bash
keytool -genkeypair -v \
  -keystore whb-release.jks \
  -alias whb-upload \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -storetype PKCS12 \
  -dname "CN=WHB Lex, O=WHB Lex, L=Tripoli, C=LY"
```

استخدم **كلمة سر واحدة قوية** للمخزن والمفتاح: `PKCS12` لا يحتفظ بكلمتين مختلفتين فعليًا،
والخطوة 12 في الـworkflow تفتح المخزن بـ`ANDROID_KEYSTORE_PASSWORD` وحدها. إن غيّرت الاسم
المستعار فليكن هو نفسه `ANDROID_KEY_ALIAS`.

### 2. استخراج البصمة

```bash
keytool -list -v -keystore whb-release.jks -alias whb-upload | grep -i "SHA256:"
```

تخرج بصيغة `AA:BB:CC:…` (32 زوجًا) — انسخها كما هي، فهذه قيمة `ANDROID_CERT_SHA256`.
(PowerShell: `| Select-String "SHA256"`.)

### 3. تحويل الملف إلى base64 في سطر واحد

```bash
# Linux
base64 -w0 whb-release.jks > whb-release.jks.b64

# macOS
base64 -i whb-release.jks | tr -d '\n' > whb-release.jks.b64
```

PowerShell:

```powershell
[IO.File]::WriteAllText("whb-release.jks.b64", [Convert]::ToBase64String([IO.File]::ReadAllBytes("whb-release.jks")))
```

**تحقّق قبل الرفع** — أكثر سبب لفشل الخطوة 12:

```bash
base64 -d whb-release.jks.b64 | cmp - whb-release.jks && echo "التطابق سليم"
```

### 4. إضافة الأسرار الخمسة

GitHub → المستودع → **Settings → Secrets and variables → Actions → New repository secret**
(وليس Environment secrets):

| الاسم | القيمة |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | محتوى `whb-release.jks.b64` كاملًا كسطر واحد |
| `ANDROID_KEYSTORE_PASSWORD` | كلمة سر المخزن |
| `ANDROID_KEY_ALIAS` | `whb-upload` |
| `ANDROID_KEY_PASSWORD` | كلمة سر المفتاح (نفس السابقة) |
| `ANDROID_CERT_SHA256` | بصمة الخطوة 2 |

أو بالـCLI من مجلد فيه الملفات:

```bash
gh secret set ANDROID_KEYSTORE_BASE64 < whb-release.jks.b64
gh secret set ANDROID_KEYSTORE_PASSWORD --body "كلمة السر"
gh secret set ANDROID_KEY_ALIAS --body "whb-upload"
gh secret set ANDROID_KEY_PASSWORD --body "كلمة السر"
gh secret set ANDROID_CERT_SHA256 --body "AA:BB:…"
gh secret list
```

### 5. تشغيل الإصدار

```bash
gh workflow run build-apk.yml --ref main -f variant=release
gh run watch
```

أو: Actions → «Build Android APK» → Run workflow → Branch `main` → variant `release`.

النتيجة المتوقّعة في السجل:

- الخطوة 12: `✔ الـkeystore صالح ويحتوي الاسم المستعار المطلوب`
- الخطوة 14: `✔ التوقيع سليم وبصمة الشهادة مطابقة: <hex>`
- الخطوة 17: الأثر `WHB-Lex-Mobile-1.0.0-release-<sha7>.apk`

`versionCode` = محتوى `android/version-code.txt` + `GITHUB_RUN_NUMBER` (العدّاد يرفعه البناء
المحلي فلا ينخفض الرقم بين المسارين)، و`versionName` من `package.json`.

### أخطاء شائعة وسببها

| الرسالة | السبب |
|---|---|
| `الملف الناتج فارغ` | base64 بفواصل أسطر أو نسخ ناقص؛ أعد الخطوة 3 |
| `تعذّر فتح الـkeystore بالاسم المستعار …` | كلمة سر مختلفة بين المخزن والمفتاح، أو alias خاطئ |
| `بصمة الشهادة لا تطابق …` | السر من keystore آخر أو بصمة قديمة؛ أعد الخطوة 2 |
| الخطوة 3 تفشل والسر مضاف | أُضيف كـEnvironment secret لا Repository secret |

---

## 1) ما يحتاجه البناء

| المتطلب | القيمة في المشروع |
|---|---|
| معرّف التطبيق | `ly.whb.lexmobile` (في `android/app/build.gradle`) |
| الحد الأدنى | Android 7.0 (API 24) |
| Java | JDK 21 (في الـworkflow) |
| Gradle | عبر `android/gradlew` |
| نوع الملف | APK إصدار موقّع (`assembleRelease`) |

بناء الإصدار يقرأ أربع خصائص Gradle:

- `WHB_RELEASE_STORE_FILE`
- `WHB_RELEASE_STORE_PASSWORD`
- `WHB_RELEASE_KEY_ALIAS`
- `WHB_RELEASE_KEY_PASSWORD`

وفي الـworkflow تُمرَّر من الأسرار عبر متغيرات `ORG_GRADLE_PROJECT_*`. إذا غابت أي واحدة منها
يفشل `assembleRelease` برسالة صريحة بدل إنتاج APK غير موقّع.

---

## 2) إنشاء الـkeystore مرة واحدة

الأمر نفسه في **القسم 0 ← الخطوة 1**، ويُنفّذ على جهاز موثوق (وليس على الخادم) بعد تثبيت JDK.
هذه ملاحظات القرار التي لا تظهر في الأمر المختصر:

- `-alias whb-upload` هو الاسم الذي ستضعه في السر `ANDROID_KEY_ALIAS` (يمكن تغييره، لكن ثبّته).
- `-validity 10000` ≈ 27 سنة. **لا تجعل الصلاحية قصيرة**: لا يمكن تجديد شهادة تطبيق منشور.
- نستخدم `-storetype PKCS12` (افتراضي JDK الحديث) بكلمة سر واحدة للمخزن والمفتاح، لأن
  الخطوة 12 في الـworkflow تفتح المخزن بـ`ANDROID_KEYSTORE_PASSWORD` وحدها. نسخة `JKS`
  بكلمتين مختلفتين تعمل أيضًا، لكنها تعني سرّين يجب حفظهما بدل واحد.
- البصمة تُستخرج بـ**القسم 0 ← الخطوة 2**. الـworkflow يزيل النقط والمسافات ويقارن البصمة
  ببصمة شهادة الـAPK الناتج، ويفشل إن اختلفت.

---

## 3) حفظ المفتاح والنسخ الاحتياطي

1. احتفظ بالملف `whb-release.jks` في مكانين مشفّرين على الأقل (قرص مشفّر + نسخة خارجية مشفّرة
   مثل `age`/`gpg` أو خزنة سحابية خاصة). لا ترسله بالبريد أو واتساب.
2. سجّل في مدير كلمات المرور: كلمة سر المخزن، كلمة سر المفتاح، الاسم المستعار، وبصمة SHA-256.
3. لا تضع الملف داخل المستودع: `.gitignore` يستثني `/android/app/whb-release.jks` و`*.jks`
   و`*.keystore`، لكن هذا احتياط لا يُغني عن الحذر.
4. عند تسليم الملف لعميل، استخدم قناة مشفّرة، ووثّق من استلمه ومتى.

> إن كنت ستنشر على Google Play، فعّل **Play App Signing**: مفتاح الرفع (هذا الـkeystore) يوقّع
> الحزمة المرفوعة، ومفتاح التوقيع النهائي يبقى عند Google. هذا يحمي التطبيق إن فُقد مفتاح الرفع
> (يمكن طلب إعادة تعيينه)، لكنه لا يُغني عن حفظ الملف.

---

## 4) تحويل الـkeystore إلى base64

الأوامر في **القسم 0 ← الخطوة 3** (Linux وmacOS وPowerShell).

القاعدة الوحيدة التي يجب تذكّرها: السر `ANDROID_KEYSTORE_BASE64` يجب أن يحتوي الملف كاملًا
بترميز base64 **بلا فواصل أسطر**. ولهذا يوجد في الخطوة 3 تحقق إلزامي بـ`cmp` قبل الرفع،
لأن الترميز بفواصل أسطر يجعل الملف المستخرج فارغًا أو تالفًا عند فكّه في الـworkflow.

لا تحفظ نسخة `.b64` داخل المشروع، واحذفها بعد الرفع.

---

## 5) إضافة الأسرار إلى المستودع

المسار: GitHub → المستودع → **Settings → Secrets and variables → Actions → New repository secret**.
الأسماء الخمسة وقيمة كل واحد في جدول **القسم 0 ← الخطوة 4**، ومعها أوامر `gh secret set`.

بعد الحفظ لا يمكن قراءة قيم الأسرار مرة أخرى — يمكن استبدالها فقط. لذلك احفظ الأصل في خزنتك.
قيم الأسرار لا تظهر في سجلات الـworkflow، والملف المستخرج يُحذف في نهاية كل بناء
(`حذف مفتاح التوقيع من مساحة العمل` بشرط `always()`).

---

## 6) متى يُبنى APK موقّع؟

في `.github/workflows/build-apk.yml`:

| الحدث | الناتج |
|---|---|
| دفع وسم `v*` (مثل `v1.2.0`) | APK موقّع + نشره في GitHub Release مع `SHA256SUMS.txt` |
| تشغيل يدوي `workflow_dispatch` بـ`release` | APK موقّع كمُخرَج (Artifact) |
| دفع إلى `main` | APK **debug** غير موقّع بمفتاح الإصدار (لا يحتاج أسرارًا) |

الخطوات الأمنية في الـworkflow قبل البناء:

1. التأكد من وجود الأسرار الخمسة (يفشل في ثوانٍ بدل انتظار البناء).
2. فكّ ترميز الـkeystore والتأكد أن الملف غير فارغ.
3. `keytool -list` للتأكد أن كلمة سر المخزن والاسم المستعار صحيحان.
4. بعد البناء: `apksigner verify --min-sdk-version 24` ثم مقارنة بصمة الشهادة
   بـ`ANDROID_CERT_SHA256` — أي اختلاف يفشل الـworkflow.
5. حذف الـkeystore من مساحة العمل مهما كانت نتيجة البناء.

`versionCode` = العدّاد المشترك `android/version-code.txt` + رقم تشغيل الـworkflow
(`GITHUB_RUN_NUMBER`) و`versionName` من الوسم أو من `package.json`، فلا حاجة لتعديلهما يدويًا.
العدّاد المتتبَّع في git هو ما يمنع بناء CI من إنتاج رقم أدنى من نسخة بُنيت محليًا؛ راجع
[OPERATIONS.md](OPERATIONS.md) → «توحيد versionCode بين GitHub Actions والبناء المحلي».

---

## 7) بناء موقّع محليًا (اختياري)

استخدم السكربت بدل أمر Gradle اليدوي:

```bash
npm run android:signed -- --install
```

يقرأ خصائص التوقيع الأربع من `~/.gradle/gradle.properties` أو من البيئة، ويتحقق من الـkeystore
و`versionCode` قبل البناء، ويقارن بصمة شهادة الـAPK ببصمة الـkeystore بعده. **لا تمرّر كلمات
السر على سطر الأوامر:** تبقى في سجلّ الصدفة وفي `ps`.

الخصائص والخيارات وأخطاء التوقيع الشائعة في [OPERATIONS.md](OPERATIONS.md) → «بناء APK موقّع محليًا».
لا تنفّذ البناء على جهاز مشترك.

---

## 8) استكشاف الأخطاء

| الرسالة | السبب والحل |
|---|---|
| `السر ANDROID_KEYSTORE_BASE64 غير مضبوط` | أضف الأسرار الخمسة في إعدادات المستودع |
| `لا يحتوي ملف keystore صالحًا (الملف الناتج فارغ)` | الترميز يحتوي فواصل أسطر أو لم يُنسخ كاملًا؛ أعد `base64 -w0` |
| `تعذّر فتح الـkeystore بالاسم المستعار ...` | كلمة سر المخزن أو الاسم المستعار غير مطابق؛ تحقق بـ`keytool -list` |
| `توقيع الإصدار غير مضبوط. الخصائص الناقصة: ...` | بناء محلي لـ`assembleRelease` بلا خصائص Gradle؛ مرّر الأربع أو استخدم الـworkflow |
| `بصمة الشهادة لا تطابق ANDROID_CERT_SHA256` | الـkeystore ليس المفتاح المقصود، أو البصمة قديمة؛ حدّث السر من `keytool -list -v` |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` على الجهاز | نسخة مثبتة قديمة بمفتاح debug؛ أزل التطبيق ثم ثبّت الموقّع |
| رفض Google Play: `versionCode already used` | ارفع `android/version-code.txt`؛ الـworkflow يضيف رقم التشغيل فوقه فيزيد تلقائيًا |

---

## 9) تدوير المفتاح أو تغييره

- **قبل النشر الأول:** يمكنك حذف الـkeystore وإنشاء غيره وتحديث الأسرار الخمسة.
- **بعد النشر على Google Play بمفتاح الرفع:** يمكن طلب إعادة تعيين مفتاح الرفع من Play Console
  (مع Play App Signing) دون فقدان التطبيق.
- **بعد توزيع APK مباشرةً خارج Play:** لا يمكن تغيير المفتاح لتحديث نفس التطبيق. عندها يلزم
  معرّف تطبيق جديد (`applicationId`) أو توزيع التطبيق كمشروع منفصل.
